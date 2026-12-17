import type { ReferenceEntry } from "./entry";
import { tagWithin } from "./bibcore";

/** A tag selection needs every one of its tags (or a descendant of it). */
export type Selection =
  { kind: "all" } | { kind: "tag"; paths: string[] } | { kind: "untagged" };

export function matchesSelection(
  entry: ReferenceEntry,
  selection: Selection,
): boolean {
  switch (selection.kind) {
    case "all":
      return true;
    case "untagged":
      return entry.tags.length === 0;
    case "tag":
      return selection.paths.every((path) =>
        entry.tags.some((t) => tagWithin(t, path)),
      );
  }
}

/** Case and accents don't count, on either side: "schrodinger" finds Schrödinger, as "o" in the list's typeahead reaches Ó. */
export function matchesSearch(entry: ReferenceEntry, query: string): boolean {
  return searchFilter(query)(entry);
}

/** matchesSearch for one query and many entries: the query is folded once, not once per entry. */
export function searchFilter(
  query: string,
): (entry: ReferenceEntry) => boolean {
  const needle = query
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "");
  return (entry) => !needle || entry.searchText.includes(needle);
}
