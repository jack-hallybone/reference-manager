// bibcore (this project's bibcore/) is plain JS with no .d.ts; allowJs infers types too shallowly (e.g. a default like `pdfBlob = null` narrows to `null`, not `Blob | null`), so every function this app calls is re-typed here, once.

import * as runtime from "../bibcore/index.mjs";

// ---- shapes ------------------------------------------------------------

export interface BibField {
  name: string;
  value: string;
  kind: "braced" | "quoted" | "bare";
}

export interface BibEntry {
  type: string;
  citekey: string;
  fields: BibField[];
  raw: string;
  start: number;
  end: number;
  commented: boolean;
  doi: string | null;
  title: string | null;
  author: string | null;
  year: string | null;
}

export interface DuplicateIndex {
  citekeys: Set<string>;
  dois: Set<string>;
  fingerprints: Map<string, { citekey: string; doiless: string | null }>;
}

export interface DuplicateResult {
  duplicate: boolean;
  reason: string | null;
}

/** The record every write op takes and returns: bibcore's field set is open, so this stays a loose record rather than one property per known field. */
export type EntryMeta = Record<string, string | null | undefined> & {
  citekey: string;
  type?: string;
};

interface ChangeResult {
  newText: string;
  changed: boolean;
  citekey: string;
}
interface AppendResult extends ChangeResult {
  reason: string | null;
}

// ---- bib-parse.mjs -------------------------------------------------------

export const parseBib: (text: string) => { entries: BibEntry[] } =
  runtime.parseBib;
export const entryField: (entry: BibEntry, name: string) => string | null =
  runtime.entryField;
export const indexEntries: (entries: BibEntry[]) => DuplicateIndex =
  runtime.indexEntries;
export const isDuplicate: (
  candidate: EntryMeta,
  index: DuplicateIndex,
) => DuplicateResult = runtime.isDuplicate;

// ---- bib-edit.mjs --------------------------------------------------------

export const computeAppend: (
  oldText: string,
  meta: EntryMeta,
  options?: { now?: Date },
) => AppendResult = runtime.computeAppend;
/** What computeAppendAll did with each record, in order: `changed: false` with a reason means it was already held. */
export interface AppendAllResult {
  newText: string;
  changed: boolean;
  results: Array<{ changed: boolean; reason: string | null; citekey: string }>;
}
export const computeAppendAll: (
  oldText: string,
  metas: readonly EntryMeta[],
  options?: { now?: Date },
) => AppendAllResult = runtime.computeAppendAll;
export const updateEntry: (
  oldText: string,
  citekey: string,
  patch: { type?: string; fields?: Record<string, string | null | undefined> },
  options?: { now?: Date },
) => ChangeResult = runtime.updateEntry;
export type EntryPatch = {
  type?: string;
  fields?: Record<string, string | null | undefined>;
};
export const updateEntries: (
  oldText: string,
  edits: readonly { citekey: string; patch: EntryPatch }[],
  options?: { now?: Date },
) => ChangeResult = runtime.updateEntries;
export const removeEntry: (oldText: string, citekey: string) => ChangeResult =
  runtime.removeEntry;
export const removeEntries: (
  oldText: string,
  citekeys: readonly string[],
) => ChangeResult = runtime.removeEntries;
export const renameEntry: (
  oldText: string,
  citekey: string,
  newKey: string,
  options?: { now?: Date },
) => ChangeResult = runtime.renameEntry;

// ---- bib-import.mjs --------------------------------------------------------

/** One entry of a .bib another tool wrote: `meta` to add, or `error` saying why it can't be read. */
export interface ForeignEntry {
  /** Where it starts in the text, counting from 1. */
  line: number;
  /** As the text has it; null when it has none to read. */
  citekey: string | null;
  meta: EntryMeta | null;
  error: string | null;
  /** It named files of its own, which are left out: another tool's paths are out of a browser's reach. */
  linkedFiles: boolean;
}
// `as`: the JS side's JSDoc types `meta` as a plain record, looser than EntryMeta, though it always carries a citekey.
export const readForeignBib = runtime.readForeignBib as (
  text: string,
) => ForeignEntry[];

// ---- bib-render.mjs --------------------------------------------------------

export const safeFileReference: (
  value: string | null | undefined,
) => string | null = runtime.safeFileReference;
export const fileNameOf: (
  reference: string | null | undefined,
) => string | null = runtime.fileNameOf;

