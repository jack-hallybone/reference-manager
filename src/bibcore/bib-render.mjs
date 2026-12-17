// The last thing between a caller's data and disk; esc() is the boundary that makes page-, registrar- or person-supplied values safe to write, and it lives in its own module so that boundary is a file you can read end to end.

import { normalizeDoi, sanitizeCitekey } from "./identity.mjs";
import { blankUnsafeRuns } from "./text-safety.mjs";
import { safeTimestamp } from "./timestamp.mjs";

/** Where every linked file lives, relative to library.bib. */
export const FILES_DIR = "files";

/** Make lone surrogates explicit replacement characters; without this, TextEncoder substitutes them silently, so the string verified in memory isn't the one that reaches disk. */
function replaceLoneSurrogates(s) {
  let out = "";
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = s.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        out += s[i] + s[i + 1];
        i += 1;
      } else {
        out += "�";
      }
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      out += "�";
    } else {
      out += s[i];
    }
  }
  return out;
}

// The write cap, and its only declaration: every caller upstream is bounded BY it, so none accepts a value this would silently truncate — sized with headroom above a CERN/ATLAS/CMS-scale author list (well under 100,000 characters).
export const MAX_FIELD_VALUE_LEN = 500_000;

/** Escape a field VALUE for {braces}. A SECURITY BOUNDARY, not cosmetics: braces stripped so a value can't close early, backslashes so it can't smuggle a LaTeX escape, controls so it can't span into a fabricated entry. */
function esc(v, options) {
  return plainFieldText(String(v ?? "").slice(0, MAX_FIELD_VALUE_LEN), options);
}

/** esc() without the length cap, so an editor's fields are checked against the one rule that decides what reaches disk rather than a copy; `prose` keeps the joining marks a word is spelled with (see blankUnsafeRuns), which no identifier holds. */
export function plainFieldText(value, { prose = false } = {}) {
  const stripped = String(value ?? "").replace(/[{}\\]/g, "");
  return blankUnsafeRuns(replaceLoneSurrogates(stripped), { prose })
    .replace(/\s+/g, " ")
    .trim();
}

/** Every escape below is generated here, never supplied by a page or registrar; exported because a reader has to undo exactly these (see decodeTexEscapes), and a hand-reversed copy of the table is a copy that drifts. */
export const TEX_ESCAPES = new Map(
  Object.entries({
    "#": "\\#",
    $: "\\$",
    "%": "\\%",
    "&": "\\&",
    _: "\\_",
    "^": "\\textasciicircum{}",
    "~": "\\textasciitilde{}",
  }),
);

