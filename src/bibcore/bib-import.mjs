// Reads a .bib another tool wrote (a Zotero, Mendeley or JabRef export, or BibTeX pasted from anywhere) into records computeAppendAll can add. Entry by entry, where parseBib refuses a whole file over one fault: right for the library itself, wrong for a file being copied from, so here an entry that can't be read is reported and the rest are read on. Values come out as plain text, decoded as the registrar's are, for renderEntry to write through the same boundary as any other import.

import {
  balancedSpan,
  duplicateFieldName,
  splitTopLevelSegments,
} from "./bibtex-syntax.mjs";
import {
  BibParseError,
  MAX_BIB_ENTRIES,
  MAX_BIB_TEXT_LEN,
} from "./bib-parse.mjs";
import {
  MAX_FIELD_VALUE_LEN,
  NAME_FIELDS,
  decodeTexEscapes,
  isProseField,
  isWritableFieldName,
  splitNameList,
} from "./bib-render.mjs";
import { citekeyForMessage, citekeyUnreadable } from "./identity.mjs";
import { decodeLatex } from "./latex.mjs";
import { readTimestamps } from "./timestamp.mjs";

// An entry's head wherever it stands, as parseBib finds one; "(" is BibTeX's other delimiter, which nothing here reads.
const HEAD = /@([A-Za-z]+)\s*([{(])/g;
// A head opening a line, which no entry runs past: one whose braces never close would otherwise take every entry after it along.
const LINE_HEAD = /[\r\n][ \t]*@[A-Za-z]+\s*[{(]/g;

/**
 * @typedef {object} ForeignEntry
 * @property {number} line          where it starts in the text, counting from 1
 * @property {string|null} citekey  as the text has it; null when it has none to read
 * @property {Record<string, string>|null} meta  the record to add, or null when the entry can't be read
 * @property {string|null} error    why it can't be
 * @property {boolean} linkedFiles  it named files of its own, which are left out: another tool's paths are out of a browser's reach
 */

/** Every entry in `text`, in order, with the @string abbreviations it defines expanded; comments, @preamble and commented-out entries are skipped. @returns {ForeignEntry[]} */
export function readForeignBib(text) {
  if (text.length > MAX_BIB_TEXT_LEN) {
    throw new BibParseError(
      `This BibTeX is too large to read (${text.length} characters; limit is ${MAX_BIB_TEXT_LEN})`,
    );
  }
  const read = [];
  const strings = new Map();
  // @string can make a few hundred characters stand for millions: what the fields expand to is held to the cap on the text itself.
  const budget = { left: MAX_BIB_TEXT_LEN };
  const closes = headCloses(text);
  // Local copies, since a /g pattern carries its position between calls.
  const head = new RegExp(HEAD.source, "g");
  const nextHead = new RegExp(HEAD.source, "g");
  const lineHead = new RegExp(LINE_HEAD.source, "g");
  let limit = -1;
  let line = 1;
  let lineStart = 0;
  let counted = 0;
  let heads = 0;
  let commentChecked = -1;
  let commented = false;
  for (let match = head.exec(text); match; match = head.exec(text)) {
    const at = match.index;
    if (++heads > MAX_BIB_ENTRIES) {
      throw new BibParseError(
        `This BibTeX has more than ${MAX_BIB_ENTRIES} entries`,
      );
    }
    for (; counted < at; counted++) {
      if (text[counted] === "\n") {
        line++;
        lineStart = counted + 1;
      }
    }
    const type = match[1].toLowerCase();
    const open = at + match[0].length - 1;
    // Found once per line-opening head rather than per entry, so text with no line breaks at all is still scanned once.
    if (limit <= open) {
      lineHead.lastIndex = open;
      limit = lineHead.exec(text)?.index ?? text.length;
    }
    const close = match[2] === "{" ? closes.get(open) : undefined;
    const whole = close !== undefined && close < limit;
    const span = whole
      ? { body: text.slice(open + 1, close), end: close }
      : null;
    // Worked out once per line: a long run of blanks before several heads on one line was re-read for each.
    if (commentChecked !== lineStart) {
      commentChecked = lineStart;
      commented = /^\s*%/.test(text.slice(lineStart));
    }

    if (commented || type === "comment" || type === "preamble") {
      if (whole) head.lastIndex = span.end + 1;
      continue;
    }
    if (!whole) {
      // Read on from just after its head, where the next entry may well start.
      const citekey = /^\s*([^\s,{}()=]*)/.exec(
        text.slice(open + 1, open + 201),
      )[1];
      read.push({
        line,
        ...unreadable(
          citekey,
          match[2] === "("
            ? "It puts its fields in ( ), which isn't supported."
            : "Its braces don't match.",
        ),
      });
      continue;
    }
    head.lastIndex = span.end + 1;
    if (type === "string") {
      defineString(span.body, strings);
      continue;
    }
    const entry = readEntry(type, span.body, strings, budget);
    // Text between entries is a comment to BibTeX, which would drop a field a stray "}" left outside its entry without a word.
    nextHead.lastIndex = span.end + 1;
    const gap = text.slice(
      span.end + 1,
      nextHead.exec(text)?.index ?? text.length,
    );
    read.push({
      line,
      ...(!entry.error && strayFields(gap)
        ? unreadable(
            entry.citekey,
            "Text after its closing brace looks like more of its fields: check its braces.",
          )
        : entry),
    });
  }
  return read;
}

/** Where each head's "{" closes, as balancedSpan from it would find, for every head in one pass: balancedSpan from each head in turn read on to the end of the text for each one that never closes, quadratic in a file of them. Each head is held here until it closes, one inside another entry's braces included, so each counts towards MAX_BIB_ENTRIES. */
function headCloses(text) {
  const closes = new Map();
  const heads = new RegExp(HEAD.source, "g");
  // The heads not yet closed, innermost last, each with the depth its "{" opened at.
  const pending = [];
  let next = heads.exec(text);
  let count = 0;
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "{") {
      depth++;
      while (next && next.index + next[0].length - 1 < i)
        next = heads.exec(text);
      if (next && next.index + next[0].length - 1 === i) {
        if (++count > MAX_BIB_ENTRIES) {
          throw new BibParseError(
            `This BibTeX has more than ${MAX_BIB_ENTRIES} entries`,
          );
        }
        pending.push({ open: i, depth });
        next = heads.exec(text);
      }
    } else if (text[i] === "}") {
      depth--;
      if (pending.length && pending.at(-1).depth > depth) {
        closes.set(pending.pop().open, i);
      }
    }
  }
  return closes;
}

function unreadable(citekey, error) {
  return {
    citekey: citekey ? citekeyForMessage(citekey) : null,
    meta: null,
    error,
    linkedFiles: false,
  };
}

/** One entry's fields as a record, or why they can't be read. */
function readEntry(type, body, strings, budget) {
  const [key = "", ...segments] = splitTopLevelSegments(body);
  const citekey = key.trim();
  const fault = (error) => unreadable(citekey, error);
  if (!citekey) return fault("It has no citation key.");
  if (citekeyUnreadable(citekey)) {
    return fault("Its citation key has a character no tool here can read.");
  }
  const repeated = duplicateFieldName(segments);
  if (repeated) {
    return fault(`It has two ${citekeyForMessage(repeated)} fields.`);
  }

  const fields = new Map();
  for (const segment of segments) {
    if (!segment.trim()) continue; // the comma after a last field
    const eq = segment.indexOf("=");
    const name = eq === -1 ? "" : segment.slice(0, eq).trim().toLowerCase();
    const value = name ? evaluate(segment.slice(eq + 1), strings) : null;
    if (value === null) {
      return fault(
        name
          ? `Its ${citekeyForMessage(name)} field can't be read: is a comma missing after it?`
          : "It has text that isn't a field: is an = or a comma missing?",
      );
    }
    fields.set(name, value);
    budget.left -= value.length;
    if (budget.left < 0) {
      throw new BibParseError(
        `This BibTeX's @string abbreviations expand its fields to more than ${MAX_BIB_TEXT_LEN} characters`,
      );
    }
  }

  const meta = {};
  for (const [name, value] of fields) {
    if (DATED_ELSEWHERE.has(name)) continue;
    if (isWritableFieldName(name)) meta[name] = plainValue(name, value);
  }
  // Kept when the other tool dated the entry in a form this one reads; otherwise computeAppendAll stamps when it is copied.
  const { added, updated } = readTimestamps((name) => fields.get(name) ?? null);
  if (added) meta.creationdate = added;
  if (updated) meta.modificationdate = updated;
  // Set after the fields, so no field can stand in for either.
  meta.type = type;
  meta.citekey = citekey;
  return {
    citekey,
    meta,
    error: null,
    linkedFiles: Boolean(fields.get("file")?.trim()),
  };
}

// `file` names paths the other tool kept, out of a browser's reach; the dates are read by readTimestamps instead, so one in a form this file doesn't use is stamped afresh rather than dropped on the way to disk.
const DATED_ELSEWHERE = new Set(["file", "creationdate", "modificationdate"]);

/** A field's value as BibTeX reads it: braced and quoted parts, numbers and @string names, joined by "#". A name no @string defines stands as written, as `month = jan` does, which every reader here takes as January. Null for anything else, such as the next field run on where a comma is missing; a throw for an expansion past the write cap. */
function evaluate(expression, strings) {
  let value = "";
  let i = 0;
  for (;;) {
    while (/\s/.test(expression[i] ?? "")) i++;
    if (expression[i] === "{") {
      const span = balancedSpan(expression, i);
      if (!span) return null;
      value += span.body;
      i = span.end + 1;
    } else if (expression[i] === '"') {
      const end = quotedEnd(expression, i);
      if (end === -1) return null;
      value += expression.slice(i + 1, end);
      i = end + 1;
    } else {
      const token = /^[^\s"#%'(),={}]+/.exec(expression.slice(i))?.[0];
      if (!token) return null;
      value += strings.get(token.toLowerCase()) ?? token;
      // An @string built from others can stand for any length at all, so the whole file is refused rather than a value read short.
      if (value.length > MAX_FIELD_VALUE_LEN) {
        throw new BibParseError(
          `This BibTeX's @string abbreviations expand a value to more than ${MAX_FIELD_VALUE_LEN} characters`,
        );
      }
      i += token.length;
    }
    while (/\s/.test(expression[i] ?? "")) i++;
    if (i === expression.length) return value;
    if (expression[i] !== "#") return null;
    i++;
  }
}

/** Where a quoted part ends: at its next `"` outside braces, `\"` being an accent, as splitTopLevelSegments reads one. */
function quotedEnd(text, open) {
  let depth = 0;
  for (let i = open + 1; i < text.length; i++) {
    if (text[i] === "{") depth++;
    else if (text[i] === "}") depth--;
    else if (text[i] === '"' && depth === 0 && text[i - 1] !== "\\") return i;
  }
  return -1;
}

/** `@string{name = value}`, for the entries after it to use. */
function defineString(body, strings) {
  const eq = body.indexOf("=");
  if (eq === -1) return;
  const name = body.slice(0, eq).trim().toLowerCase();
  const value = evaluate(body.slice(eq + 1), strings);
  if (name && value !== null) strings.set(name, value);
}

/** A value as plain text, decoded as bibtexToMeta decodes a registrar's: prose as LaTeX, an identifier of the write boundary's own escapes only, and a url of every TeX escape, since no web address holds a backslash. */
function plainValue(name, value) {
  if (NAME_FIELDS.has(name)) return plainNames(value);
  if (isProseField(name)) return decodeLatex(value);
  const text = decodeTexEscapes(value);
  return clean(name === "url" ? text.replace(/\\([^A-Za-z])/g, "$1") : text);
}

/** A name list decoded name by name, keeping the braces around a name that is wholly braced, as an organisation's is, which BibTeX reads as one name whatever it holds. */
function plainNames(value) {
  return splitNameList(value)
    .map((name) => {
      const group = balancedSpan(name, 0);
      if (group?.end !== name.length - 1) return decodeLatex(name);
      const text = decodeLatex(group.body);
      return text && `{${text}}`;
    })
    .filter(Boolean)
    .join(" and ");
}

/** Strip the braces that protect capitalisation. */
function clean(s) {
  return s.replace(/\s+/g, " ").replace(/[{}]/g, "").trim();
}

/** Whether text between two entries holds a "}" or "=" off a % comment line: what a field left outside its entry by a stray brace looks like. */
function strayFields(gap) {
  return gap
    .split("\n")
    .some((line) => !line.trimStart().startsWith("%") && /[}=]/.test(line));
}