/** One linked file, in the order the `file` field lists it — the first is the entry's primary document. */
export interface FileRef {
  path: string;
  description: string;
  type: string;
  /** JabRef's fourth column, the address the file was downloaded from; carried so rewriting the list keeps it. */
  sourceUrl?: string;
}
// `as`: allowJs infers path as `string | null` from the .filter() the JS side uses to drop an invalid one, since a bare predicate doesn't narrow it.
export const parseFileList = runtime.parseFileList as (
  raw: string | null | undefined,
) => FileRef[];
export const formatFileList: (
  files: readonly Partial<FileRef>[],
) => string | null = runtime.formatFileList;
export const unreadableFileLinks: (raw: string | null | undefined) => string[] =
  runtime.unreadableFileLinks;
/** Whether a field is prose (may carry LaTeX escapes) rather than an identifier — the same split bib-render writes by, needed to decode a raw value before showing it (see DetailPanel's entryToMeta). */
export const isProseField: (name: string) => boolean = runtime.isProseField;
/** Undoes exactly the escapes bib-render writes (TEX_ESCAPES) and no other LaTeX: how an identifier such as `pages` reads back, keeping its "--". */
export const decodeTexEscapes: (value: string | null | undefined) => string =
  runtime.decodeTexEscapes;

// ---- identity.mjs --------------------------------------------------------

export const normalizeDoi: (value: string | null | undefined) => string | null =
  runtime.normalizeDoi;
export const doiIsRequestable: (doi: string | null | undefined) => boolean =
  runtime.doiIsRequestable;

// ---- citekey.mjs --------------------------------------------------------

export const makeCitekey: (meta: {
  author?: string | null;
  year?: string | null;
  title?: string | null;
}) => string = runtime.makeCitekey;
/** "ShortAuthor-Year-Title", filesystem-safe, falling back to the citekey when there isn't enough metadata to build it — see citekey.mjs. */
export const suggestedFileBaseName: (
  meta: { author?: string | null; year?: string | null; title?: string | null },
  citekey: string,
) => string = runtime.suggestedFileBaseName;

// ---- names.mjs --------------------------------------------------------

export const splitNames: (value: string | null | undefined) => string[] =
  runtime.splitNames;
export const familyName: (name: string) => string = runtime.familyName;
export const shortAuthors: (
  families: ReadonlyArray<string | null | undefined>,
) => string = runtime.shortAuthors;

// ---- keywords.mjs --------------------------------------------------------

export const TAG_HIERARCHY: string = runtime.TAG_HIERARCHY;
export const parseKeywords: (raw: string | null | undefined) => string[] =
  runtime.parseKeywords;
export const formatKeywords: (tags: string[]) => string | null =
  runtime.formatKeywords;
export const checkTag: (tag: string) => string | null = runtime.checkTag;
export const tagAncestors: (tag: string) => string[] = runtime.tagAncestors;
export const tagWithin: (tag: string, folder: string) => boolean =
  runtime.tagWithin;

// ---- timestamp.mjs --------------------------------------------------------

export const readTimestamps: (fieldValue: (name: string) => string | null) => {
  added: string | null;
  updated: string | null;
} = runtime.readTimestamps;

// ---- registrar.mjs --------------------------------------------------------

export interface RegistrarEndpoints {
  doiOrg: (doi: string) => string;
  crossref: (doi: string) => string;
  datacite: (doi: string) => string;
}
export const ENDPOINTS: RegistrarEndpoints = runtime.ENDPOINTS;
export const fetchBibtexByDoi: (
  doi: string,
  fetchImpl?: typeof fetch,
  options?: { timeoutMs?: number; endpoints?: Array<(doi: string) => string> },
) => Promise<string | null> = runtime.fetchBibtexByDoi;
// `as`, not an annotated const: registrar's JS default (`url = null`) makes allowJs infer too narrow a type, and only an assertion allows the overlap without an exact contravariant match.
export const bibtexToMeta = runtime.bibtexToMeta as (
  bibtex: string,
  options?: { url?: string | null },
) => EntryMeta | null;

// ---- latex.mjs --------------------------------------------------------

export const decodeLatex: (value: string | null | undefined) => string =
  runtime.decodeLatex;

// ---- text-safety.mjs --------------------------------------------------------

export const safeDisplay: (value: string) => string = runtime.safeDisplay;

// ---- meta-edit.mjs --------------------------------------------------------

export interface EditableField {
  name: string;
  max: number;
  long: boolean;
  options: Array<[string, string]> | null;
}

