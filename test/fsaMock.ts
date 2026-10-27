// A minimal in-memory directory satisfying bib-core's DirectoryHandleLike, so Library/FsaBibStore tests exercise the real read/write path without a browser.

import type {
  DirectoryHandleLike,
  FileHandleLike,
  WritableFileStreamLike,
} from "../src/lib/bib-core";

// Every write's lastModified, strictly increasing, so two writes in one millisecond still differ, as a real disk's finer clock makes them (see libraryStamp).
let clock = 0;
function written(parts: BlobPart[], name: string): File {
  clock = Math.max(clock + 1, Date.now());
  return new File(parts, name, { lastModified: clock });
}

function notFound(name: string): Error {
  return Object.assign(new Error(`${name} not found`), {
    name: "NotFoundError",
  });
}

class MemoryFileHandle implements FileHandleLike {
  constructor(
    private readonly dir: MemoryDirectoryHandle,
    private readonly name: string,
  ) {}
  async getFile(): Promise<File> {
    const file = this.dir.files.get(this.name);
    if (!file) throw notFound(this.name);
    return file;
  }
  async createWritable(): Promise<WritableFileStreamLike> {
    const parts: BlobPart[] = [];
    const dir = this.dir;
    const name = this.name;
    return {
      async write(data: BlobPart) {
        parts.push(data);
      },
      async close() {
        if (dir.fullDisk) {
          throw Object.assign(new Error("disk full"), {
            name: "QuotaExceededError",
          });
        }
        dir.files.set(name, written(parts, name));
      },
      async abort() {},
    };
  }
}

export class MemoryDirectoryHandle implements DirectoryHandleLike {
  files = new Map<string, File>();
  dirs = new Map<string, MemoryDirectoryHandle>();
  /** What queryPermission answers; "prompt" is a folder picked in an earlier browser session, which requestPermission grants. */
  permission: PermissionState = "granted";
  /** Simulates a full disk: a write into this folder fails when it's closed, leaving only the empty file getFileHandle({ create: true }) made, as a real one does. */
  fullDisk = false;
  #deleted = false;

  /** The folder's own name, as a picked folder's handle reports it. */
  constructor(readonly name = "folder") {}

  async queryPermission(): Promise<PermissionState> {
    return this.permission;
  }
  async requestPermission(): Promise<PermissionState> {
    this.permission = "granted";
    return this.permission;
  }
  async isSameEntry(other: unknown): Promise<boolean> {
    return other === this;
  }

  /** Simulates the folder being moved, unmounted or deleted out from under an already-held handle: every call that touches the underlying entry now throws NotFoundError, matching a real FileSystemDirectoryHandle. */
  markDeleted(): void {
    this.#deleted = true;
  }

  async getFileHandle(
    name: string,
    options?: { create?: boolean },
  ): Promise<FileHandleLike> {
    if (this.#deleted) throw notFound(name);
    if (!this.files.has(name)) {
      if (!options?.create) throw notFound(name);
      this.files.set(name, written([], name));
    }
    return new MemoryFileHandle(this, name);
  }
  async getDirectoryHandle(
    name: string,
    options?: { create?: boolean },
  ): Promise<DirectoryHandleLike> {
    if (this.#deleted) throw notFound(name);
    if (!this.dirs.has(name)) {
      if (!options?.create) throw notFound(name);
      this.dirs.set(name, new MemoryDirectoryHandle());
    }
    return this.dirs.get(name)!;
  }
  async removeEntry(name: string): Promise<void> {
    if (this.#deleted) throw notFound(name);
    if (this.files.delete(name) || this.dirs.delete(name)) return;
    throw notFound(name);
  }
  async *keys(): AsyncIterableIterator<string> {
    if (this.#deleted) throw notFound("(deleted directory)");
    yield* [...this.files.keys(), ...this.dirs.keys()];
  }
  async *entries(): AsyncIterableIterator<
    [string, { kind: "file" | "directory" }]
  > {
    if (this.#deleted) throw notFound("(deleted directory)");
    for (const name of this.files.keys()) yield [name, { kind: "file" }];
    for (const name of this.dirs.keys()) yield [name, { kind: "directory" }];
  }

  async text(name: string): Promise<string | null> {
    const blob = this.files.get(name);
    return blob ? blob.text() : null;
  }
  put(name: string, content: string): void {
    this.files.set(name, written([content], name));
  }
}

/** A serial Web Lock: fsa-store.mjs refuses to write without navigator.locks. */
export function installLocks(): void {
  if ((globalThis.navigator as { locks?: unknown } | undefined)?.locks) return;
  let tail = Promise.resolve();
  const locks = {
    request<T>(_name: string, fn: () => Promise<T>): Promise<T> {
      const run = tail.then(fn);
      tail = run.then(
        () => undefined,
        () => undefined,
      );
      return run;
    },
  };
  Object.defineProperty(globalThis.navigator, "locks", {
    value: locks,
    configurable: true,
  });
}
