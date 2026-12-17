import {
  decodeLatex,
  familyName,
  namesFromInput,
  yearFromInput,
} from "../lib/bibcore";

/** How the author (or editor) box will be read, in one short line: the number of people and their surnames, read the way the save will read them (namesFromInput), so a list split in the wrong place shows before it's saved. Empty, it gives an example instead. */
export function AuthorFieldHelp({ id, value }: { id: string; value: string }) {
  const names = namesFromInput(value);
  if (names.length === 0) {
    return (
      <p id={id} className="text-xs text-muted">
        e.g. Smith, John; Doe, Jane
      </p>
    );
  }
  const families = names.map((name) =>
    name === "others" ? "et al." : decodeLatex(familyName(name)),
  );
  const count = names.filter((name) => name !== "others").length;
  return (
    <p id={id} className="text-xs text-muted">
      {count === 1 ? "1 person" : `${count} people`}: {families.join(", ")}
    </p>
  );
}

/** The year a typed or pasted date saves as, shown only when the box holds more than the year itself. */
export function YearFieldHelp({ id, value }: { id: string; value: string }) {
  const trimmed = value.trim();
  const year = yearFromInput(trimmed);
  if (!year || year === trimmed) return null;
  return (
    <p id={id} className="text-xs text-muted">
      Saves as {year}
    </p>
  );
}
