// Brace and field primitives shared by every parser here — the library reader, the registrar reader and the entry editor. One copy, so they cannot disagree about where a quoted value ends.

/** Body and end index of the brace group opened at `openIdx`. @returns {{body:string, end:number}|null} null if unbalanced or not a group */
export function balancedSpan(text, openIdx) {
  if (openIdx < 0 || text[openIdx] !== "{") return null;
  let depth = 0;
  for (let i = openIdx; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 123 /* { */) depth++;
    else if (c === 125 /* } */ && --depth === 0) {
      return { body: text.slice(openIdx + 1, i), end: i };
    }
  }
  return null;
}

/** Top-level `key = value` segments, brace- and quote-aware so a comma inside a value — `author = "Knuth, Donald E."` — is never mistaken for the delimiter between fields. A quote opens a value only at brace depth 0, as in BibTeX, and `\"` inside one is an accent, not its end. Whitespace is kept with its segment, so joining them with "," reproduces the body. */
export function splitTopLevelSegments(body) {
  // Indexes and slices, not a character-by-character string build: on a library of thousands of entries with abstracts that build was most of the time a load took. Only ASCII delimiters are compared, so stepping by UTF-16 unit cuts where stepping by character would.
  const segments = [];
  let depth = 0;
  let quoted = false;
  let from = 0;
  for (let i = 0; i < body.length; i++) {
    const c = body.charCodeAt(i);
    if (c === 123 /* { */) depth++;
    else if (c === 125 /* } */) depth--;
    else if (c === 34 /* " */ && depth === 0 && body.charCodeAt(i - 1) !== 92 /* \\ */)
      quoted = !quoted;
    else if (c === 44 /* , */ && depth === 0 && !quoted) {
      segments.push(body.slice(from, i));
      from = i + 1;
    }
  }
  if (from < body.length) segments.push(body.slice(from));
  return segments;
}

/** One `name = value` segment, read as far as the editor needs to re-emit it: `value` is the text between the delimiters, braces and backslashes intact because both are structural to LaTeX ("Sk{\l}odowska" needs its braces to mark where \l ends); `kind` says which delimiters, `bare` being a macro or number with none. Null for a segment that is not a field. @returns {{name:string, value:string, kind:"braced"|"quoted"|"bare"}|null} */
export function readSegment(segment) {
  const eq = segment.indexOf("=");
  if (eq === -1) return null;
  const name = segment.slice(0, eq).trim();
  if (!name) return null;
  const rest = segment.slice(eq + 1);
  let i = 0;
  while (i < rest.length && /\s/.test(rest[i])) i++;
  if (rest[i] === "{") {
    const span = balancedSpan(rest, i);
    return span ? { name, value: span.body, kind: "braced" } : null;
  }
  if (rest[i] === '"') {
    const value = readQuoted(rest, i);
    return value == null ? null : { name, value, kind: "quoted" };
  }
  const bare = rest.slice(i).trim();
  return bare ? { name, value: bare, kind: "bare" } : null;
}

/** The raw text of `name`'s delimited value, or null. Bare tokens are null on purpose: a @string macro or a number is not a value identity can compare. Scoped to top-level segments, because an unscoped search for "doi = " matches an abstract that quotes one. */
export function readFieldValue(segments, name) {
  const wanted = name.toLowerCase();
  for (const segment of segments) {
    const field = readSegment(segment);
    if (!field || field.name.toLowerCase() !== wanted) continue;
    return field.kind === "bare" ? null : field.value;
  }
  return null;
}

/** First duplicate top-level field name, or null. Choosing one would make identity depend on which parser consumed the file. */
export function duplicateFieldName(segments) {
  const seen = new Set();
  for (const segment of segments) {
    const eq = segment.indexOf("=");
    if (eq === -1) continue;
    const name = segment.slice(0, eq).trim().toLowerCase();
    if (!name) continue;
    if (seen.has(name)) return name;
    seen.add(name);
  }
  return null;
}

/** A quote-delimited value. The backslash is kept: in BibTeX `"Schr\"odinger"` is a diaeresis, not an escaped delimiter, and the LaTeX decoder resolves it. */
function readQuoted(text, openIdx) {
  let value = "";
  for (let i = openIdx + 1; i < text.length; i++) {
    if (text[i] === "\\" && i + 1 < text.length) {
      value += text[i] + text[i + 1];
      i++;
    } else if (text[i] === '"') {
      return value;
    } else {
      value += text[i];
    }
  }
  return null;
}
