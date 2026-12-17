// The read model for one library row: a BibEntry projected to the fields the UI shows; `raw` stays attached so the detail/edit panel can reach any field without this module re-listing them.

import {
  decodeLatex,
  entryField,
  familyName,
  isProseField,
  normalizeDoi,
  parseFileList,
  parseKeywords,
  readTimestamps,
  shortAuthors,
  splitNames,
  type BibEntry,
  type FileRef,
} from "./bibcore";

/** Drag payload MIME type for dragging an entry onto a sidebar tag, so a drop handler can tell it apart from an OS file drag ("Files") without guessing. */
export const CITEKEY_DRAG_TYPE = "application/x-rm-citekey";

export interface ReferenceEntry {
  citekey: string;
  type: string;
  title: string | null;
  author: string | null;
  /** Each author's family name, decoded: what the short Author column and its sort read. */
  authorFamilies: string[];
  year: string | null;
  doi: string | null;
  /** The entry's url when it is a web address, for a link to open; null otherwise, so a hand-written javascript: or file: url is never linked. */
  url: string | null;
  /** The primary (first) linked file's path, or null — what a double-click opens. Most entries have exactly one. */
  file: string | null;
  /** Every linked file, in order; `files[0]` is `file` above. Almost always one. */
  files: FileRef[];
  tags: string[];
  added: string | null;
  updated: string | null;
  /** What the search box looks in, lowercased and without accents (see matchesSearch): key, title, author, year, journal or proceedings, DOI, tags and note; built once per load rather than on every keystroke. */
  searchText: string;
  raw: BibEntry;
}

/** A field's stored value, decoded like bibcore's registrar reader decodes one: prose may carry TeX escapes (decodeLatex resolves them); the identifiers read here (year, doi) never do. */
function decodedField(entry: BibEntry, name: string): string | null {
  const raw = entryField(entry, name);
  if (raw == null) return null;
  return isProseField(name) ? decodeLatex(raw) : raw;
}

export function toReferenceEntry(entry: BibEntry): ReferenceEntry {
  const { added, updated } = readTimestamps((name) => entryField(entry, name));
  const files = parseFileList(entryField(entry, "file"));
  const title = decodedField(entry, "title");
  const author = decodedField(entry, "author");
  const year = decodedField(entry, "year");
  // Normalised, not just decoded: a hand-typed or externally-written entry can carry any casing, and every entry should read the same way.
  const doi = normalizeDoi(decodedField(entry, "doi"));
  const tags = parseKeywords(decodedField(entry, "keywords"));
  return {
    citekey: entry.citekey,
    type: entry.type,
    title,
    author,
    // From the RAW field: decoding first would strip the braces that keep a corporate author like "{Barnes and Noble}" from being split on its own "and".
    authorFamilies: splitNames(entryField(entry, "author")).map((name) =>
      decodeLatex(familyName(name)),
    ),
    year,
    doi,
    url: webAddress(entryField(entry, "url")),
    file: files[0]?.path ?? null,
    files,
    tags,
    added,
    updated,
    searchText: [
      entry.citekey,
      title,
      author,
      year,
      decodedField(entry, "journal"),
      decodedField(entry, "booktitle"),
      doi,
      ...tags,
      decodedField(entry, "note"),
    ]
      .join(" ")
      .toLowerCase()
      .normalize("NFD")
      .replace(/\p{M}/gu, ""),
    raw: entry,
  };
}

/** The entries exactly as library.bib has them, a blank line apart: what Copy BibTeX and Export .bib give. */
export function entriesAsBibtex(entries: readonly ReferenceEntry[]): string {
  return `${entries.map((e) => e.raw.raw).join("\n\n")}\n`;
}

function webAddress(value: string | null): string | null {
  try {
    const url = new URL(value?.trim() ?? "");
    return url.protocol === "https:" || url.protocol === "http:"
      ? url.href
      : null;
  } catch {
    return null;
  }
}

/** "Doe", "Doe and Roe", "Doe et al." — what the Author column shows; the full list stays in entry.author for the detail panel and the tooltip. */
export function shortAuthor(entry: ReferenceEntry): string {
  return shortAuthors(entry.authorFamilies);
}

/** The first author's family name, lowercased, for a sort key coherent with the column's own short form (and with its typeahead, which jumps by this same text — see sortKeyText). */
export function sortAuthor(entry: ReferenceEntry): string {
  return (entry.authorFamilies[0] ?? "").toLowerCase();
}

export type SortKey = "author" | "year" | "title" | "added" | "updated";

const KEY_FOR: Record<SortKey, (e: ReferenceEntry) => string> = {
  author: sortAuthor,
  year: (e) => e.year ?? "",
  title: (e) => (e.title ?? "").toLowerCase(),
  added: (e) => e.added ?? "",
  updated: (e) => e.updated ?? "",
};

// localeCompare's own order (the default locale, default options), from one collator rather than a lookup on every comparison.
const collator = new Intl.Collator();

export function compareEntries(
  a: ReferenceEntry,
  b: ReferenceEntry,
  sort: SortKey,
): number {
  const keyed = collator.compare(KEY_FOR[sort](a), KEY_FOR[sort](b));
  if (keyed !== 0) return keyed;
  return collator.compare(a.citekey, b.citekey);
}

/** `entries` in compareEntries order, reversed when not `ascending`: each entry's key is read once, not on every comparison, which on thousands of entries was most of a sort's time. */
export function sortEntries(
  entries: readonly ReferenceEntry[],
  sort: SortKey,
  ascending: boolean,
): ReferenceEntry[] {
  const direction = ascending ? 1 : -1;
  return entries
    .map((entry) => ({ entry, key: KEY_FOR[sort](entry) }))
    .sort(
      (a, b) =>
        (collator.compare(a.key, b.key) ||
          collator.compare(a.entry.citekey, b.entry.citekey)) * direction,
    )
    .map(({ entry }) => entry);
}

/** The same text a column sorts by, for the list's own typeahead — reuses compareEntries's key so a jump can never disagree with the shown order. A date keeps only its digits, so typing 202610 reaches the first entry shown from October 2026; other text loses its accents, since the sort puts a letter before its accent, so typing o reaches Ó among the o's. */
export function sortKeyText(entry: ReferenceEntry, sort: SortKey): string {
  const key = KEY_FOR[sort](entry);
  if (sort === "added" || sort === "updated") return key.replace(/\D/g, "");
  return key.normalize("NFD").replace(/\p{M}/gu, "");
}