function encodeTex(value) {
  return value.replace(/[#$%&_^~]/g, (c) => TEX_ESCAPES.get(c));
}

// The same table read the other way rather than written out again; longest first, since `\textasciitilde{}` also starts with an escaped backslash.
const TEX_UNESCAPES = [...TEX_ESCAPES]
  .map(([plain, escaped]) => [escaped, plain])
  .sort((a, b) => b[0].length - a[0].length);
const TEX_UNESCAPE_RE = new RegExp(
  TEX_UNESCAPES.map(([escaped]) =>
    escaped.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
  ).join("|"),
  "g",
);
const TEX_UNESCAPE_MAP = new Map(TEX_UNESCAPES);

/** Undo exactly the escapes TEX_ESCAPES writes, and nothing else: how an identifier such as `pages` reads back as written, where decodeLatex would also turn its "--" into an en dash. */
export function decodeTexEscapes(value) {
  return String(value ?? "").replace(TEX_UNESCAPE_RE, (escaped) =>
    TEX_UNESCAPE_MAP.get(escaped),
  );
}

const MAX_TYPE_LEN = 30; // real BibTeX types (article, inproceedings, ...) are well under this

/** Entry TYPE and CITEKEY sit in the structural part of the entry (`@type{key,`), so they get whitelist-only sanitization. */
export function safeType(t) {
  const s = String(t || "")
    .toLowerCase()
    .replace(/[^a-z]/g, "")
    .slice(0, MAX_TYPE_LEN);
  return s || "misc";
}

function safeUrl(value) {
  if (!value) return null;
  try {
    const raw = String(value);
    if (raw.length > MAX_FIELD_VALUE_LEN) return null;
    const url = new URL(raw);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    // A guarded value is written without esc(), and a browser keeps { } and \ raw in a query or fragment, so they are percent-encoded or a brace could close the field; the link still names the same resource, and the length is checked again since that can lengthen it.
    const href = url.href.replace(
      /[{}\\]/g,
      (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase(),
    );
    return href.length <= MAX_FIELD_VALUE_LEN ? href : null;
  } catch {
    return null;
  }
}

// One path component inside FILES_DIR, in sanitizeCitekey's charset plus a dot, so the field can never reference a name the store would refuse to create.
const FILE_NAME = /^[A-Za-z0-9_-][A-Za-z0-9_.-]*$/;
const MAX_FILE_NAME_LEN = 200;

/** `files/<name>` for a bare name, or the reference itself if already in that form; null for anything else — the only shape this project writes. */
export function safeFileReference(value) {
  if (!value) return null;
  const ref = String(value);
  const name = ref.startsWith(`${FILES_DIR}/`)
    ? ref.slice(FILES_DIR.length + 1)
    : ref;
  if (
    name.length > MAX_FILE_NAME_LEN ||
    name.includes("..") ||
    !FILE_NAME.test(name)
  ) {
    return null;
  }
  return `${FILES_DIR}/${name}`;
}

/** The bare file name of a reference this project wrote, or null. */
export function fileNameOf(reference) {
  const ref = safeFileReference(reference);
  return ref ? ref.slice(FILES_DIR.length + 1) : null;
}

// JabRef's own convention for linking more than one file: `description:path:type`, `;`-separated. Real tools already read/write this, so a library with several attachments stays interoperable rather than inventing a private syntax.
const FILE_ENTRY_SEP = ";";
const FILE_PART_SEP = ":";

/** A file list's rows of columns, read in one pass as JabRef's own parser reads them: "\" (or TeX's "$\backslash$") escapes whatever follows, "&#..;" is one character, and an unescaped Windows drive (":c:\x.pdf:PDF", or Zotero's "c:\x.pdf") keeps its colon and its backslashes. Unescaping each level on its own, as this once did, read JabRef's "\\" as two characters, and a description ending in one as escaping the ":" after it. */
function readFileList(text) {
  const value = text.replace(/\$\\backslash\$/g, "\\");
  const rows = [];
  let row = [];
  let cell = "";
  let windowsPath = false;
  let inXmlChar = false;
  for (let i = 0; i < value.length; i++) {
    const c = value[i];
    if (c === "\\" && !windowsPath) {
      i += 1;
      if (i < value.length) cell += value[i];
    } else if (c === "&" && !inXmlChar) {
      cell += c;
      inXmlChar = value[i + 1] === "#";
    } else if (c === FILE_ENTRY_SEP && inXmlChar) {
      cell += c;
      inXmlChar = false;
    } else if (
      c === FILE_PART_SEP &&
      cell.length === 1 &&
      (row.length === 1 || value[i + 1] === "\\")
    ) {
      cell += c;
      windowsPath = true;
    } else if (c === FILE_PART_SEP || c === FILE_ENTRY_SEP) {
      row.push(cell);
      cell = "";
      windowsPath = false;
      if (c === FILE_ENTRY_SEP) {
        rows.push(row);
        row = [];
      }
    } else {
      cell += c;
    }
  }
  if (cell) row.push(cell);
  if (row.length) rows.push(row);
  return rows;
}

/** A row's columns as JabRef takes them: the path is the one it can't do without, so a row holding only a description, or only a type, names that path. A fourth column is JabRef's source address (where the file was downloaded from), kept so a rewrite writes it back; any column after it is kept as part of it, as a URL written with its ":" unescaped would read. */
function fileOfRow([description = "", path = "", type = "", ...source]) {
  const sourceUrl = source.join(FILE_PART_SEP);
  const kept = sourceUrl ? { sourceUrl } : {};
  if (!path && !type) return { description: "", path: description, type: "", ...kept };
  if (!path && !description) return { description: "", path: type, type: "", ...kept };
  return { description, path, type, ...kept };
}

function escapeFilePart(s) {
  return String(s ?? "")
    .replace(/\\/g, "\\\\")
    .replace(/:/g, "\\:")
    .replace(/;/g, "\\;");
}

function fileTypeOf(path) {
  const ext = String(path).match(/\.([A-Za-z0-9]+)$/)?.[1];
  return ext ? ext.toUpperCase() : "";
}

/** A `file` field's linked files, in list order — the first is primary. A bare path (the common one-file case, and every pre-existing entry) parses as a single-item list; an invalid path is dropped, like any other guarded field. */
export function parseFileList(raw) {
  const text = String(raw ?? "").trim();
  if (!text) return [];
  if (!text.includes(FILE_PART_SEP)) {
    const path = safeFileReference(text);
    return path ? [{ path, type: fileTypeOf(path), description: "" }] : [];
  }
  return readFileList(text)
    .map(fileOfRow)
    .map(({ path: rawPath, type, ...rest }) => ({
      ...rest,
      path: safeFileReference(rawPath),
      type: type || fileTypeOf(rawPath),
    }))
    .filter((f) => f.path);
}

/** The paths parseFileList drops from a `file` field (e.g. another tool's absolute path), which rewriting the field from its parsed list would erase. */
export function unreadableFileLinks(raw) {
  const text = String(raw ?? "").trim();
  if (!text) return [];
  const paths = text.includes(FILE_PART_SEP)
    ? readFileList(text).map((row) => fileOfRow(row).path)
    : [text];
  return paths.filter((path) => path && !safeFileReference(path));
}

/** The `file` field's stored form: a bare path for a single file (unchanged from always) unless it has a source address to keep, JabRef's list form otherwise; invalid entries are dropped, not written. */
export function formatFileList(files) {
  const valid = (files ?? [])
    .map((f) => ({ ...f, path: safeFileReference(f?.path) }))
    .filter((f) => f.path);
  if (valid.length === 0) return null;
  if (valid.length === 1 && !valid[0].sourceUrl) return valid[0].path;
  return valid
    .map((f) =>
      [
        f.description,
        f.path,
        f.type || fileTypeOf(f.path),
        ...(f.sourceUrl ? [f.sourceUrl] : []),
      ]
        .map(escapeFilePart)
        .join(FILE_PART_SEP),
    )
    .join(FILE_ENTRY_SEP);
}

function safeFileList(value) {
  return formatFileList(parseFileList(value));
}

// Every field name here is a real BibTeX/BibLaTeX field, nothing invented. `ident` marks a number/code/range field (year, pages, isbn, a date, ...), never read as LaTeX (see TEX_ESCAPED_IDENT_FIELDS and refusedCharacters for how each is written); everything else, INCLUDING an unknown custom field, defaults to `prose` (see isProseField). Deliberately absent: `crossref`/`xdata` (pull fields from another entry this tool never touched), `key` (overrides sorting), `type` (collides with the entry's own `@type`).
const IDENT_FIELDS = new Set([
  "year",
  "month",
  "day",
  "date",
  "origdate",
  "eventdate",
  "urldate",
  "volume",
  "volumes",
  "number",
  "part",
  "issue",
  "pages",
  "pagetotal",
  "chapter",
  "edition",
  "version",
  "isbn",
  "issn",
  "isrn",
  "eprint",
  "eprinttype",
  "eprintclass",
  "pubstate",
]);

// The ident fields registrars fill with free text (Crossref allows any 32 characters in a volume, issue or page range, so "3 & 4" and "WP_2020_05" are real): BibTeX and biber copy them into the .bbl as TeX source, so they are TeX-escaped like prose, and read back with decodeTexEscapes, never decodeLatex.
const TEX_ESCAPED_IDENT_FIELDS = new Set([
  "volume",
  "volumes",
  "number",
  "part",
  "issue",
  "pages",
  "pagetotal",
  "chapter",
  "edition",
  "version",
]);

// Written as given: biber hands eprint to LaTeX verbatim, as it does the guarded doi and url, so an escape would become part of the identifier.
const VERBATIM_IDENT_FIELDS = new Set(["eprint"]);

// biblatex reads these as EDTF dates, where "~" marks one approximate and "%" one uncertain and approximate ("2004~", "2004-06%"); biber parses them rather than passing them to LaTeX, so both are written as given.
const EDTF_DATE_FIELDS = new Set(["date", "origdate", "eventdate", "urldate"]);
const EDTF_QUALIFIERS = ["~", "%"];

/** The TEX_ESCAPES characters the write boundary refuses outright in a field, rather than escape: every one in the other ident fields (year, month, day, ISBN/ISSN/ISRN, pubstate, eprinttype/eprintclass), since no such identifier uses one and escaping it would write a different identifier; all but EDTF's own qualifiers in a date field; none elsewhere. */
export function refusedCharacters(name) {
  if (
    !IDENT_FIELDS.has(name) ||
    TEX_ESCAPED_IDENT_FIELDS.has(name) ||
    VERBATIM_IDENT_FIELDS.has(name)
  ) {
    return [];
  }
  const specials = [...TEX_ESCAPES.keys()];
  return EDTF_DATE_FIELDS.has(name)
    ? specials.filter((c) => !EDTF_QUALIFIERS.includes(c))
    : specials;
}

/** False for a value carrying a character its field refuses (see refusedCharacters). */
export function conformsToField(name, value) {
  return !refusedCharacters(name).some((c) => value.includes(c));
}

// Every prose field named here is a documented BibLaTeX field; this list exists so registrar.mjs and an editor know what to offer before an entry carries one, not to gate what may be written — see isWritableFieldName.
const PROSE_FIELDS = [
  "title",
  "subtitle",
  "titleaddon",
  "shorttitle",
  "author",
  "editor",
  "editora",
  "editorb",
  "editorc",
  "translator",
  "annotator",
  "commentator",
  "introduction",
  "foreword",
  "afterword",
  "bookauthor",
  "journal", // biblatex's own alias is journaltitle; classic BibTeX tools expect journal
  "journalsubtitle",
  "booktitle",
  "booksubtitle",
  "booktitleaddon",
  "maintitle",
  "mainsubtitle",
  "maintitleaddon",
  "issuetitle",
  "series",
  "eventtitle",
  "venue",
  "publisher",
  "institution",
  "school",
  "organization",
  "address", // biblatex's own alias is location
  "note",
  "addendum",
  "abstract",
  "annotation",
  "language",
  "origlanguage",
  "library",
  "howpublished",
  // Comma-separated, as JabRef and biblatex default to; keywords.mjs owns the list form and reads semicolons too.
  "keywords",
];

/** Every field this module has specific ident/prose knowledge of, in the order a fresh entry writes them; not a closed list of what MAY be written — see isWritableFieldName. */
export const KNOWN_FIELDS = [...PROSE_FIELDS, ...IDENT_FIELDS];

/** The name lists, where BibTeX reads a brace pair around a whole name as that one name however many words or "and"s it holds, as an organisation's: `{Barnes and Noble}`. */
export const NAME_FIELDS = new Set([
  "author",
  "editor",
  "editora",
  "editorb",
  "editorc",
  "translator",
  "annotator",
  "commentator",
  "introduction",
  "foreword",
  "afterword",
  "bookauthor",
]);

const NAME_SEPARATOR = /\s+and\s+/iy;

/** A name list split on "and" at brace depth 0, as BibTeX splits one: names.mjs's splitNames without its display bound, which would cut a long author list short on its way to disk (that file is copied byte for byte into BibCite, so it stays as it is). */
export function splitNameList(value) {
  const text = String(value ?? "");
  const names = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "{") depth++;
    else if (c === "}") depth = Math.max(0, depth - 1);
    else if (depth === 0 && /\s/.test(c) && !/\s/.test(text[i - 1] ?? "")) {
      NAME_SEPARATOR.lastIndex = i;
      if (NAME_SEPARATOR.test(text)) {
        names.push(text.slice(start, i));
        start = NAME_SEPARATOR.lastIndex;
        i = start - 1;
      }
    }
  }
  names.push(text.slice(start));
  return names.map((name) => name.trim()).filter(Boolean);
}

/** Whether a field's value is free text read as LaTeX, vs. an identifier or a guarded field; consulted on BOTH sides of the write boundary (encodeTex here, decodeLatex on read), so an unknown field still round-trips exactly as typed. */
export function isProseField(name) {
  if (GUARDED_FIELDS.has(name)) return false;
  return !IDENT_FIELDS.has(name);
}

/** A value written as given, as doi, url and eprint are, or null: one esc() would change, or one holding TeX's ^^ notation, which spells a backslash or a brace without writing one, is dropped rather than written or mangled into a different identifier. */
function verbatim(value) {
  return value && value === esc(value) && !value.includes("^^") ? value : null;
}

// Fields with a validator of their own, applied instead of esc(): a value they refuse is dropped, never mangled into a different identifier, and none is ever TeX-escaped.
const GUARDED_FIELDS = new Map([
  ["doi", (value) => verbatim(normalizeDoi(value))],
  ["url", (value) => verbatim(safeUrl(value))],
  ["file", safeFileList],
  ["creationdate", safeTimestamp],
  ["modificationdate", safeTimestamp],
]);

/** The guarded field names on their own, for a caller that needs to know which fields have a format of their own without importing their validators. */
export const GUARDED_FIELD_NAMES = new Set(GUARDED_FIELDS.keys());

/** Fields no tool may write, whatever a person types — see the comment above IDENT_FIELDS. */
export const FORBIDDEN_FIELDS = new Set(["crossref", "xdata", "key", "type"]);

// BibTeX's own rule for a field name, lowercase because every reader here case-folds and a mixed-case name would be the same field twice.
const FIELD_NAME = /^[a-z][a-z0-9_-]{0,63}$/;

/** True for a field name this project may write: any syntactically valid BibTeX field name, not just one KNOWN_FIELDS/GUARDED_FIELDS names — a person's own field is never refused just for being uncatered-for. */
export function isWritableFieldName(name) {
  return (
    typeof name === "string" && FIELD_NAME.test(name) && !FORBIDDEN_FIELDS.has(name)
  );
}

/** The braced text a field value is written as, or null when empty or the field's own guard (or conformsToField) refuses it. */
export function renderFieldValue(name, value) {
  if (!isWritableFieldName(name)) return null;
  if (value == null || value === "") return null;
  const guard = GUARDED_FIELDS.get(name);
  if (guard) {
    const safe = guard(value);
    return safe ? `{${safe}}` : null;
  }
  if (NAME_FIELDS.has(name) && String(value).includes("{")) {
    return renderNames(value);
  }
  const text = VERBATIM_IDENT_FIELDS.has(name)
    ? verbatim(String(value))
    : esc(value, { prose: isProseField(name) });
  if (!text || !conformsToField(name, text)) return null;
  const escaped = isProseField(name) || TEX_ESCAPED_IDENT_FIELDS.has(name);
  return `{${escaped ? encodeTex(text) : text}}`;
}

/** A name list with each brace pair around a whole name kept, so an organisation stays one name, and every other brace and backslash stripped as esc() strips them; a pair it keeps holds neither, so it can't end the field early. */
function renderNames(value) {
  const names = splitNameList(String(value).slice(0, MAX_FIELD_VALUE_LEN))
    .map((name) => {
      const whole = /^\{([^{}\\]*)\}$/.exec(name);
      const text = encodeTex(esc(whole ? whole[1] : name, { prose: true }));
      return text && whole ? `{${text}}` : text;
    })
    .filter(Boolean);
  return names.length ? `{${names.join(" and ")}}` : null;
}

/** Renders a metadata object ({ type, citekey, ...fields }) to a BibTeX entry string; every field the record carries is written, not just ones this module specifically knows (see isWritableFieldName), with KNOWN_FIELDS and the guarded fields ordered first. */
export function renderEntry(meta) {
  const fields = [];
  const written = new Set(["citekey", "type"]);
  const push = (name) => {
    if (written.has(name)) return;
    written.add(name);
    const rendered = renderFieldValue(name, meta[name]);
    if (rendered) fields.push(`  ${name} = ${rendered}`);
  };
  for (const name of KNOWN_FIELDS) push(name);
  for (const name of GUARDED_FIELDS.keys()) push(name);
  for (const name of Object.keys(meta)) push(name);
  return `@${safeType(meta.type)}{${sanitizeCitekey(meta.citekey)},\n${fields.join(",\n")}\n}\n`;
}
