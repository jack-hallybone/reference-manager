// The File System Access implementation of the safe-write scheme: one cross-context lock around read, atomic swap, backup and validate, for ANY transform of the library text.

import { parseBib, indexEntries, isDuplicate } from "./bib-parse.mjs";
import { computeAppend } from "./bib-edit.mjs";
import {
  citekeyAsWritten,
  dedupeCitekey,
  sanitizeCitekey,
} from "./identity.mjs";
import { FILES_DIR, fileNameOf, safeFileReference } from "./bib-render.mjs";
import { UNSAFE_TEXT_CLASS } from "./text-safety.mjs";

export { FILES_DIR };
export const LIBRARY_NAME = "library.bib";
// Not library.bib.bak: JabRef, `sed -i.bak` and people keep their own copies under that name, and every save here overwrites and then deletes its backup. The literature downloader's safe-write scheme uses this same name, so each tool's guards see the other's unfinished save.
export const BACKUP_NAME = "library.bib.before-save";

// Rewriting the whole file is intentional for atomicity, but must be bounded.
export const MAX_BIB_BYTES = 50 * 1024 * 1024;

// A Web Lock is scoped to its origin, serializing two windows of one app alike; two APPS are serialized only by transact's read-compare guards. Missing Web Locks REFUSE the write rather than degrade to unserialized, which loses entries.
const DEFAULT_LOCK = "bibcore:library-write";
function withCrossContextLock(name, fn) {
  if (
    typeof navigator === "undefined" ||
    !navigator.locks ||
    !navigator.locks.request
  ) {
    return Promise.reject(
      new Error(
        "Web Locks are unavailable, so concurrent saves cannot be serialized; " +
          "refusing to write rather than risk losing library entries",
      ),
    );
  }
  return navigator.locks.request(name, fn);
}

