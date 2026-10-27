// Standalone-only: the folder picker and the saved list of libraries; an embedding host supplies its own FsaBibStore instead.

import { createHandleStore, verifyPermission } from "./bib-core";

/** A folder holding a library.bib and its files/, under the name its person gave it. */
export interface LibraryRecord {
  id: string;
  name: string;
  handle: FileSystemDirectoryHandle;
}

export interface SavedLibraries {
  libraries: LibraryRecord[];
  /** The library to open next time: the one last chosen. */
  activeId: string | null;
}

/** What a person's first library is called until they name it otherwise. */
export const FIRST_LIBRARY_NAME = "My Library";

const NO_LIBRARIES: SavedLibraries = { libraries: [], activeId: null };

// Changing either address strands what is already saved there (see bib-core's handle-store.mjs); pick once and keep it.
const saved = createHandleStore<SavedLibraries>({
  dbName: "reference-manager",
  key: "libraries",
});
// The one folder the app kept before it had libraries: read once, to carry it over as the first library, and never written again.
const singleFolder = createHandleStore({ dbName: "reference-manager" });

export async function loadLibraries(): Promise<SavedLibraries> {
  const current = await saved.load();
  if (current) return current;
  const folder = await singleFolder.load();
  if (!folder) return NO_LIBRARIES;
  const first = newLibrary(FIRST_LIBRARY_NAME, folder);
  // Another window may have carried it over first; if so, keep its copy.
  return saved.update(
    (stored) => stored ?? { libraries: [first], activeId: first.id },
  );
}

export function newLibrary(
  name: string,
  handle: FileSystemDirectoryHandle,
): LibraryRecord {
  return { id: crypto.randomUUID(), name, handle };
}

// Every change below applies to the list as stored now, not as this window last read it, so another window's change survives it.
function change(
  edit: (current: SavedLibraries) => SavedLibraries,
): Promise<SavedLibraries> {
  return saved.update((stored) => edit(stored ?? NO_LIBRARIES));
}

/** Adds a library and makes it the one to open next time. */
export function addLibrary(library: LibraryRecord): Promise<SavedLibraries> {
  return change(({ libraries }) => ({
    libraries: [...libraries, library],
    activeId: library.id,
  }));
}

/** Renames a library, or points it at another folder. */
export function editLibrary(
  id: string,
  edit: Partial<Omit<LibraryRecord, "id">>,
): Promise<SavedLibraries> {
  return change(({ libraries, activeId }) => ({
    libraries: libraries.map((l) => (l.id === id ? { ...l, ...edit } : l)),
    activeId,
  }));
}

/** Takes a library off the list; its folder and everything in it are left as they are. */
export function removeLibrary(id: string): Promise<SavedLibraries> {
  return change(({ libraries, activeId }) => {
    const rest = libraries.filter((l) => l.id !== id);
    return {
      libraries: rest,
      activeId: activeId === id ? (rest[0]?.id ?? null) : activeId,
    };
  });
}

export function rememberActiveLibrary(id: string): Promise<SavedLibraries> {
  return change(({ libraries }) => ({ libraries, activeId: id }));
}

/** The library already kept for this folder, if any: two entries for one folder would not be separate libraries. */
export async function libraryForFolder(
  handle: FileSystemDirectoryHandle,
  libraries: LibraryRecord[],
): Promise<LibraryRecord | undefined> {
  for (const library of libraries) {
    if (await library.handle.isSameEntry(handle)) return library;
  }
  return undefined;
}

/** Opens the OS folder picker; must run from a user gesture, which is also what requestPermission needs. */
export async function pickDirectory(): Promise<FileSystemDirectoryHandle> {
  // A bare global, not window.showDirectoryPicker: @types/wicg-file-system-access declares it as a global function, not a Window member.
  return showDirectoryPicker({
    mode: "readwrite",
    id: "reference-manager-library",
  });
}

export { verifyPermission };
