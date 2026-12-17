// The reader: no filesystem or browser APIs, so it unit-tests in Node and runs unchanged in every consumer. Deliberately a DEFENSIVE parser, not a full one — anything it cannot understand is a validation failure, which is what you want when the alternative is writing to a file you misread.

import {
  balancedSpan,
  duplicateFieldName,
  readSegment,
  splitTopLevelSegments,
} from "./bibtex-syntax.mjs";
import {
  citekeyForMessage,
  citekeyUnreadable,
  normalizeDoi,
} from "./identity.mjs";
import { decodeTexEscapes } from "./bib-render.mjs";
import { safeDisplay } from "./text-safety.mjs";

// Whitespace before the brace is BibTeX's own grammar; matching it beats the phantom entries it admits, since an unmatched entry is missing from the dedupe index.
const ENTRY_HEAD = /^@([A-Za-z]+)\s*\{/;
// '(' is legal too, but nothing emits it and matchBraces cannot balance it, so the file is refused rather than an entry silently skipped.
const PAREN_ENTRY_HEAD = /^@([A-Za-z]+)\s*\(/;
// An entry token alone on a line is almost certainly a truncated write; kept narrow so prose mentioning "@article" mid-comment stays ordinary text.
const TRUNCATED_ENTRY_HEAD =
  /^@(article|book|booklet|conference|inbook|incollection|inproceedings|manual|mastersthesis|misc|phdthesis|proceedings|techreport|unpublished|string|preamble|comment)\s*(?=[\r\n]|$)/i;

// Whole-FILE caps, on top of MAX_FIELD_VALUE_LEN's per-field one: a library of individually-legal entries can still be an enormous import (size/count/shape caps modelled on word-bibtex-citation-addin's MAX_SNAPSHOT_BYTES/_ENTRIES/_KEYS, adapted from JSON to BibTeX text).

// Headroom above a stress-tested 5,000-entry library with abstracts and 100 CERN-scale author lists (measured under 16,000,000 characters), refused before any entry is parsed.
export const MAX_BIB_TEXT_LEN = 50_000_000;

// reference-manager's realistic ceiling is a few thousand entries; borrows word-bibtex-citation-addin's MAX_SNAPSHOT_ENTRIES, the same generous multiple chosen there for the same kind of count.
export const MAX_BIB_ENTRIES = 20_000;

// Total across the whole file, not per entry (bib-render's KNOWN_FIELDS + GUARDED_FIELDS name 71 between them), catching what the byte cap alone wouldn't: many tiny fields rather than a few normal ones.
export const MAX_BIB_FIELDS = 2_000_000;

/**
 * @typedef {object} BibField
 * @property {string} name   lowercased
 * @property {string} value  between the delimiters, braces and backslashes intact
 * @property {"braced"|"quoted"|"bare"} kind
 *
 * @typedef {object} BibEntry
 * @property {string} type       lowercased
 * @property {string} citekey    as written
 * @property {BibField[]} fields in file order
 * @property {string} raw        the entry's exact source text
 * @property {number} start      offset of its '@'
 * @property {number} end        offset just past its closing brace
 * @property {boolean} commented on a line beginning with '%' — still counts for duplicates and is reported to a person, even though BibCite ignores it
 * @property {string|null} doi, title, author, year  identity shortcuts
 */

// The last few texts parsed, and what each parsed to: one save parses the same text several times over (the edit's own check, the store's read-back, the reload after), which on a library of thousands of entries cost seconds. Only texts that parsed are kept, so a broken file is refused every time it is read.
const PARSE_CACHE_SIZE = 2;
const parseCache = [];

/** Parse a .bib into entries with their identity keys; throws if the file is structurally broken, so callers can treat a throw as "do not trust this file". The result is frozen, entries and fields included, since a text parsed again recently is answered with the same objects. */
export function parseBib(text) {
  const hit = parseCache.find((cached) => cached.text === text);
  if (hit) return hit.result;
  const result = deepFreeze(parseBibText(text));
  parseCache.unshift({ text, result });
  parseCache.length = Math.min(parseCache.length, PARSE_CACHE_SIZE);
  return result;
}

function deepFreeze(result) {
  for (const entry of result.entries) {
    for (const field of entry.fields) Object.freeze(field);
    Object.freeze(entry.fields);
    Object.freeze(entry);
  }
  Object.freeze(result.entries);
  return Object.freeze(result);
}

function parseBibText(text) {
  // Checked before any entry is parsed, not incrementally: unlike the two caps below, an oversized file is cheap to reject in one shot up front.
  if (text.length > MAX_BIB_TEXT_LEN) {
    throw new BibParseError(
      `library.bib is too large to parse (${text.length} characters; limit is ${MAX_BIB_TEXT_LEN})`,
    );
  }
  const entries = [];
  let i = 0;
  const n = text.length;
  let entryHeadCount = 0;
  let fieldTotal = 0;
  // Where the line holding `at` starts, found by looking back from `at` only as far as the last position already looked at: each character is looked at once, so a file with no "\n" (one long line, or classic Mac's lone "\r", which ends a line here too) stays linear, and the line breaks inside entries, which outnumber those between them, are never visited.
  let lineStart = 0;
  let looked = 0;
  const lineStartOf = (at) => {
    for (let k = at - 1; k >= looked; k--) {
      const c = text.charCodeAt(k);
      if (c === 10 /* \n */ || c === 13 /* \r */) {
        lineStart = k + 1;
        break;
      }
    }
    looked = Math.max(looked, at);
    return lineStart;
  };
  // Whether the line starting at `start` is a % comment, worked out once per line: a long run of blanks before several entries on one line was re-read for each.
  let commentChecked = -1;
  let commented = false;
  const lineIsComment = (start) => {
    if (start !== commentChecked) {
      commentChecked = start;
      commented = /^\s*%/.test(text.slice(start));
    }
    return commented;
  };

  while (i < n) {
    const at = text.indexOf("@", i);
    if (at === -1) break;

    // An '@' outside an entry is text: an email address in a comment is not a malformed entry, and treating it as one made a valid library unparseable.
    const rest = text.slice(at);
    const head = ENTRY_HEAD.exec(rest);
    if (!head) {
      if (PAREN_ENTRY_HEAD.test(rest)) {
        throw new BibParseError(
          `Entry at offset ${at} uses '(' as its delimiter, which is not supported`,
        );
      }
      if (
        TRUNCATED_ENTRY_HEAD.test(rest) &&
        text.slice(lineStartOf(at), at).trim() === ""
      ) {
        throw new BibParseError(`Truncated BibTeX entry at offset ${at}`);
      }
      i = at + 1;
      continue;
    }
    const type = head[1].toLowerCase();
    // Counts every @type{...} block, including @comment/@string/@preamble (each still costs the brace-matching below), so this fires before that cost is paid on the entry crossing the cap.
    if (++entryHeadCount > MAX_BIB_ENTRIES) {
      throw new BibParseError(
        `library.bib has more than ${MAX_BIB_ENTRIES} entries`,
      );
    }
    const braceOpen = at + head[0].length - 1;
    const { end, body } = matchBraces(text, braceOpen);
    const raw = text.slice(at, end + 1);

    // @comment / @string / @preamble are balanced but carry no identity.
    if (type !== "comment" && type !== "preamble" && type !== "string") {
      const segments = splitTopLevelSegments(body);
      const citekey = (segments[0] ?? "").trim();
      if (!citekey) {
        throw new BibParseError(
          `Entry of type @${type} at offset ${at} has an empty citekey`,
        );
      }
      if (citekeyUnreadable(citekey)) {
        throw new BibParseError(
          `Entry @${type}{${citekeyForMessage(citekey)}} has an unreadable citekey`,
        );
      }
      const fieldSegments = segments.slice(1);
      // Checked before duplicateFieldName and the per-field loop below, both of which cost more per field than this length check does.
      fieldTotal += fieldSegments.length;
      if (fieldTotal > MAX_BIB_FIELDS) {
        throw new BibParseError(
          `library.bib has more than ${MAX_BIB_FIELDS} fields across its entries`,
        );
      }
      if (duplicateFieldName(fieldSegments)) {
        throw new BibParseError(
          `Entry @${type}{${citekeyForMessage(citekey)}} has a duplicate field`,
        );
      }
      const fields = [];
      for (const segment of fieldSegments) {
        const field = readSegment(segment);
        if (field) fields.push({ ...field, name: field.name.toLowerCase() });
      }
      entries.push({
        type,
        citekey,
        fields,
        raw,
        start: at,
        end: end + 1,
        commented: lineIsComment(lineStartOf(at)),
        doi: extractField(fields, "doi", true),
        title: extractField(fields, "title"),
        author: extractField(fields, "author"),
        year: extractField(fields, "year"),
      });
    }
    i = end + 1;
  }

  const seenCitekeys = new Set();
  // Each DOI's first holder, so a refusal can name both entries to fix.
  const doiHolders = new Map();
  for (const entry of entries) {
    const key = entry.citekey.toLowerCase();
    if (seenCitekeys.has(key)) {
      throw new BibParseError(
        `Duplicate citekey ${citekeyForMessage(entry.citekey)} in library.bib`,
      );
    }
    seenCitekeys.add(key);
    const doi = normalizeDoi(entry.doi);
    if (doi && doiHolders.has(doi)) {
      throw new BibParseError(
        `Duplicate DOI in library.bib: ${citekeyForMessage(doiHolders.get(doi))} and ${citekeyForMessage(entry.citekey)} have the same one`,
      );
    }
    if (doi) doiHolders.set(doi, entry.citekey);
  }

  return { entries };
}

/** The value of a named field on a parsed entry, or null. */
export function entryField(entry, name) {
  const wanted = name.toLowerCase();
  const field = entry.fields.find((f) => f.name === wanted);
  return field ? field.value : null;
}

/** The entry whose citekey matches, as written first and case-folded second, since two keys differing only in case are one entry to this parser. */
export function findEntry(entries, citekey) {
  return (
    entries.find((e) => e.citekey === citekey) ??
    entries.find((e) => e.citekey.toLowerCase() === citekey.toLowerCase()) ??
    null
  );
}

/** Balanced-brace span, as a throw: an imbalance means "do not trust this file". */
function matchBraces(text, openIdx) {
  const span = balancedSpan(text, openIdx);
  if (!span)
    throw new BibParseError(`Unbalanced braces starting at offset ${openIdx}`);
  return span;
}

/** A field's value, normalized for identity comparison: read from the entry's fields as readSegment read them, the first of that name, and null when it is bare (see readFieldValue), so the segments aren't read a second time for each identity field. */
function extractField(fields, name, lowercase = false) {
  const field = fields.find((f) => f.name === name);
  const value = field && field.kind !== "bare" ? field.value : null;
  if (!value) return null;
  const cleaned = value.trim();
  return (lowercase ? cleaned.toLowerCase() : cleaned) || null;
}

export class BibParseError extends Error {
  constructor(msg) {
    super(msg);
    this.name = "BibParseError";
  }
}

/** A lookup index for deduping, keyed on the FINGERPRINT ALONE (surname/year/title word, same as makeCitekey), with two witnesses per fingerprint since isDuplicate needs both: the first entry carrying it, and the first with no DOI. */
export function indexEntries(entries) {
  const index = {
    citekeys: new Set(),
    dois: new Set(),
    fingerprints: new Map(),
  };
  for (const e of entries) indexEntry(index, e);
  return index;
}

/** Adds one parsed entry to an index from indexEntries, as a write appending several does after each, so the next is checked against it too. */
export function indexEntry(index, e) {
  // What is ON DISK, case-folded and nothing else — not put through the write sanitiser, which would record a key the library doesn't contain. Answers "is this KEY taken", never "is this PAPER held".
  index.citekeys.add(e.citekey.toLowerCase());
  const doi = normalizeDoi(e.doi);
  if (doi) index.dois.add(doi);
  const fingerprint = paperFingerprint(e);
  if (fingerprint) {
    // The key as WRITTEN, so a refusal names the entry actually in the library rather than the key the caller proposed.
    const record = index.fingerprints.get(fingerprint) ?? {
      citekey: e.citekey,
      doiless: null,
    };
    if (!doi && record.doiless === null) record.doiless = e.citekey;
    index.fingerprints.set(fingerprint, record);
  }
}

function identityText(value) {
  if (value == null) return "";
  // Undo renderEntry's own escapes BEFORE dropping the remaining slashes and braces, or `\textasciitilde{}` becomes the word "textasciitilde".
  const unescaped = decodeTexEscapes(value)
    .normalize("NFKC")
    .replace(/[\\{}]/g, "");
  return safeDisplay(unescaped).toLowerCase();
}

/** DOI-less identity, the only thing a duplicate decision may rest on when neither side carries a DOI; title and author are both required, so a record missing either is never anyone's duplicate. */
function paperFingerprint(record) {
  const title = identityText(record.title);
  const author = identityText(record.author);
  if (!title || !author) return null;
  return JSON.stringify([title, author, identityText(record.year)]);
}

/** Is `candidate` already in the index? DOI is authoritative both ways: agreeing DOIs are the same paper whatever the citekeys say, differing DOIs are different papers whatever else matches, and a DOI only distinguishes when BOTH sides carry one. */
export function isDuplicate(candidate, index) {
  const doi = normalizeDoi(candidate.doi);
  if (doi && index.dois.has(doi)) {
    return { duplicate: true, reason: `DOI ${doi} already present` };
  }
  const fingerprint = paperFingerprint(candidate);
  if (!fingerprint) return { duplicate: false, reason: null };
  // Not optional-chained: an index without this map was not built by indexEntries, and answering "not a duplicate" would be a silent fail-open.
  const held = index.fingerprints.get(fingerprint);
  // With a DOI in hand only a stored record WITHOUT one can be this paper.
  const existing = doi ? held?.doiless : held?.citekey;
  if (existing) {
    // Name what actually matched: the stored record is the DOI-less side only when the candidate carries a DOI.
    return {
      duplicate: true,
      reason: `matching title, author and year already present as ${citekeyForMessage(existing)}`,
    };
  }
  return { duplicate: false, reason: null };
}
