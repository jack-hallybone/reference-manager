// The app's read model and the only place that turns a UI action into a bib-core write: every mutation reads the CURRENT on-disk text (never a cached snapshot) and reloads after, so a write can't clobber another tool's edit and derived state never drifts from what bib-core wrote.

import {
  ENDPOINTS,
  MAX_BIB_BYTES,
  bibtexToMeta,
  computeAppend,
  computeAppendAll,
  doiIsRequestable,
  entryField,
  fetchBibtexByDoi,
  fileNameOf,
  formatFileList,
  formatKeywords,
  indexEntries,
  isDuplicate,
  normalizeDoi,
  parseBib,
  readForeignBib,
  removeEntry,
  renameEntry,
  safeDisplay,
  safeFileReference,
  suggestedFileBaseName,
  unreadableFileLinks,
  updateEntry,
  type AppendAllResult,
  type BibEntry,
  type EntryMeta,
  type FileRef,
  type ForeignEntry,
  type FsaBibStore,
} from "./bib-core";
import { toReferenceEntry, type ReferenceEntry } from "./entry";
import {
  computeFileIssues,
  mentionedNames,
  type BlockingIssue,
  type IntegrityIssue,
} from "./integrity";
import { describeError } from "./errors";
import { sniffDoiFromPdf, titleFromFileName } from "./doiSniff";
import { makeCitekey } from "./bib-core";
import { filesAreIdentical } from "./fileHash";

export interface LibrarySnapshot {
  status: "loading" | "ready" | "error" | "missing";
  entries: ReferenceEntry[];
  files: string[];
  issues: IntegrityIssue[];
  blocking: BlockingIssue[];
  error: string | null;
}

/** True only for fsa-store's "directory itself is gone" error; read off the wrapped DOMException's name, not message text, so wording changes can't break this. */
function folderIsMissing(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.cause as { name?: string } | undefined)?.name === "NotFoundError"
  );
}

const EMPTY: LibrarySnapshot = {
  status: "loading",
  entries: [],
  files: [],
  issues: [],
  blocking: [],
  error: null,
};

/** Fields no refresh-from-DOI may touch: identity, a person's own organisation of the entry, and prior write timestamps. */
const PROTECTED_ON_REFRESH = new Set([
  "citekey",
  "doi",
  "file",
  "keywords",
  "note",
  "creationdate",
  "modificationdate",
]);

export type EnrichmentSource =
  "registrar" | "lookup-failed" | "no-doi" | "manual";

export interface ImportDuplicate {
  /** The existing entry it duplicates, or null when that entry can't be identified. */
  citekey: string | null;
  reason: string;
  /** "metadata" (DOI, or title, author and year) can clear as the form is edited; "file" (identical bytes) can't. */
  source: "metadata" | "file";
}

export interface ImportPreview {
  meta: EntryMeta;
  enrichment: EnrichmentSource;
  duplicate: ImportDuplicate | null;
}

/** One file's outcome from prepareBatchImport: exactly one of `preview` and `error` is set. */
export interface BatchFileResult {
  file: File;
  preview: ImportPreview | null;
  error: string | null;
}

/** One entry of a .bib being copied into the library, and what became of it: `new` until it's added. */
export interface BibImportRow {
  /** Where it starts in the text, counting from 1: how an entry with no key to read is named. */
  line: number;
  /** As the text names it. */
  citekey: string | null;
  title: string | null;
  status: "new" | "added" | "duplicate" | "unreadable";
  /** The key it's written under, or would be while `new`, when that isn't `citekey`: the text's own was taken, or has characters a key here can't. */
  renamedTo: string | null;
  /** What it duplicates, or why it can't be read. */
  reason: string | null;
  /** It linked files kept by the other app, which aren't copied. */
  linkedFiles: boolean;
  meta: EntryMeta | null;
}

