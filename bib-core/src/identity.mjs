// The canonical version of this file is reference-manager/bib-core/src/identity.mjs; literature-pdf-bibtex-downloader holds a read-only copy at src/identity.mjs. Change the canonical version only, then copy it by hand over every copy; a copy is never changed on its own, so suggest the change for the canonical version, which decides. How a paper is identified: its DOI, and its citekey. Reading a citekey and writing one are deliberately different rules.

import { BLANK_GLYPH_CLASS, UNSAFE_TEXT_CLASS } from "./text-safety.mjs";

/** Normalize the forms hand-maintained libraries carry. Deliberately not a validity gate; doiIsRequestable is the gate on what reaches the network. */
export function normalizeDoi(value) {
  if (value == null) return null;
  const normalized = String(value)
    .trim()
    .replace(/^doi:\s*/i, "")
    .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "")
    .trim()
    .toLowerCase();
  return normalized || null;
}

/** Stricter than normalizeDoi, because this is the gate on what reaches doi.org: no '?', '#', '@' or whitespace that could reshape the request, and no dot segment, which URL normalization would resolve away. */
const SAFE_DOI = /^10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+$/;
const DOT_SEGMENT = /(?:^|\/)\.\.?(?:\/|$)/;
// A DOI is an identifier, not prose. Far beyond any registered one, and the bound that keeps the two patterns above off an unbounded string.
const MAX_DOI_LEN = 400;

export function doiIsRequestable(doi) {
  return Boolean(
    doi &&
    typeof doi === "string" &&
    doi.length <= MAX_DOI_LEN &&
    SAFE_DOI.test(doi) &&
    !DOT_SEGMENT.test(doi),
  );
}

// ── Reading a citekey ───────────────────────────────────────────────────────

// As liberal as BibTeX itself: parseBib runs at the top of every save, so a key this refuses blocks the library permanently, and real libraries carry DBLP keys, dotted keys and non-ASCII ones. What cannot be read back: commas and braces, which end the key and the entry, plus every character that stops the key standing for itself on screen. Two keys must never render identically, so both classes are composed from text-safety.mjs rather than restated. SHARED CONTRACT: character-for-character `INVALID_KEY` in BibCite, held together by citekey-conformance.json, copied byte for byte into every consumer. Any change is a cross-project decision. Not global: `.test()` on a /g regex advances lastIndex between calls.
const CITEKEY_UNREADABLE = new RegExp(
  `[,{}${BLANK_GLYPH_CLASS}${UNSAFE_TEXT_CLASS}]`,
  "u",
);

/** Keys a JavaScript record cannot hold as data: BibCite refuses a library carrying one, so no tool may write one. Derived from the runtime rather than listed, as BibCite derives it, so the two cannot drift. */
export const RESERVED_CITEKEYS = new Set([
  ...Object.getOwnPropertyNames(Object.prototype),
  "prototype",
]);

/** True for a key no tool may index: unreadable characters, a form that is not NFC (a combining sequence and its precomposed twin would be two entries that look the same), or a reserved name. Rejected rather than normalised, because rewriting a key detaches the entry from every citation pointing at it. */
export function citekeyUnreadable(key) {
  return (
    CITEKEY_UNREADABLE.test(key) ||
    key.normalize("NFC") !== key ||
    RESERVED_CITEKEYS.has(key)
  );
}

// Never echo a rejected key verbatim: it can carry bidi overrides that reorder the message, and blanks that leave it naming a key that looks like another.
const CITEKEY_UNREADABLE_ALL = new RegExp(CITEKEY_UNREADABLE.source, "gu");
export function citekeyForMessage(value) {
  return String(value).replace(CITEKEY_UNREADABLE_ALL, "?").slice(0, 80);
}

// ── Writing a citekey ───────────────────────────────────────────────────────

// The written key becomes "files/<citekey>.pdf", and most filesystems reject a path component beyond ~255 bytes. 100 is far beyond a real citekey.
const MAX_CITEKEY_LEN = 100;
// Room for dedupeCitekey's "-a" .. "-9999" tail inside MAX_CITEKEY_LEN, so a deduped key can never be truncated back onto the collision it resolved.
const CITEKEY_SUFFIX_RESERVE = 6;

/** Emits only what BibTeX and every filesystem accept: this same string becomes "<citekey>.pdf", and ':' is not a legal Windows filename. */
export function sanitizeCitekey(k) {
  const s = String(k || "")
    .replace(/[^A-Za-z0-9_-]/g, "")
    .slice(0, MAX_CITEKEY_LEN);
  return s || "ref";
}

/** The base a citekey is deduped from: sanitized, with room left for a suffix. */
function citekeyBase(k) {
  return sanitizeCitekey(k).slice(0, MAX_CITEKEY_LEN - CITEKEY_SUFFIX_RESERVE);
}

/** The key exactly as renderEntry will write it, case-folded. Every "is this key taken" question asks it through here, so the answer cannot depend on the caller. NOT citekeyBase: that truncates by the suffix reserve, so a freshly suffixed key would collapse back onto the collision it just resolved. */
export function citekeyAsWritten(k) {
  return sanitizeCitekey(k).toLowerCase();
}

/** Append -a, -b, ... until unique and unreserved. Deterministic. */
export function dedupeCitekey(base, index) {
  base = citekeyBase(base);
  const taken = (k) =>
    index.citekeys.has(citekeyAsWritten(k)) || RESERVED_CITEKEYS.has(k);
  let key = base;
  if (!taken(key)) return key;
  const suffixes = "abcdefghijklmnopqrstuvwxyz";
  for (const s of suffixes) {
    key = `${base}-${s}`;
    if (!taken(key)) return key;
  }
  // Fall back to a numeric tail; astronomically unlikely to reach here.
  let i = 1;
  do {
    key = `${base}-${i++}`;
  } while (taken(key));
  return key;
}
