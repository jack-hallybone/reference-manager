// The library as a Word sources file: the XML Word's References › Manage Sources reads (Office Open XML's bibliography schema), so the references can be cited with Word's own Insert Citation and Bibliography, with nothing installed. Rewritten beside library.bib whenever it changes (see Library), so the file is never more than one save behind.

import {
  decodeLatex,
  entryField,
  familyName,
  splitNames,
  type BibEntry,
} from "./bibcore";

/** Where the file is written: in the library's folder, beside library.bib. */
export const WORD_SOURCES_FILE = "Sources.xml";

const NS = "http://schemas.openxmlformats.org/officeDocument/2006/bibliography";

/** Word's own source types for each BibTeX or biblatex type; anything else is Misc, which Word still cites. */
const SOURCE_TYPES: Record<string, string> = {
  article: "JournalArticle",
  book: "Book",
  booklet: "Book",
  inbook: "BookSection",
  incollection: "BookSection",
  inproceedings: "ConferenceProceedings",
  conference: "ConferenceProceedings",
  proceedings: "ConferenceProceedings",
  techreport: "Report",
  report: "Report",
  phdthesis: "Report",
  mastersthesis: "Report",
  thesis: "Report",
  manual: "Report",
  online: "DocumentFromInternetSite",
  software: "ElectronicSource",
  dataset: "ElectronicSource",
  video: "Film",
  audio: "Sound",
  artwork: "Art",
  patent: "Patent",
  jurisdiction: "Case",
};

const THESIS_TYPES: Record<string, string> = {
  phdthesis: "PhD thesis",
  mastersthesis: "Master's thesis",
};

// Each entry's source from the latest call, by the entry's own text, which is all a source is made from: the file is rewritten after every save, and one save changes an entry or two of what may be thousands.
let lastSources = new Map<string, string>();

