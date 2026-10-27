import type { ReferenceEntry } from "./entry";
import { tagWithin } from "./bib-core";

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

export function matchesSearch(entry: ReferenceEntry, query: string): boolean {
  const needle = query.trim().toLowerCase();
  return !needle || entry.searchText.includes(needle);
}
