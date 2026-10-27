import {
  decodeLatex,
  familyName,
  shortAuthors,
  splitNames,
} from "../lib/bib-core";

/** Inline help for the author field: the expected form, plus — once something is typed — a live preview computed the same way the Author column itself reads it (see entry.ts's authorFamilies), so a mistake in the name list is visible before saving rather than only showing up later in the list. */
export function AuthorFieldHelp({ id, value }: { id: string; value: string }) {
  const trimmed = value.trim();
  const families = splitNames(value).map((name) =>
    decodeLatex(familyName(name)),
  );
  const short = shortAuthors(families) || "No author";
  const parsed =
    families.length > 1 ? ` — parsed as ${families.join(", ")}` : "";

  return (
    <p id={id} className="text-xs text-muted">
      Format: Surname, Given and Surname, Given.
      {trimmed && ` Shows as “${short}”${parsed}.`}
    </p>
  );
}
