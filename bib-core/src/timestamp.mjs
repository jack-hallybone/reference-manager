// The canonical version of this file is reference-manager/bib-core/src/timestamp.mjs; literature-pdf-bibtex-downloader holds a read-only copy at src/timestamp.mjs. Change the canonical version only, then copy it by hand over every copy; a copy is never changed on its own, so suggest the change for the canonical version, which decides. JabRef's `creationdate` / `modificationdate` form: ISO 8601 local time with no zone, e.g. 2026-09-16T10:32:00 — sorts lexically, and is what JabRef itself writes and parses.

const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/;

const two = (n) => String(n).padStart(2, "0");

/** @param {Date} [date] */
export function localTimestamp(date = new Date()) {
  return (
    `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}` +
    `T${two(date.getHours())}:${two(date.getMinutes())}:${two(date.getSeconds())}`
  );
}

/** The value if it is a timestamp in the form above, else null; Better BibTeX's zoned form is accepted by trimming its offset. */
export function safeTimestamp(value) {
  if (value == null) return null;
  const s = String(value)
    .trim()
    .replace(/(?:Z|[+-]\d{2}:?\d{2})$/, "");
  return TIMESTAMP.test(s) ? s : null;
}

/** Date added / updated as the reader finds them: JabRef's names first, Better BibTeX's as the fallback. */
export function readTimestamps(fieldValue) {
  return {
    added: safeTimestamp(
      fieldValue("creationdate") ?? fieldValue("date-added"),
    ),
    updated: safeTimestamp(
      fieldValue("modificationdate") ?? fieldValue("date-modified"),
    ),
  };
}
