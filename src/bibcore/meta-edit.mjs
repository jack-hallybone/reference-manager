// The boundary for values a PERSON typed, pasted or chose — the same untrusted text as a page's, since a citation is routinely copied out of a PDF or another library. REFUSED is shape/bounds (a citation quietly changed on its way to disk is worse than one that wouldn't save); ESCAPED is TeX-special characters, so "a 5% gain" saves as itself, except in an identifier with a format of its own (a date, an ISBN), where they are refused (see refusedCharacters); `{`, `}` and `\` are in neither group and refused outright, as is TeX's `^^` in a value written as given (eprint), since the write boundary would otherwise silently strip or drop them; `@` is written as typed, since inside a field's braces BibTeX reads it as text.

import {
  GUARDED_FIELD_NAMES,
  KNOWN_FIELDS,
  conformsToField,
  isProseField,
  isWritableFieldName,
  plainFieldText,
  refusedCharacters,
  renderFieldValue,
  MAX_FIELD_VALUE_LEN,
} from "./bib-render.mjs";
import { doiIsRequestable, normalizeDoi } from "./identity.mjs";
import { makeCitekey } from "./citekey.mjs";
import { UNSAFE_PROSE_CHAR, UNSAFE_TEXT_CLASS } from "./text-safety.mjs";
import { splitNames } from "./names.mjs";
import { nameListFromInput, yearFromInput } from "./field-input.mjs";

/** Every field an editor shows, corrects or suggests, in the order the entry is written (`type` and `doi` added at their file positions since neither is in KNOWN_FIELDS); not a closed list of what may be added — see checkFieldName. */
export const EDITABLE_FIELD_NAMES = Object.freeze([
  "type",
  ...KNOWN_FIELDS,
  "doi",
]);

/** The entry types offered for review, in menu order: BibTeX's own, then the biblatex types the Word add-in cites as a kind of their own (a type it doesn't know cites as a plain document). A type outside this list (safeType accepts any lowercase-letter string) is still shown, heading the menu, not silently coerced. */
export const TYPE_OPTIONS = Object.freeze([
  ["article", "Article"],
  ["book", "Book"],
  ["inbook", "Book chapter"],
  ["incollection", "Chapter in a collection"],
  ["inproceedings", "Conference paper"],
  ["proceedings", "Conference proceedings"],
  ["mastersthesis", "Master's thesis"],
  ["phdthesis", "PhD thesis"],
  ["thesis", "Thesis"],
  ["techreport", "Technical report"],
  ["report", "Report"],
  ["unpublished", "Unpublished"],
  ["manual", "Manual"],
  ["booklet", "Booklet"],
  ["inreference", "Encyclopedia entry"],
  ["online", "Online resource"],
  ["software", "Software"],
  ["dataset", "Dataset"],
  ["video", "Video"],
  ["audio", "Audio recording"],
  ["artwork", "Artwork"],
  ["patent", "Patent"],
  ["legislation", "Legislation"],
  ["jurisdiction", "Court case"],
  ["letter", "Letter"],
  ["misc", "Document"],
]);

// Fields with a write-boundary guard of their own that this generic editor can't validate (except doi and url, which have their own `kind` below) and that the app manages elsewhere (import attaches `file`; dates are auto-stamped) — a row here could pass this editor's checks yet still be dropped by the real guard.
const MANAGED_ONLY = new Set(
  [...GUARDED_FIELD_NAMES].filter((name) => name !== "doi" && name !== "url"),
);

// `text` shares bib-render's write cap exactly, so an author list long enough to save is never refused first by a second, separately-tracked number here.
// A year box takes a pasted date ("4 March 2021"), which is longer than the four digits it stores (see yearFromInput).
const MAX_LENGTH = { year: 64, doi: 400, url: MAX_FIELD_VALUE_LEN, text: MAX_FIELD_VALUE_LEN };

/** Name lists: shown one person per semicolon, and read back from the forms people paste them in (see field-input.mjs). */
const NAME_FIELDS = new Set(["author", "editor"]);

/** How a field is read and checked: `year`, `doi` and `url` have shapes of their own, everything else is text, prose or not. */
const kindOf = (name) =>
  name === "year" || name === "doi" || name === "url" ? name : "text";

// Not global: `.test()` on a /g regex advances lastIndex between calls. Prose may hold the joining marks a word is spelled with, as the write boundary keeps them there (see plainFieldText).
const INVISIBLE = new RegExp(`[${UNSAFE_TEXT_CLASS}]`, "u");
const INVISIBLE_IN_PROSE = new RegExp(UNSAFE_PROSE_CHAR, "u");
const STRUCTURAL = /[{}\\]/;

// Matches the window a page scraper will read, so a scraped year can never pre-fill a field its own editor would refuse.
const MIN_YEAR = 1500;
const MAX_YEAR = 2099;

/** Which of journal/booktitle this record uses; bound to the key the metadata carries, not the entry type, so an edit lands where the value it replaced was. */
export function containerField(meta) {
  return meta && meta.booktitle != null && meta.journal == null
    ? "booktitle"
    : "journal";
}

/** The rows a record always shows, filled or not, so a missing one is a box to type in rather than something the reader has to notice is absent. */
const alwaysShown = (meta) => [
  "type",
  "title",
  "author",
  "year",
  containerField(meta),
  "doi",
];

/** One row's description; `name` is the BibTeX field name that will be written, which the reference manager shows through its fieldLabel ("title" as Title, "doi" as DOI). */
const describe = (name) => ({
  name,
  max: MAX_LENGTH[kindOf(name)],
  long: isProseField(name),
  options: name === "type" ? TYPE_OPTIONS : null,
});