/** The library's entries as a Word sources file, in library order. Commented-out entries are left out. */
export function toWordSources(entries: readonly BibEntry[]): string {
  const next = new Map<string, string>();
  const sources = entries
    .filter((entry) => !entry.commented)
    .map((entry) => {
      const source = lastSources.get(entry.raw) ?? toSource(entry);
      next.set(entry.raw, source);
      return source;
    })
    .join("\n");
  lastSources = next;
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<b:Sources SelectedStyle="" xmlns:b="${NS}" xmlns="${NS}">
${sources}
</b:Sources>
`;
}

function toSource(entry: BibEntry): string {
  const type = entry.type.toLowerCase();
  const text = (name: string) => plain(entryField(entry, name));
  let sourceType = SOURCE_TYPES[type] ?? "Misc";
  // A web page with no type of its own reads better as one.
  if (sourceType === "Misc" && text("url") && !text("journal"))
    sourceType = "DocumentFromInternetSite";

  const parts: string[] = [
    el("Tag", entry.citekey),
    el("SourceType", sourceType),
    el("Guid", guidFor(entry.citekey)),
  ];
  const people = [
    roleXml("Author", entryField(entry, "author")),
    roleXml("Editor", entryField(entry, "editor")),
  ].join("");
  if (people) parts.push(`<b:Author>${people}</b:Author>`);

  const container = text("journal") ?? text("journaltitle");
  const booktitle = text("booktitle");
  const school = text("school") ?? text("institution");
  const date = dateParts(text("date"));
  const fields: [string, string | null][] = [
    ["Title", text("title")],
    ["JournalName", sourceType === "JournalArticle" ? container : null],
    [
      "PeriodicalTitle",
      sourceType === "JournalArticle" ? null : (container ?? null),
    ],
    ["BookTitle", sourceType === "BookSection" ? booktitle : null],
    [
      "ConferenceName",
      sourceType === "ConferenceProceedings" ? booktitle : null,
    ],
    ["Year", text("year") ?? date.year],
    ["Month", text("month") ?? date.month],
    ["Day", date.day],
    ["Volume", text("volume")],
    ["Issue", text("number") ?? text("issue")],
    ["Pages", text("pages")?.replace(/-{1,3}/g, "–") ?? null],
    ["Edition", text("edition")],
    ["Publisher", text("publisher")],
    ["City", text("address") ?? text("location")],
    ["Institution", school],
    ["ThesisType", THESIS_TYPES[type] ?? null],
    ["StandardNumber", text("isbn") ?? text("issn")],
    ["URL", text("url")],
    ["DOI", text("doi")],
    ["Comments", text("note")],
  ];
  for (const [name, value] of fields) if (value) parts.push(el(name, value));
  return `<b:Source>${parts.join("")}</b:Source>`;
}

/** A field's value as plain text: TeX escapes resolved, leftover braces dropped, whitespace collapsed; null when empty. */
function plain(raw: string | null | undefined): string | null {
  if (raw == null) return null;
  const value = decodeLatex(raw)
    .replace(/[{}]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return value || null;
}

function roleXml(role: string, raw: string | null): string {
  const names = splitNames(raw).filter((name) => name !== "others");
  if (names.length === 0) return "";
  // Word holds either one organisation or a list of people for a role.
  if (names.length === 1 && isCorporate(names[0])) {
    return `<b:${role}><b:Corporate>${xml(plain(names[0]) ?? "")}</b:Corporate></b:${role}>`;
  }
  const people = names.map(personXml).join("");
  return `<b:${role}><b:NameList>${people}</b:NameList></b:${role}>`;
}

/** A name in braces, such as {World Health Organization}, is one organisation, as BibTeX reads it. */
function isCorporate(name: string): boolean {
  return /^\{[^{}]*\}$/.test(name.trim());
}

/** One person, split as BibTeX splits a name: "von Last, First Middle" or "First Middle von Last". */
function personXml(name: string): string {
  const trimmed = name.trim();
  let last: string;
  let given: string;
  const comma = topLevelComma(trimmed);
  if (comma !== -1) {
    last = trimmed.slice(0, comma);
    const rest = trimmed.slice(comma + 1).split(",");
    // "Last, Jr, First": the given names come last.
    given = rest[rest.length - 1] ?? "";
  } else {
    last = familyName(trimmed);
    given = trimmed.slice(0, Math.max(0, trimmed.length - last.length));
  }
  const [first = "", ...middle] = (plain(given) ?? "").split(" ");
  return `<b:Person>${el("Last", plain(last) ?? trimmed)}${first ? el("First", first) : ""}${middle.length ? el("Middle", middle.join(" ")) : ""}</b:Person>`;
}

function topLevelComma(name: string): number {
  let depth = 0;
  for (let i = 0; i < name.length; i++) {
    if (name[i] === "{") depth++;
    else if (name[i] === "}") depth = Math.max(0, depth - 1);
    else if (name[i] === "," && depth === 0) return i;
  }
  return -1;
}

/** A biblatex date's year, month and day ("2021-03-04", "2021-03", "2021"). */
function dateParts(date: string | null): {
  year: string | null;
  month: string | null;
  day: string | null;
} {
  const match = date && /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?/.exec(date);
  return {
    year: match ? match[1] : null,
    month: match && match[2] ? String(Number(match[2])) : null,
    day: match && match[3] ? String(Number(match[3])) : null,
  };
}

function el(name: string, value: string): string {
  return `<b:${name}>${xml(value)}</b:${name}>`;
}

/** Whether XML 1.0 can hold this character: not the C0 controls but tab, line feed and carriage return, nor U+FFFE and U+FFFF. */
function xmlAllowed(char: string): boolean {
  const code = char.codePointAt(0) ?? 0;
  if (code < 0x20) return code === 0x09 || code === 0x0a || code === 0x0d;
  return code !== 0xfffe && code !== 0xffff;
}

function xml(value: string): string {
  return (
    value
      // Characters XML 1.0 can't hold at all, rather than a file Word refuses to open.
      .split("")
      .filter(xmlAllowed)
      .join("")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
  );
}

/** A GUID made from the citation key, so a source keeps the same one every time the file is rewritten and Word sees it as the same source. */
function guidFor(citekey: string): string {
  // Four FNV-1a passes with different seeds give 128 bits; this only has to be stable, not secret.
  const words = [0x811c9dc5, 0x01000193, 0x9e3779b9, 0x85ebca6b].map((seed) => {
    let hash = seed >>> 0;
    for (const char of citekey) {
      hash ^= char.codePointAt(0) ?? 0;
      hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return hash.toString(16).padStart(8, "0");
  });
  const hex = words.join("").toUpperCase();
  return `{${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}}`;
}