export class Library {
  private snapshot: LibrarySnapshot = EMPTY;
  private rawEntries: BibEntry[] = [];
  private readonly listeners = new Set<() => void>();
  /** library.bib's stamp as the latest load read it; null before the first, or when it couldn't be read. */
  private stamp: string | null = null;
  /** The latest reload; each waits for the one before, so a slow read can't land after, and overwrite, a newer one. */
  private loading: Promise<void> = Promise.resolve();
  private checking: Promise<void> | null = null;

  constructor(readonly store: FsaBibStore) {}

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };

  getSnapshot = (): LibrarySnapshot => this.snapshot;

  private set(next: LibrarySnapshot): void {
    this.snapshot = next;
    for (const fn of this.listeners) fn();
  }

  private require(citekey: string): ReferenceEntry {
    const entry = this.snapshot.entries.find((e) => e.citekey === citekey);
    if (!entry) throw new Error(`No entry ${citekey} in the current library.`);
    return entry;
  }

  /** Re-read and re-derive everything; never throws — a broken .bib becomes status "error", a folder that no longer resolves becomes "missing" (unrecoverable by retry, so the caller must offer a new pick). */
  reload(): Promise<void> {
    this.loading = this.loading.then(() => this.load());
    return this.loading;
  }

  /** reload(), but only when library.bib has changed since the last one (another tool saved to it, say), judged by its stamp without reading the file; calls made while one is checking share it. Quiet when even the stamp can't be read: the next reload or save says why. */
  reloadIfChanged(): Promise<void> {
    this.checking ??= this.checkForChanges().finally(() => {
      this.checking = null;
    });
    return this.checking;
  }

  private async checkForChanges(): Promise<void> {
    await this.loading; // compared with the newest load, not one still reading
    let stamp: string;
    try {
      stamp = await this.store.libraryStamp();
    } catch {
      return;
    }
    if (stamp !== this.stamp) await this.reload();
  }

  private async load(): Promise<void> {
    // Read before the text, so a save landing in between leaves the stamp behind the text, never ahead of it: the next check reloads once more rather than missing that save. Kept even when the load fails, so a broken file is read again only once it has changed.
    this.stamp = await this.store.libraryStamp().catch(() => null);
    try {
      const [text, files, conflicts, interrupted] = await Promise.all([
        this.store.readLibrary(),
        this.store.listFiles(),
        this.store.conflictCopies(),
        this.store.interruptedSave(),
      ]);
      const { entries: parsed } = parseBib(text);
      this.rawEntries = parsed;
      const entries = parsed.filter((e) => !e.commented).map(toReferenceEntry);
      const blocking: BlockingIssue[] = [
        ...conflicts.map((detail: string) => ({
          kind: "conflict-copy" as const,
          detail,
        })),
        ...(interrupted
          ? [
              {
                kind: "interrupted-save" as const,
                detail: "library.bib.before-save is beside library.bib",
              },
            ]
          : []),
      ];
      this.set({
        status: "ready",
        entries,
        files,
        issues: computeFileIssues(entries, files, text),
        blocking,
        error: null,
      });
    } catch (error) {
      this.rawEntries = [];
      this.set({
        ...EMPTY,
        status: folderIsMissing(error) ? "missing" : "error",
        error: describeError(error),
      });
    }
  }

  /** Run a text transform through the store, then reload from what it actually committed. */
  private async mutate<T extends { changed: boolean }>(
    transform: (text: string) => T,
  ): Promise<T> {
    const result = await this.store.transact((text) => transform(text));
    await this.reload();
    return result;
  }

  // ---- tags ----------------------------------------------------------------

  /** Rewrites one entry's keywords from their current value in `text`, not the snapshot; `edit` returns null for no change. */
  private async editTags(
    citekey: string,
    edit: (tags: string[]) => string[] | null,
  ): Promise<void> {
    await this.mutate((text) => {
      const next = edit(currentEntry(text, citekey).tags);
      return next
        ? updateEntry(text, citekey, {
            fields: { keywords: formatKeywords(next) },
          })
        : { newText: text, changed: false, citekey };
    });
  }

  async addTag(citekey: string, tag: string): Promise<void> {
    await this.editTags(citekey, (tags) =>
      tags.includes(tag) ? null : [...tags, tag],
    );
  }

  async removeTag(citekey: string, tag: string): Promise<void> {
    await this.editTags(citekey, (tags) => tags.filter((t) => t !== tag));
  }

  /** editTags for several entries in one transaction, each read from the text being written, so an edit made elsewhere since reload() survives; `edit` returns null to leave an entry alone. */
  private async editTagsMany(
    citekeys: readonly string[],
    edit: (tags: string[]) => string[] | null,
  ): Promise<void> {
    await this.mutate((text) => {
      let current = text;
      let changed = false;
      for (const citekey of citekeys) {
        const next = edit(currentEntry(current, citekey).tags);
        if (!next) continue;
        current = updateEntry(current, citekey, {
          fields: { keywords: formatKeywords(next) },
        }).newText;
        changed = true;
      }
      return { newText: current, changed, citekey: citekeys[0] ?? "" };
    });
  }

  /** Adds one tag to every listed entry that doesn't already carry it, in one transaction. */
  async addTagToAll(citekeys: readonly string[], tag: string): Promise<void> {
    await this.editTagsMany(citekeys, (tags) =>
      tags.includes(tag) ? null : [...tags, tag],
    );
  }

  /** Removes one tag from every listed entry that carries it, in one transaction. */
  async removeTagFromAll(
    citekeys: readonly string[],
    tag: string,
  ): Promise<void> {
    await this.editTagsMany(citekeys, (tags) =>
      tags.includes(tag) ? tags.filter((t) => t !== tag) : null,
    );
  }

  // ---- editing ---------------------------------------------------------------

  /** Writes the changed fields (and `type`, which needs separate handling) from an EditFieldsForm in a single transaction; given `doi`, only while the entry in `text` still has it. */
  async applyEditedFields(
    citekey: string,
    meta: EntryMeta,
    edited: readonly string[],
    doi?: string,
  ): Promise<void> {
    const fields: Record<string, string | null> = {};
    let type: string | undefined;
    for (const name of edited) {
      if (name === "citekey") continue; // identity; renaming is its own action
      if (name === "type") {
        type = meta.type;
        continue;
      }
      fields[name] = (meta[name] as string | null | undefined) ?? null;
    }
    if (type === undefined && Object.keys(fields).length === 0) return;
    await this.mutate((text) => {
      if (doi !== undefined && currentEntry(text, citekey).doi !== doi) {
        throw new Error(
          "This entry's DOI has changed since it was loaded; nothing was changed.",
        );
      }
      return updateEntry(text, citekey, { type, fields });
    });
  }

  async rename(citekey: string, newKey: string): Promise<string> {
    const result = await this.mutate((text) =>
      renameEntry(text, citekey, newKey),
    );
    return result.citekey;
  }

  /** Removes the entry unconditionally; see removeAll. */
  async remove(
    citekey: string,
    alsoDeleteFile: boolean,
  ): Promise<{ fileWarning: string | null }> {
    return this.removeAll([citekey], alsoDeleteFile);
  }

  /** Removes every listed entry in one write, then, if asked, each file they linked that no remaining entry links; a failed file deletion is reported back, not thrown, since the entries' removal already succeeded and can't be retried. */
  async removeAll(
    citekeys: readonly string[],
    alsoDeleteFiles: boolean,
  ): Promise<{ fileWarning: string | null }> {
    const keys = [...new Set(citekeys)];
    if (keys.length === 0) return { fileWarning: null };
    let paths = new Set<string>();
    await this.mutate((text) => {
      // The files each entry links in the text being changed, not the snapshot's, which another tool may have relinked since.
      paths = new Set();
      let current = text;
      for (const citekey of keys) {
        for (const { path } of currentEntry(current, citekey).files)
          paths.add(path);
        current = removeEntry(current, citekey).newText;
      }
      return { newText: current, changed: true, citekey: keys[0] };
    });
    if (!alsoDeleteFiles || paths.size === 0) return { fileWarning: null };
    const failed: string[] = [];
    for (const path of paths) {
      // mutate() has reloaded, so a match is an entry left in the library still linking this file.
      const sharer = this.snapshot.entries.find((e) =>
        e.files.some((f) => f.path === path),
      );
      if (sharer) {
        failed.push(`${path} (still linked by @${sharer.citekey})`);
        continue;
      }
      try {
        if (!(await this.removeUnnamedFile(path)))
          failed.push(`${path} (still named in library.bib)`);
      } catch (error) {
        failed.push(`${path} (${describeError(error)})`);
      }
    }
    await this.reload();
    if (!failed.length) return { fileWarning: null };
    return {
      fileWarning:
        keys.length === 1
          ? `The entry was removed, but its file(s) could not all be deleted: ${failed.join(", ")}`
          : `The entries were removed, but their files could not all be deleted: ${failed.join(", ")}`,
    };
  }

  // ---- files -----------------------------------------------------------------

  /** Rewrites one entry's `file` field from its current value in `text`, not the snapshot (see entryForFileEdit), refusing a list that wouldn't read back as written. */
  private async editFiles(
    citekey: string,
    edit: (files: FileRef[]) => Partial<FileRef>[],
  ): Promise<void> {
    await this.mutate((text) => {
      const entry = entryForFileEdit(text, citekey);
      const file = formatFileList(edit(entry.files));
      const result = updateEntry(text, citekey, { fields: { file } });
      // Read back before saving: a description whose brace closes the field early, say, would save a different list, or none. Only the entry is parsed again, since updateEntry copies the text around it unchanged; compared trimmed, as the field is read.
      const { start, end } = entry.raw;
      const [rewritten] = parseBib(
        result.newText.slice(start, end + result.newText.length - text.length),
      ).entries;
      const written = formatFileList(toReferenceEntry(rewritten).files);
      if ((written ?? "") !== (file ?? "").trim()) {
        throw new Error(
          `${citekey}'s file list would not read back as written, so nothing was changed.`,
        );
      }
      return result;
    });
  }

  /** Attaches a file alongside any the entry already has, copied into files/ under a deduped human-readable name (see suggestedFileBaseName); the first stays the primary document. */
  async attachFile(citekey: string, file: File): Promise<void> {
    // Checked before importFile too, so a field that already can't be rewritten leaves no orphan in files/.
    const entry = entryForFileEdit(await this.store.readLibrary(), citekey);
    const ext = file.name.match(/\.[^.]+$/)?.[0] ?? ".pdf";
    const suggested = suggestedFileBaseName(entry, citekey);
    const base =
      entry.files.length === 0
        ? suggested
        : `${suggested}-${entry.files.length + 1}`;
    let name = `${base}${ext}`;
    let suffix = 0;
    while (this.snapshot.files.includes(name)) {
      suffix += 1;
      name = `${base}-${suffix}${ext}`;
    }
    const reference = await this.store.importFile(file, name);
    await this.editFiles(citekey, (files) => [
      ...files,
      { path: reference, description: "", type: "" },
    ]);
  }

  /** Removes one linked file reference from an entry; the file itself stays in files/ until cleaned up (see IntegrityDialog). */
  async removeEntryFile(citekey: string, path: string): Promise<void> {
    await this.editFiles(citekey, (files) =>
      files.filter((f) => f.path !== path),
    );
  }

  /** Reorders an entry's linked files (the first becomes primary); a path not among its current files is ignored, and a current file missing from `order` (linked since the caller looked) stays, after the rest. */
  async reorderFiles(citekey: string, order: readonly string[]): Promise<void> {
    await this.editFiles(citekey, (files) => {
      const byPath = new Map(files.map((f) => [f.path, f]));
      const reordered = order.flatMap((path) => {
        const found = byPath.get(path);
        return found ? [found] : [];
      });
      return [...reordered, ...files.filter((f) => !order.includes(f.path))];
    });
  }

  /** Replaces a missing file under the exact name some entry's file list already expects, so no entry's `file` field needs to change. */
  async locateMissingFile(fileName: string, file: File): Promise<void> {
    await this.store.importFile(file, fileName);
    await this.reload();
  }

  /** Links a file already in files/ (an "unlinked file" issue) to an entry that has none. */
  async linkExistingFile(citekey: string, fileName: string): Promise<void> {
    await this.editFiles(citekey, (files) => [...files, { path: fileName }]);
  }

  async deleteUnlinkedFile(fileName: string): Promise<void> {
    // Checked again here, not just when the list was built: another tool may have linked this file since.
    if (!(await this.removeUnnamedFile(fileName))) {
      throw new Error(
        `library.bib links ${safeDisplay(fileName)} now, so it was not deleted.`,
      );
    }
    await this.reload();
  }

  /** Deletes a file from files/ unless library.bib names it anywhere (see mentionedNames), and says whether it did; the check and the delete share the store's lock, so no save of this app's can link the file in between. */
  private async removeUnnamedFile(reference: string): Promise<boolean> {
    const name = fileNameOf(reference)?.toLowerCase();
    const { removed } = await this.store.transact(async (text) => {
      // removeFile itself refuses a reference with no file name.
      const named = name !== undefined && mentionedNames(text).has(name);
      if (!named) await this.store.removeFile(reference);
      return { newText: text, changed: false, removed: !named };
    });
    return removed;
  }

  // ---- registrar ---------------------------------------------------------------

  private async fetchRegistrar(doi: string): Promise<EntryMeta | null> {
    const bibtex = await fetchBibtexByDoi(doi, fetch, {
      endpoints: [ENDPOINTS.doiOrg, ENDPOINTS.crossref, ENDPOINTS.datacite],
    });
    if (!bibtex) return null;
    try {
      return bibtexToMeta(bibtex, {}) as EntryMeta | null;
    } catch {
      return null;
    }
  }

  /** Overwrites this entry's bibliographic fields from its own DOI; never touches identity, files, tags, notes or timestamps (PROTECTED_ON_REFRESH), nor a url it already has, so it can correct a wrong import but never erase a person's own organisation. */
  async refreshFromDoi(citekey: string): Promise<string[]> {
    const entry = this.require(citekey);
    if (!entry.doi) throw new Error(`${citekey} has no DOI to refresh from.`);
    const registrarMeta = await this.fetchRegistrar(entry.doi);
    if (!registrarMeta)
      throw new Error("Could not fetch metadata for this DOI.");
    if (normalizeDoi(registrarMeta.doi as string) !== normalizeDoi(entry.doi)) {
      throw new Error(
        "The registrar's record names a different DOI; nothing was changed.",
      );
    }
    // A url already there says where the person found the work, as a web page's own does; the registrar's is only a stand-in for none.
    const hasUrl = Boolean(entryField(entry.raw, "url")?.trim());
    const changed = Object.entries(registrarMeta)
      .filter(
        ([name, value]) =>
          !PROTECTED_ON_REFRESH.has(name) &&
          !(name === "url" && hasUrl) &&
          value != null &&
          value !== "",
      )
      .map(([name]) => name);
    // applyEditedFields splits registrarMeta's `type` from its fields, and given entry.doi refuses if the file's DOI has moved on since this fetch chose it.
    await this.applyEditedFields(
      citekey,
      { ...registrarMeta, citekey },
      changed,
      entry.doi,
    );
    return changed;
  }

  /** Whether `meta` duplicates a loaded entry (by DOI, or bib-core's title, author and year fingerprint), and which one; PreviewEditor re-checks it on every edit. */
  duplicateOf(meta: EntryMeta): ImportDuplicate | null {
    const index = indexEntries(this.rawEntries);
    const result = isDuplicate(meta, index);
    if (!result.duplicate || !result.reason) return null;
    return {
      citekey: this.findMetaDuplicateCitekey(meta, result.reason),
      reason: result.reason,
      source: "metadata",
    };
  }

  /** The entry a duplicate result means: by DOI, or else the key bib-core's isDuplicate names after "already present as", read from its reason rather than re-deriving its fingerprint. */
  private findMetaDuplicateCitekey(
    meta: EntryMeta,
    reason: string,
  ): string | null {
    const doi = normalizeDoi(meta.doi);
    if (doi) {
      const byDoi = this.snapshot.entries.find((e) => e.doi === doi);
      if (byDoi) return byDoi.citekey;
    }
    const named = /already present as (.+)$/.exec(reason)?.[1];
    const byKey =
      named && this.snapshot.entries.find((e) => e.citekey === named);
    return byKey ? byKey.citekey : null;
  }

  /** A file in files/ with exactly `file`'s bytes: a PDF with no DOI has no fingerprint, so without this it could be added again and again. Checked for a dropped file (prepareFileImport) and for one attached to an import by DOI or by hand (PreviewEditor). */
  async findIdenticalFile(file: File): Promise<ImportDuplicate | null> {
    for (const name of this.snapshot.files) {
      // A name the store won't open (e.g. "My Scan.pdf", put there by hand) would make every import fail, not just match nothing.
      if (!fileNameOf(name)) continue;
      const handle = await this.store.fileHandle(name);
      if (!handle) continue;
      const existing = await handle.getFile();
      if (!(await filesAreIdentical(file, existing))) continue;
      const owner = this.snapshot.entries.find((e) =>
        e.files.some((f) => fileNameOf(f.path) === name),
      );
      return {
        citekey: owner?.citekey ?? null,
        reason: `identical to the file already in the library as ${name}`,
        source: "file",
      };
    }
    return null;
  }

  /** DOI -> a preview the caller shows before writing anything; never touches disk beyond the read reload() already did. */
  async prepareDoiImport(doi: string): Promise<ImportPreview> {
    const normalized = normalizeDoi(doi);
    if (!normalized || !doiIsRequestable(normalized)) {
      throw new Error("That doesn't look like a DOI (expected 10.xxxx/...).");
    }
    const registrarMeta = await this.fetchRegistrar(normalized);
    if (!registrarMeta)
      throw new Error("Could not fetch metadata for this DOI.");
    const meta: EntryMeta = { ...registrarMeta, doi: normalized, citekey: "" };
    meta.citekey = makeCitekeyFor(meta);
    return { meta, enrichment: "registrar", duplicate: this.duplicateOf(meta) };
  }

  /** A file -> a preview: a PDF is DOI-sniffed and enriched when possible, any other file is titled from its name; `sniff` is injectable so a caller with a better DOI reader can supply one. */
  async prepareFileImport(
    file: File,
    sniff: (file: File) => Promise<string | null> = sniffDoiFromPdf,
  ): Promise<ImportPreview> {
    const doi = isPdf(file) ? await sniff(file) : null;
    let meta: EntryMeta = {
      type: typeForFile(file),
      citekey: "",
      title: titleFromFileName(file.name),
      doi: doi ?? null,
    };
    let enrichment: EnrichmentSource = doi ? "lookup-failed" : "no-doi";
    if (doi) {
      const registrarMeta = await this.fetchRegistrar(doi);
      if (registrarMeta) {
        meta = { ...registrarMeta, doi, citekey: "" };
        enrichment = "registrar";
      }
    }
    meta.citekey = makeCitekeyFor(meta);
    const duplicate =
      this.duplicateOf(meta) ?? (await this.findIdenticalFile(file));
    return { meta, enrichment, duplicate };
  }

  /** A preview per file, with a few registrar lookups at a time; a file that fails comes back as its `error`, and one with the same bytes as an earlier file in the batch is flagged as a duplicate. */
  async prepareBatchImport(files: readonly File[]): Promise<BatchFileResult[]> {
    const BATCH_CONCURRENCY = 3;
    const results: BatchFileResult[] = new Array(
      files.length,
    ) as BatchFileResult[];
    let next = 0;
    const worker = async () => {
      while (next < files.length) {
        const i = next++;
        const file = files[i];
        try {
          results[i] = {
            file,
            preview: await this.prepareFileImport(file),
            error: null,
          };
        } catch (error) {
          results[i] = { file, preview: null, error: describeError(error) };
        }
      }
    };
    await Promise.all(
      Array.from({ length: Math.min(BATCH_CONCURRENCY, files.length) }, worker),
    );

    const seen: File[] = [];
    for (const result of results) {
      if (!result.preview || result.preview.duplicate) {
        continue; // already an error, or already flagged — not a candidate to compare later files against
      }
      let matchesEarlier = false;
      for (const other of seen) {
        if (await filesAreIdentical(result.file, other)) {
          matchesEarlier = true;
          break;
        }
      }
      seen.push(result.file);
      if (matchesEarlier) {
        result.preview = {
          ...result.preview,
          duplicate: {
            citekey: null,
            reason: "identical to another file already in this batch",
            source: "file",
          },
        };
      }
    }
    return results;
  }

  /** A manual entry -> a preview, no network. */
  prepareManualImport(meta: EntryMeta): ImportPreview {
    const withKey: EntryMeta = {
      ...meta,
      citekey: meta.citekey || makeCitekeyFor(meta),
    };
    return {
      meta: withKey,
      enrichment: "manual",
      duplicate: this.duplicateOf(withKey),
    };
  }

  /** Write a previewed import, with its file if any; `warning` is what the save could not do (store the file, remove its backup), which nothing in the entry itself shows. */
  async confirmImport(
    meta: EntryMeta,
    file: File | null,
  ): Promise<{
    citekey: string;
    filename: string | null;
    warning: string | null;
  }> {
    const result = await this.store.saveEntry(
      meta,
      file,
      file ? extensionFor(file) : undefined,
    );
    await this.reload();
    if (!result.changed)
      throw new Error(`Already in the library: ${result.reason}`);
    return {
      citekey: result.citekey,
      filename: result.filename,
      warning:
        [result.fileWarning, result.libraryWarning].filter(Boolean).join(" ") ||
        null,
    };
  }

  /** The entries of a .bib another tool wrote, or of BibTeX pasted in, each checked against the library as computeAppendAll would add it; nothing is written. */
  async prepareBibImport(source: File | string): Promise<BibImportRow[]> {
    const text =
      typeof source === "string" ? source : await bibFileText(source);
    const rows = readForeignBib(text).map(toImportRow);
    const { results } = computeAppendAll(
      await this.store.readLibrary(),
      readableMetas(rows),
    );
    return withResults(rows, results, "new");
  }

  /** Copies the readable rows into library.bib in one write, each checked again against the file as it is now, and returns what became of each. */
  async confirmBibImport(
    rows: readonly BibImportRow[],
  ): Promise<BibImportRow[]> {
    const { results } = await this.mutate((text) =>
      computeAppendAll(text, readableMetas(rows)),
    );
    return withResults(rows, results, "added");
  }

  /** A preview for turning an unlinked file already in files/ into a new entry, read as an imported file is: a PDF has its DOI sniffed from the copy already on disk. */
  async prepareEntryForFile(fileName: string): Promise<ImportPreview> {
    const handle = await this.store.fileHandle(fileName);
    if (!handle) throw new Error(`${fileName} is no longer in files/.`);
    const file = await handle.getFile();
    const doi = isPdf(file) ? await sniffDoiFromPdf(file) : null;
    let meta: EntryMeta = {
      type: typeForFile(file),
      citekey: "",
      title: titleFromFileName(fileName),
      doi: doi ?? null,
    };
    let enrichment: EnrichmentSource = doi ? "lookup-failed" : "no-doi";
    if (doi) {
      const registrarMeta = await this.fetchRegistrar(doi);
      if (registrarMeta) {
        meta = { ...registrarMeta, doi, citekey: "" };
        enrichment = "registrar";
      }
    }
    meta.citekey = makeCitekeyFor(meta);
    return { meta, enrichment, duplicate: this.duplicateOf(meta) };
  }

  /** Creates a new entry for a file already in files/ ("unlinked file"), without writing the file again. */
  async confirmLinkNewEntry(
    meta: EntryMeta,
    fileName: string,
  ): Promise<string> {
    const result = await this.mutate((text) =>
      computeAppend(text, { ...meta, file: safeFileReference(fileName) }),
    );
    if (!result.changed)
      throw new Error(`Already in the library: ${result.reason}`);
    return result.citekey;
  }
}

