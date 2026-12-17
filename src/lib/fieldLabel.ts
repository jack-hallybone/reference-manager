// BibTeX reads field names case-insensitively, so a label cased like the app's other labels still names the field its row writes.
const ACRONYMS = new Set(["doi", "isbn", "isrn", "issn", "url"]);

/** A field's label: "title" shows as "Title", "doi" as "DOI". */
export function fieldLabel(name: string): string {
  return ACRONYMS.has(name)
    ? name.toUpperCase()
    : name.charAt(0).toUpperCase() + name.slice(1);
}
