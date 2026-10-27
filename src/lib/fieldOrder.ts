import type { EditableField } from "./bib-core";

/** Type, title, author, journal (or booktitle) and year lead, in that order, in the detail panel and Add a reference alike (see FieldRows), and DOI comes last, after any field of the record's own, where the detail panel's DOI row sits; the rest keep editableFields's own order. This is the canonical version of that order: the web importer holds a read-only copy of the result as its src/meta-edit.mjs DISPLAY_ORDER, so any change here must be copied there by hand. */
const LEADING_FIELDS = [
  "type",
  "title",
  "author",
  "journal",
  "booktitle",
  "year",
];

export function orderFields(fields: EditableField[]): EditableField[] {
  const rank = (name: string) => {
    const i = LEADING_FIELDS.indexOf(name);
    if (i !== -1) return i;
    return name === "doi" ? LEADING_FIELDS.length + 1 : LEADING_FIELDS.length;
  };
  return [...fields].sort((a, b) => rank(a.name) - rank(b.name));
}