// `as`, not an annotated const: TYPE_OPTIONS's array-of-pairs literal infers as `readonly string[][]`, one step looser than the `[string, string]` tuple this project reads.
export const editableFields = runtime.editableFields as (
  meta: EntryMeta | null,
  extra?: string[],
) => EditableField[];
export const addableFields: (shownNames: string[]) => string[] =
  runtime.addableFields;
export const editableValue: (
  value: string | null | undefined,
  name?: string,
) => string = runtime.editableValue;
export const checkField: (name: string, raw: string) => string | null =
  runtime.checkField;
export const checkFieldName: (
  name: string,
  shownNames: string[],
) => string | null = runtime.checkFieldName;
export const applyEdits: (
  base: EntryMeta,
  values: Record<string, string>,
  options?: { deriveCitekey?: boolean },
) => { meta: EntryMeta | null; edited: string[]; errors: string[] } =
  runtime.applyEdits;

// ---- field-input.mjs --------------------------------------------------------

export const yearFromInput: (raw: string) => string | null =
  runtime.yearFromInput;
export const namesFromInput: (raw: string) => string[] = runtime.namesFromInput;

// ---- handle-store.mjs --------------------------------------------------------

export interface HandleStore<T> {
  load(): Promise<T | null>;
  update(transform: (current: T | null) => T): Promise<T>;
}
export const createHandleStore: <T = FileSystemDirectoryHandle>(options: {
  dbName: string;
  storeName?: string;
  key?: string;
}) => HandleStore<T> = runtime.createHandleStore;
export const verifyPermission: (
  handle: FileSystemDirectoryHandle,
  interactive: boolean,
) => Promise<boolean> = runtime.verifyPermission;

// ---- fsa-store.mjs --------------------------------------------------------

export const MAX_BIB_BYTES: number = runtime.MAX_BIB_BYTES;

/** What fsa-store.mjs actually calls on a directory handle — real FS Access handles satisfy this structurally, and so can a test double, without the browser type's full (partly deprecated) surface. */
export interface DirectoryHandleLike {
  getFileHandle(
    name: string,
    options?: { create?: boolean },
  ): Promise<FileHandleLike>;
  getDirectoryHandle(
    name: string,
    options?: { create?: boolean },
  ): Promise<DirectoryHandleLike>;
  removeEntry(name: string): Promise<void>;
  keys?(): AsyncIterable<string>;
  entries?(): AsyncIterable<[string, { kind: "file" | "directory" }]>;
}

export interface FileHandleLike {
  getFile(): Promise<File>;
  createWritable(): Promise<WritableFileStreamLike>;
}

export interface WritableFileStreamLike {
  write(data: BlobPart): Promise<void>;
  close(): Promise<void>;
  abort(): Promise<void>;
}

export interface SaveEntryResult {
  changed: boolean;
  citekey: string;
  reason: string | null;
  filename: string | null;
  fileWarning: string | null;
  libraryWarning: string | null;
}

export interface TransactHooks {
  verify?: () => Promise<void>;
  rollback?: (state: {
    librarySafe: boolean;
  }) => Promise<Error | null | undefined>;
}

export interface FsaBibStore {
  readLibrary(): Promise<string>;
  /** Changes whenever library.bib does; "" when there is none. */
  libraryStamp(): Promise<string>;
  listFiles(): Promise<string[]>;
  fileHandle(reference: string): Promise<FileHandleLike | null>;
  fileExists(reference: string): Promise<boolean>;
  conflictCopies(): Promise<string[]>;
  interruptedSave(): Promise<boolean>;
  transact<T extends { changed: boolean }>(
    transform: (oldText: string) => T | Promise<T>,
    hooks?: TransactHooks,
  ): Promise<T>;
  importFile(blob: Blob, name: string): Promise<string>;
  removeFile(reference: string): Promise<void>;
  /** Writes a file derived from library.bib beside it, when its text changed; `allowed` names the files that may be written. */
  writeDerivedFile(
    name: string,
    text: string,
    allowed: readonly string[],
  ): Promise<boolean>;
  /** `extension` is the saved file's, "pdf" unless given. */
  saveEntry(
    meta: EntryMeta,
    blob?: Blob | null,
    extension?: string,
  ): Promise<SaveEntryResult>;
}

interface FsaBibStoreConstructor {
  new (
    dirHandle: DirectoryHandleLike,
    options?: { lockName?: string },
  ): FsaBibStore;
}
// `as`, not an annotated const: the real class's JSDoc names the browser's FileSystemDirectoryHandle, narrower than the structural type this project calls it with (see DirectoryHandleLike).
export const FsaBibStore =
  runtime.FsaBibStore as unknown as FsaBibStoreConstructor;