/** The entry as `text` holds it now, for a write to build on instead of the snapshot another tool may have moved past. */
function currentEntry(text: string, citekey: string): ReferenceEntry {
  const raw = parseBib(text).entries.find(
    (e) => !e.commented && e.citekey === citekey,
  );
  if (!raw) throw new Error(`No entry ${citekey} in the current library.`);
  return toReferenceEntry(raw);
}

/** currentEntry, refused when its `file` field also links a path parseFileList drops, since rewriting that field would erase the link. */
function entryForFileEdit(text: string, citekey: string): ReferenceEntry {
  const entry = currentEntry(text, citekey);
  const [unreadable] = unreadableFileLinks(entryField(entry.raw, "file"));
  if (unreadable !== undefined) {
    throw new Error(
      `${citekey}'s file field also links ${safeDisplay(unreadable).slice(0, 120)}, which this app can't manage; rewriting the field would erase that link, so nothing was changed.`,
    );
  }
  return entry;
}

/** A .bib's text: UTF-8, as every current tool writes one, or else Windows-1252, as older JabRef did by default, rather than read it as replacement characters. */
async function bibFileText(file: File): Promise<string> {
  // Held to library.bib's own cap before a byte is read: a dropped file of any size would otherwise be read whole, and then decoded, first.
  if (file.size > MAX_BIB_BYTES) {
    const mib = (bytes: number) => Math.ceil(bytes / (1024 * 1024));
    throw new Error(
      `${file.name} is too large to copy in (${mib(file.size)} MiB; limit is ${mib(MAX_BIB_BYTES)} MiB).`,
    );
  }
  const bytes = await file.arrayBuffer();
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

function toImportRow(entry: ForeignEntry): BibImportRow {
  return {
    line: entry.line,
    citekey: entry.citekey,
    title: entry.meta?.title ?? null,
    status: entry.meta ? "new" : "unreadable",
    renamedTo: null,
    reason: entry.error,
    linkedFiles: entry.linkedFiles,
    meta: entry.meta,
  };
}

function readableMetas(rows: readonly BibImportRow[]): EntryMeta[] {
  return rows.flatMap((row) => (row.meta ? [row.meta] : []));
}

/** `rows` with computeAppendAll's `results` for their readable ones, in order: each it adds marked `status`, each it finds already held a duplicate. */
function withResults(
  rows: readonly BibImportRow[],
  results: AppendAllResult["results"],
  status: "new" | "added",
): BibImportRow[] {
  let next = 0;
  return rows.map((row) => {
    if (!row.meta) return row;
    const { changed, reason, citekey } = results[next++];
    return changed
      ? {
          ...row,
          status,
          reason: null,
          renamedTo: citekey === row.citekey ? null : citekey,
        }
      : { ...row, status: "duplicate", reason, renamedTo: null };
  });
}

function makeCitekeyFor(meta: EntryMeta): string {
  return makeCitekey(
    meta as {
      author?: string | null;
      year?: string | null;
      title?: string | null;
    },
  );
}

/** Whether a DOI can be read out of `file`, which only a PDF carries; a drop skips the picker's filter, so the name or type decides. */
function isPdf(file: File): boolean {
  return file.type === "application/pdf" || /\.pdf$/i.test(file.name);
}

/** The entry type a file suggests before anyone picks one: a recording's own type, anything else a document. */
function typeForFile(file: File): string {
  const kind = file.type.split("/")[0];
  return kind === "video" || kind === "audio" ? kind : "misc";
}

/** The extension an imported file is saved with: "pdf" for a PDF whatever its name says, otherwise its own. */
function extensionFor(file: File): string {
  return isPdf(file) ? "pdf" : (/\.([^.]+)$/.exec(file.name)?.[1] ?? "");
}