// A sync client resolves a two-device edit by writing a SECOND file beside the first; every individual write was correct, so nothing else here can notice. Each pattern below is a name a named client actually writes — a shape that merely looks like a copy, e.g. "library (1).bib", is not here, since that's an ordinary filename people keep on purpose.
const CONFLICT_NAMES = [
  /conflicted copy/i, // Dropbox, Box
  /^library-[^.]+\.bib$/i, // OneDrive appends the computer's name, whatever IT called it
  /^library \(\d+\)\.bib$/i, // Google Drive numbers the second copy
  /\(conflict/i, // Nextcloud, Syncthing variants
  /\.sync-conflict-/i, // Syncthing
];

const DISPLAY_UNSAFE = new RegExp(`[${UNSAFE_TEXT_CLASS}]`, "gu");
const fileNameForMessage = (name) =>
  String(name).replace(DISPLAY_UNSAFE, "?").slice(0, 240);

/** An entry file's extension as it is written, lowercase; "" (no extension) for anything a file name in files/ couldn't end with. */
const fileExtension = (ext) => {
  const lower = String(ext ?? "").toLowerCase();
  return /^[a-z0-9]{1,16}$/.test(lower) ? lower : "";
};

/** The name an entry's own file is saved under in files/: its citekey, plus the extension of what was saved. */
const entryFileName = (citekey, ext) => (ext ? `${citekey}.${ext}` : citekey);

export class FsaBibStore {
  /**
   * @param {FileSystemDirectoryHandle} dirHandle
   * @param {{lockName?: string}} [options] one lock name per app
   */
  constructor(dirHandle, { lockName = DEFAULT_LOCK } = {}) {
    this.dir = dirHandle;
    this.lockName = lockName;
  }

  // ── Reading ───────────────────────────────────────────────────────────────

  /** The library text, "" when there is none yet. */
  async readLibrary() {
    return (await this.#readBibState()).text;
  }

  /** A token that changes whenever library.bib does (its modification time and size; "" when there is none), so a reader can tell the file is as it last read it without reading it again. */
  async libraryStamp() {
    let handle;
    try {
      handle = await this.dir.getFileHandle(LIBRARY_NAME, { create: false });
    } catch (e) {
      if (e.name === "NotFoundError") return "";
      throw e;
    }
    const file = await handle.getFile();
    return `${file.lastModified}:${file.size}`;
  }

  /** The bare names of the files in files/, sorted, none when the folder doesn't exist; dotfiles and Chrome's in-flight swap files are not files of the library. */
  async listFiles() {
    const dir = await this.#filesDir(false);
    if (!dir) return [];
    const names = [];
    for await (const [name, handle] of dir.entries()) {
      if (handle.kind !== "file") continue;
      if (name.startsWith(".") || name.endsWith(".crswap")) continue;
      names.push(name);
    }
    return names.sort();
  }

  /** The handle of a linked file, or null when missing; refuses a reference outside files/, which no entry this project wrote can carry. */
  async fileHandle(reference) {
    const name = fileNameOf(reference);
    if (!name) throw new Error(`Not a file reference: ${fileNameForMessage(reference)}`);
    const dir = await this.#filesDir(false);
    if (!dir) return null;
    try {
      return await dir.getFileHandle(name, { create: false });
    } catch (error) {
      if (error.name === "NotFoundError") return null;
      throw error;
    }
  }

  async fileExists(reference) {
    return (await this.fileHandle(reference)) !== null;
  }

  /** Conflict copies of the library in the folder; best effort by design — a handle from before directory enumeration returns nothing. */
  async conflictCopies() {
    const found = [];
    if (typeof this.dir.keys !== "function") return found;
    try {
      for await (const name of this.dir.keys()) {
        // Only our own library's copies: an unrelated .bib the user keeps here is their business, and our backup is not a conflict.
        if (name === LIBRARY_NAME || name === BACKUP_NAME) continue;
        if (!/^library\b/i.test(name) || !/\.bib$/i.test(name)) continue;
        if (CONFLICT_NAMES.some((re) => re.test(name))) found.push(name);
      }
    } catch {
      return [];
    }
    return found;
  }

  /** True when the last save did not finish: every completed save removes the backup, so one on disk beside a missing library means it's the only copy left. */
  async interruptedSave() {
    return (
      !(await this.#fileExists(LIBRARY_NAME)) &&
      (await this.#fileExists(BACKUP_NAME))
    );
  }

  // ── Writing ───────────────────────────────────────────────────────────────

  /** Runs one transform of the library text as a transaction: refuse beside a conflict/interrupted save, read, transform, verify unchanged, back up, atomic-swap, read back, parse, remove backup — any failure restores the old text from memory. `transform` returns `{ newText, changed, ...result }` (`changed: false` skips the write); `hooks.verify()` runs after commit, `hooks.rollback(state)` after failure. */
  async transact(transform, hooks = {}) {
    return withCrossContextLock(this.lockName, async () => {
      // Before anything else: writing to one side of a fork deepens it.
      const conflicts = await this.conflictCopies();
      if (conflicts.length) {
        const names = conflicts.map(fileNameForMessage);
        throw new Error(
          `library.bib has a sync conflict copy beside it (${names.join(", ")}). ` +
            "Two devices have edited this library, so saving now would fork it further. " +
            "Merge or move that file, then retry.",
        );
      }
      const oldState = await this.#readBibState();
      if (!oldState.exists && (await this.#fileExists(BACKUP_NAME))) {
        throw new Error(
          `library.bib is missing but ${BACKUP_NAME} is beside it, so an earlier save did not finish. ` +
            "That backup is the only copy of the library left: rename it to library.bib to restore it, " +
            "or delete it if you meant to start again, then save.",
        );
      }

      const out = await transform(oldState.text);
      if (!out.changed) return out;
      const expectedState = { exists: true, text: out.newText };

      let libraryWriteAttempted = false;
      try {
        // The lock covers this app; this is the best-effort guard against another app or editor on the same file.
        if (!this.#sameTextState(await this.#readBibState(), oldState)) {
          throw new Error(
            "library.bib changed during save; retry with the latest file",
          );
        }
        // Preserve the distinction between an absent file and an intentionally empty one, so rollback restores the exact prior state.
        if (oldState.exists)
          await this.#writeTextVerified(BACKUP_NAME, oldState.text);
        // Backing up is itself asynchronous: close the window in which an external edit could be made and then overwritten by our commit.
        if (!this.#sameTextState(await this.#readBibState(), oldState)) {
          throw new Error(
            "library.bib changed while its backup was being written; retry with the latest file",
          );
        }
        libraryWriteAttempted = true;
        let writeError = null;
        try {
          await this.#writeFile(LIBRARY_NAME, out.newText);
        } catch (error) {
          writeError = error;
        }
        // A close() error alone is not proof of failure: it may have arrived after the atomic swap.
        const roundtrip = await this.#readBibState();
        if (!this.#sameTextState(roundtrip, expectedState)) {
          if (writeError) throw writeError;
          throw new Error("library.bib verification mismatch");
        }
        parseBib(roundtrip.text);
        if (hooks.verify) await hooks.verify();
      } catch (error) {
        let librarySafe = !libraryWriteAttempted;
        let recoveryError = null;
        if (libraryWriteAttempted) {
          try {
            const current = await this.#readBibState();
            if (this.#sameTextState(current, oldState)) {
              librarySafe = true;
            } else if (this.#sameTextState(current, expectedState)) {
              await this.#restoreBib(oldState);
              librarySafe = true;
            } else if (
              !oldState.exists &&
              current.exists &&
              current.text === ""
            ) {
              // getFileHandle({create:true}) may leave an empty placeholder if the first-ever atomic write fails before committing.
              await this.#restoreBib(oldState);
              librarySafe = true;
            } else {
              recoveryError = new Error(
                "library.bib now contains an unknown state, so it was preserved instead of overwritten",
              );
            }
          } catch (restoreError) {
            recoveryError = restoreError;
          }
        }
        if (hooks.rollback) {
          try {
            const hookError = await hooks.rollback({ librarySafe });
            if (hookError) recoveryError ||= hookError;
          } catch (hookFailure) {
            recoveryError ||= hookFailure;
          }
        }
        const suffix = recoveryError
          ? `; automatic recovery also failed: ${recoveryError.message}`
          : "";
        throw new Error(`${error.message}${suffix}`, { cause: error });
      }

      // The backup bridges the commit window and nothing else; left standing it's a second, undeclared copy of the library (an entry the user later deletes would still be in the folder), so removing it is the LAST step of the transaction, not a tidy-up.
      let libraryWarning = null;
      try {
        await this.#removeFile(BACKUP_NAME);
      } catch (error) {
        libraryWarning =
          `${BACKUP_NAME} could not be removed, so it still holds the library ` +
          `as it was before this save: ${error.message}`;
      }
      return { ...out, libraryWarning: out.libraryWarning ?? libraryWarning };
    });
  }

  /** Writes a file this app derives from library.bib (a name in `allowed`) beside it in the library's folder, replacing it whole, and only when its text has changed; never library.bib, its backup, or anything in files/. Resolves to whether it wrote. */
  async writeDerivedFile(name, text, allowed) {
    const reserved = [LIBRARY_NAME, BACKUP_NAME].includes(name);
    if (reserved || !allowed?.includes(name) || name.includes("/")) {
      throw new Error(`Not a file this app writes: ${fileNameForMessage(name)}`);
    }
    return withCrossContextLock(this.lockName, async () => {
      try {
        const handle = await this.dir.getFileHandle(name, { create: false });
        if ((await (await handle.getFile()).text()) === text) return false;
      } catch (error) {
        if (error.name !== "NotFoundError") throw error;
      }
      await this.#writeFile(name, text);
      return true;
    });
  }

  /** Put a file into files/ under `name`, verified byte for byte, returning its `file` reference; never overwrites, since a name in use is the caller's to resolve. */
  async importFile(blob, name) {
    const reference = safeFileReference(name);
    if (!reference || fileNameOf(reference) !== name) {
      throw new Error(`Not a usable file name: ${fileNameForMessage(name)}`);
    }
    if (await this.fileExists(reference)) {
      throw new Error(`${reference} already exists`);
    }
    const { warning } = await this.#writeBlobVerified(name, blob);
    if (warning) throw new Error(warning);
    return reference;
  }

  /** Remove a file from files/; whether an entry still references it is the caller's to check, this only refuses to reach outside files/. */
  async removeFile(reference) {
    const name = fileNameOf(reference);
    if (!name) throw new Error(`Not a file reference: ${fileNameForMessage(reference)}`);
    const dir = await this.#filesDir(false);
    if (!dir) return;
    try {
      await dir.removeEntry(name);
    } catch (error) {
      if (error.name !== "NotFoundError") throw error;
    }
  }

  /** Save one entry: append it AND write its file (a PDF, unless `extension` names another kind), filename bound to the FINAL post-dedupe citekey, all in one transaction, so `file = {…}` always matches the file on disk. */
  async saveEntry(meta, blob = null, extension = "pdf") {
    const ext = fileExtension(extension);
    let stored = { name: null, created: false };
    const result = await this.transact(
      async (oldText) => {
        const { entries } = parseBib(oldText); // throws if library is corrupt
        const index = indexEntries(entries);

        const dup = isDuplicate(meta, index);
        if (dup.duplicate) {
          // The SANITIZED key: the one this save would have written, and the one #chooseCitekey would have deduped.
          return {
            newText: oldText,
            changed: false,
            reason: dup.reason,
            citekey: sanitizeCitekey(meta.citekey),
            filename: null,
            fileWarning: null,
          };
        }

        const citekey = await this.#chooseCitekey(
          meta.citekey,
          index,
          blob ? ext : null,
        );

        // Verified before any .bib reference exists, so a failed write records no filename rather than creating a dangling one.
        let fileWarning = null;
        if (blob) {
          const written = await this.#writeEntryFileVerified(
            entryFileName(citekey, ext),
            blob,
            ext,
          );
          stored = { name: written.name, created: written.created };
          fileWarning = written.warning;
        }
        const append = computeAppend(oldText, {
          ...meta,
          citekey,
          file: stored.name ? safeFileReference(stored.name) : null,
        });
        if (append.citekey !== citekey) {
          throw new Error("Internal citekey mismatch; save was cancelled");
        }
        return {
          ...append,
          filename: stored.name ? safeFileReference(stored.name) : null,
          fileWarning,
        };
      },
      {
        verify: async () => {
          // An external process can replace the file between its verification and this commit, so verify once more at the transaction boundary.
          if (!stored.created) return;
          const final = await this.#fileMatchesBlob(stored.name, blob);
          if (!final.exact) throw new Error(`${FILES_DIR}/${stored.name} changed during save`);
        },
        rollback: async ({ librarySafe }) => {
          if (!stored.created) return null;
          if (!librarySafe) {
            return new Error(
              `${FILES_DIR}/${stored.name} was retained because library.bib could not be safely rolled back`,
            );
          }
          const removed = await this.#removeFileIfExact(stored.name, blob);
          return removed
            ? null
            : new Error(
                `${FILES_DIR}/${stored.name} changed during recovery, so it was preserved instead of deleted`,
              );
        },
      },
    );
    return {
      changed: result.changed,
      citekey: result.citekey,
      reason: result.reason ?? null,
      filename: result.filename ?? null,
      fileWarning: result.fileWarning ?? null,
      libraryWarning: result.libraryWarning ?? null,
    };
  }

  // ── Library file plumbing ─────────────────────────────────────────────────

  async #readTextState(name) {
    let handle;
    try {
      handle = await this.dir.getFileHandle(name, { create: false });
    } catch (e) {
      if (e.name === "NotFoundError") return { exists: false, text: "" };
      throw e;
    }
    const file = await handle.getFile();
    if (file.size > MAX_BIB_BYTES) {
      // MiB throughout, matching the cap's own units.
      const mib = (bytes) => Math.round(bytes / (1024 * 1024));
      throw new Error(
        `${name} is too large (${mib(file.size)} MiB; limit is ${mib(MAX_BIB_BYTES)} MiB)`,
      );
    }
    let bytes;
    try {
      bytes = await file.arrayBuffer();
    } catch (error) {
      throw new Error(`${name} could not be read: ${error.message}`, {
        cause: error,
      });
    }
    let text;
    try {
      // File.text() silently replaces malformed UTF-8, so rewriting that decoded string would change existing bytes with no error shown.
      text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
        bytes,
      );
    } catch (error) {
      throw new Error(
        `${name} is not valid UTF-8; refusing to rewrite it: ${error.message}`,
        { cause: error },
      );
    }
    return { exists: true, text };
  }

  #sameTextState(a, b) {
    return a.exists === b.exists && (!a.exists || a.text === b.text);
  }

  async #readBibState() {
    await this.#assertDirExists();
    return this.#readTextState(LIBRARY_NAME);
  }

  /** getFileHandle(LIBRARY_NAME) throws the same NotFoundError whether library.bib is simply not written yet (not an error) or the folder itself is gone (very much an error); listing the directory's own entries distinguishes them, since that throws only when the directory no longer resolves. */
  async #assertDirExists() {
    if (typeof this.dir.entries !== "function") return;
    try {
      for await (const _ of this.dir.entries()) break;
    } catch (e) {
      if (e.name === "NotFoundError") {
        throw new Error(
          "This folder could not be found. It may have been moved, renamed, unmounted or deleted.",
          { cause: e },
        );
      }
      throw e;
    }
  }

  /** Atomic write: createWritable() stages into a .crswap file and only swaps over the target on close(), so a crash before close leaves the original. */
  async #writeFile(name, data, dir = this.dir) {
    const handle = await dir.getFileHandle(name, { create: true });
    const writable = await handle.createWritable(); // keepExistingData:false
    try {
      await writable.write(data);
      await writable.close(); // atomic swap happens here
    } catch (error) {
      try {
        await writable.abort();
      } catch {
        /* the write/close failure above is the error worth reporting */
      }
      throw error;
    }
  }

  async #fileExists(name, dir = this.dir) {
    try {
      await dir.getFileHandle(name, { create: false });
      return true;
    } catch (error) {
      if (error.name === "NotFoundError") return false;
      throw error;
    }
  }

  async #removeFile(name, dir = this.dir) {
    try {
      await dir.removeEntry(name);
    } catch (error) {
      if (error.name !== "NotFoundError") throw error;
    }
  }

  /** Write text and prove the target holds exactly those bytes; a close() rejection is ambiguous (the swap may already have committed), so the read-back is authoritative. */
  async #writeTextVerified(name, text) {
    let writeError = null;
    try {
      await this.#writeFile(name, text);
    } catch (error) {
      writeError = error;
    }
    let state;
    try {
      state = await this.#readTextState(name);
    } catch (verifyError) {
      const prefix = writeError ? `${writeError.message}; ` : "";
      throw new Error(
        `${prefix}${name} could not be verified: ${verifyError.message}`,
        { cause: verifyError },
      );
    }
    if (state.exists && state.text === text) return;
    if (writeError) throw writeError;
    throw new Error(`${name} verification mismatch`);
  }

  async #restoreBib(oldState) {
    let restoreError = null;
    try {
      if (oldState.exists) await this.#writeFile(LIBRARY_NAME, oldState.text);
      else await this.#removeFile(LIBRARY_NAME);
    } catch (error) {
      restoreError = error;
    }
    let restored;
    try {
      restored = await this.#readBibState();
    } catch (verifyError) {
      const prefix = restoreError ? `${restoreError.message}; ` : "";
      throw new Error(
        `${prefix}recovery could not be verified: ${verifyError.message}`,
        { cause: verifyError },
      );
    }
    if (this.#sameTextState(restored, oldState)) return;
    if (restoreError) throw restoreError;
    throw new Error("recovery verification mismatch");
  }

  // ── files/ plumbing ───────────────────────────────────────────────────────

  async #filesDir(create) {
    try {
      return await this.dir.getDirectoryHandle(FILES_DIR, { create });
    } catch (error) {
      if (error.name === "NotFoundError") return null;
      throw error;
    }
  }

  /** Byte-for-byte verification without loading a large PDF into one more contiguous buffer. */
  async #fileMatchesBlob(name, expected) {
    const dir = await this.#filesDir(false);
    let handle;
    try {
      if (!dir) throw Object.assign(new Error("no files dir"), { name: "NotFoundError" });
      handle = await dir.getFileHandle(name, { create: false });
    } catch (error) {
      if (error.name === "NotFoundError")
        return { exists: false, exact: false, size: null };
      throw error;
    }
    const file = await handle.getFile();
    if (file.size !== expected.size) {
      return { exists: true, exact: false, size: file.size };
    }
    const CHUNK = 1024 * 1024;
    for (let offset = 0; offset < file.size; offset += CHUNK) {
      const end = Math.min(offset + CHUNK, file.size);
      const [actualBuffer, expectedBuffer] = await Promise.all([
        file.slice(offset, end).arrayBuffer(),
        expected.slice(offset, end).arrayBuffer(),
      ]);
      const actual = new Uint8Array(actualBuffer);
      const wanted = new Uint8Array(expectedBuffer);
      for (let i = 0; i < actual.length; i += 1) {
        if (actual[i] !== wanted[i]) {
          return { exists: true, exact: false, size: file.size };
        }
      }
    }
    return { exists: true, exact: true, size: file.size };
  }

  async #removeFileIfExact(name, expected) {
    const match = await this.#fileMatchesBlob(name, expected);
    if (!match.exists) return true;
    if (!match.exact) return false;
    await this.#removeFile(name, await this.#filesDir(false));
    return true;
  }

  /** Write a blob into files/ and prove the bytes landed; returns a warning rather than throwing, so a caller can decide whether the entry is still worth writing without the file. */
  async #writeBlobVerified(name, blob) {
    const dir = await this.#filesDir(true);
    let writeError = null;
    try {
      await this.#writeFile(name, blob, dir);
    } catch (error) {
      writeError = error;
    }
    let match = null;
    try {
      match = await this.#fileMatchesBlob(name, blob);
    } catch (error) {
      writeError ||= error;
    }
    if (match?.exact) {
      // If close() rejected after committing, the verified bytes win.
      return { name, created: true, warning: null };
    }
    let preservedUnknown = Boolean(match?.exists && match.size !== 0);
    if (match?.exists && match.size === 0) {
      try {
        await this.#removeFile(name, dir);
      } catch {
        preservedUnknown = true;
      }
    }
    const detail = writeError?.message || "read-back verification mismatch";
    const preserved = preservedUnknown
      ? ` Unverified ${FILES_DIR}/${name} was preserved but is not referenced.`
      : "";
    return {
      name: null,
      created: false,
      warning: `File write failed: ${detail}.${preserved}`,
    };
  }

  /** @param {string} name the file's name, bound to the FINAL, post-dedupe key */
  async #writeEntryFileVerified(name, blob, ext) {
    const written = await this.#writeBlobVerified(name, blob);
    return {
      ...written,
      warning: written.warning
        ? `${ext === "pdf" ? "PDF" : "File"} write failed, entry saved without it: ${written.warning.slice("File write failed: ".length)}`
        : null,
    };
  }

  /** @param {string | null} ext the extension of the file this entry will be saved with, or null when it has none */
  async #chooseCitekey(rawCitekey, index, ext) {
    const base = sanitizeCitekey(rawCitekey);
    let citekey = dedupeCitekey(base, index);
    if (ext === null) return citekey;

    // Never overwrite a file that exists outside library.bib: reserve its key and deterministically try the next suffix.
    const dir = await this.#filesDir(false);
    let attempts = 0;
    while (dir && (await this.#fileExists(entryFileName(citekey, ext), dir))) {
      if (++attempts > 10_000)
        throw new Error("Too many conflicting file names");
      // Reserve it under the identity dedupeCitekey queries, or the next round proposes the same key again.
      index.citekeys.add(citekeyAsWritten(citekey));
      citekey = dedupeCitekey(base, index);
    }
    return citekey;
  }
}
