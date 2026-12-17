// The .bib is the source of truth (see README): an entry names its file, and the folder listing is checked against that claim, never the reverse.

import { fileNameOf } from "./bibcore";
import type { ReferenceEntry } from "./entry";

export interface IntegrityIssue {
  kind: "missing-file" | "unlinked-file";
  citekey?: string;
  file: string;
}

/** Every path component library.bib names anywhere, lowercased, with the `$\backslash$` and backslash-before-punctuation escapes other tools write undone: a link this app can't parse (another tool's path form, a commented-out entry, another field) still points at its file. One pass over the text, not one search per file. */
export function mentionedNames(libraryText: string): Set<string> {
  const unescaped = libraryText
    .replace(/\$\\backslash\$/g, "\\")
    .replace(/\\([^A-Za-z0-9\\])/g, "$1");
  return new Set(unescaped.toLowerCase().split(/[\\/:{}"'\s;=,#]+/));
}

/** `libraryText` is the library.bib `entries` were parsed from. */
export function computeFileIssues(
  entries: ReferenceEntry[],
  files: readonly string[],
  libraryText: string,
): IntegrityIssue[] {
  const present = new Set(files);
  const issues: IntegrityIssue[] = [];
  // Every name a link this app can read points at, lowercased: those files are linked, whatever else the text says.
  const linked = new Set<string>();

  for (const entry of entries) {
    for (const { path } of entry.files) {
      const name = fileNameOf(path);
      if (!name) continue; // not a files/<name> reference this project wrote; not ours to flag
      linked.add(name.toLowerCase());
      if (!present.has(name)) {
        issues.push({
          kind: "missing-file",
          citekey: entry.citekey,
          file: name,
        });
      }
    }
  }
  // Unlinked only when library.bib names the file nowhere, not merely in no link parseFileList reads: the list offers each one for deletion. Searched for only when some file has no readable link, since reading every word of a large library takes far longer than the links do.
  const unread = files.filter((name) => !linked.has(name.toLowerCase()));
  if (unread.length === 0) return issues;
  const mentioned = mentionedNames(libraryText);
  for (const name of unread) {
    if (!mentioned.has(name.toLowerCase())) {
      issues.push({ kind: "unlinked-file", file: name });
    }
  }
  return issues;
}

/** A problem that blocks writing until a person resolves it outside the app: reported by the store itself, not derived from entries/files. */
export interface BlockingIssue {
  kind: "interrupted-save" | "conflict-copy";
  detail: string;
}