/** The rows an editor renders for one record: known fields first, then any custom field the record carries, so a person's own field shows up there without being offered on every other record too. */
export function editableFields(meta, extra = []) {
  const shown = new Set([...alwaysShown(meta), ...extra]);
  if (meta) {
    for (const [name, value] of Object.entries(meta)) {
      if (name === "citekey" || MANAGED_ONLY.has(name)) continue;
      if (value == null || value === "") continue;
      if (name === "type" || isWritableFieldName(name)) shown.add(name);
    }
  }
  const known = EDITABLE_FIELD_NAMES.filter((name) => shown.has(name));
  const custom = [...shown]
    .filter((name) => !EDITABLE_FIELD_NAMES.includes(name))
    .sort();
  return [...known, ...custom].map(describe);
}

/** Known fields "add a field" suggests, derived from the same list so the two can't disagree; not exhaustive — see checkFieldName, which accepts any field this project may write. */
export function addableFields(shownNames) {
  const shown = new Set(shownNames);
  return EDITABLE_FIELD_NAMES.filter(
    (name) => name !== "type" && !MANAGED_ONLY.has(name) && !shown.has(name),
  );
}

/** Why a person-typed field name cannot be added as a new row, in one plain sentence, or null — distinct from checkField, which validates a value. */
export function checkFieldName(name, shownNames) {
  const value = String(name ?? "")
    .trim()
    .toLowerCase();
  if (!value) return "Enter a field name.";
  if (value === "type") return "type cannot be added as a field.";
  if (shownNames.includes(value)) return `${value} is already shown.`;
  if (MANAGED_ONLY.has(value)) {
    return `${value} is managed automatically and cannot be added here.`;
  }
  if (!isWritableFieldName(value)) {
    return `${value} is not a field this editor can write — use lowercase letters, digits, - and _ only.`;
  }
  return null;
}

/** The value as the write boundary would leave it in field `name`, so the field never displays something the .bib would not get. */
export function editableValue(value, name) {
  if (value == null) return "";
  if (NAME_FIELDS.has(name)) {
    return splitNames(value)
      .map((person) => plainFieldText(person))
      .filter(Boolean)
      .join("; ");
  }
  return plainFieldText(value, { prose: name != null && isProseField(name) });
}

/** Why this value cannot be saved, in one plain sentence, or null; bounds are checked first, so no rule ever scans an unbounded string. */
export function checkField(name, raw) {
  if (name !== "type" && (MANAGED_ONLY.has(name) || !isWritableFieldName(name))) {
    return `${String(name).slice(0, 40)} is not a field this editor can write.`;
  }
  const kind = kindOf(name);
  const value = typeof raw === "string" ? raw : String(raw ?? "");
  if (value.length > MAX_LENGTH[kind]) {
    return `The ${name} field is longer than ${MAX_LENGTH[kind]} characters.`;
  }
  if ((isProseField(name) ? INVISIBLE_IN_PROSE : INVISIBLE).test(value)) {
    return `The ${name} field contains invisible or control characters.`;
  }
  if (kind === "year") {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const year = yearFromInput(trimmed);
    if (!year) {
      return /^\d+$/.test(trimmed)
        ? `Year must be between ${MIN_YEAR} and ${MAX_YEAR}.`
        : "Enter a year, or a date with one in it, such as 4 March 2021.";
    }
    return null;
  }
  if (kind === "doi") {
    const doi = normalizeDoi(value);
    if (!doi) return null;
    if (!doiIsRequestable(doi)) {
      return "DOI must look like 10.1234/suffix, with no spaces.";
    }
    return null;
  }
  if (kind === "url") {
    const trimmed = value.trim();
    if (!trimmed) return null;
    // The write boundary's own check (safeUrl), so a link this accepts is one the file gets.
    if (renderFieldValue("url", trimmed) === null) {
      return "Enter a web address that starts with https:// or http://.";
    }
    return null;
  }
  if (STRUCTURAL.test(value)) {
    return `The ${name} field may not contain { } or \\ — BibTeX reads those as structure, so they cannot be written.`;
  }
  if (value.includes("^^") && renderFieldValue(name, value) === null) {
    return `The ${name} field may not contain ^^, which TeX reads as a character code.`;
  }
  if (!conformsToField(name, value)) {
    const refused = refusedCharacters(name);
    return `The ${name} field may not contain ${refused.slice(0, -1).join(" ")} or ${refused.at(-1)}, which LaTeX reads as markup.`;
  }
  return null;
}

/** The stored form: null for empty, so the field is left out of the entry rather than written blank. */
function storedValue(name, raw) {
  if (name === "doi") return normalizeDoi(raw);
  if (name === "year") return yearFromInput(raw);
  if (name === "url") return String(raw ?? "").trim() || null;
  if (NAME_FIELDS.has(name)) return nameListFromInput(editableValue(raw)) || null;
  return editableValue(raw, name) || null;
}

/** Folds an editor's field values into the record they were rendered from; `edited` names what the person actually changed, so a DOI lookup can't silently undo a correction. `deriveCitekey` is for a not-yet-saved record, whose key must track its own fields — an existing entry keeps its key, since citations point at it. */
export function applyEdits(base, values, { deriveCitekey = true } = {}) {
  const errors = [];
  const meta = { ...base };
  const edited = [];
  for (const name of Object.keys(values ?? {})) {
    const problem = checkField(name, values[name]);
    if (problem) {
      errors.push(problem);
      continue;
    }
    const next = storedValue(name, values[name]);
    if (next === (base[name] ?? null)) continue;
    meta[name] = next;
    edited.push(name);
  }
  if (errors.length) return { meta: null, edited: [], errors };

  if (deriveCitekey) meta.citekey = makeCitekey(meta);
  return { meta, edited, errors };
}
