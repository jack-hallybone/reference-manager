// The canonical version of this file is reference-manager/bib-core/src/text-safety.mjs; literature-pdf-bibtex-downloader holds a read-only copy at src/text-safety.mjs. Change the canonical version only, then copy it by hand over every copy; a copy is never changed on its own, so suggest the change for the canonical version, which decides. The one definition of "characters that must never travel as text", composed by callers rather than restated: seven hand-written copies had already drifted far enough that the write boundary passed a run the citekey rule refused.

/** Character-class body, valid only inside `[...]` with the `u` flag. The enumerated ranges and the property overlap deliberately: the property is whatever Unicode table the engine ships, so every character we know about is also named outright. */
export const UNSAFE_TEXT_CLASS =
  "\\u0000-\\u001f\\u007f-\\u009f" + // C0 controls, DEL, C1 controls
  "\\u00ad\\u061c" + // soft hyphen, Arabic letter mark
  "\\u200b-\\u200f\\u202a-\\u202e" + // zero-width set, bidi marks, embeddings, overrides
  "\\u2060-\\u2064\\u2066-\\u2069" + // word joiner, invisible operators, bidi isolates
  "\\ufeff" + // byte-order mark / zero-width no-break space
  "\\p{Default_Ignorable_Code_Point}"; // and whatever Unicode adds next

/** Characters that occupy space and draw nothing. Kept apart from UNSAFE_TEXT_CLASS because a blank is ordinary in prose and fatal in an identifier, so only the citekey rule bars them. */
export const BLANK_GLYPH_CLASS = "\\s\\u2800";

/** What prose keeps of UNSAFE_TEXT_CLASS, as a pattern for one character: the zero-width non-joiner and joiner that Persian, Arabic-script and Indic words are spelled with, and the variation selectors that choose an emoji's or a character's form. Each only joins or varies the characters beside it and can't reorder text, so in prose it is spelling, not something hidden; an identifier, a citekey included, still refuses all three, as the Word add-in's own rule does. Alternatives rather than one class, which would put the joiner between two characters it then seems to join. */
const PROSE_SPELLING = "\\u200c|\\u200d|[\\ufe00-\\ufe0f]";

/** One character prose may not hold, as a pattern for the `u` flag: UNSAFE_TEXT_CLASS less PROSE_SPELLING. */
export const UNSAFE_PROSE_CHAR = `(?!${PROSE_SPELLING})[${UNSAFE_TEXT_CLASS}]`;

const UNSAFE_TEXT_RUNS = new RegExp(`[${UNSAFE_TEXT_CLASS}]+`, "gu");
const UNSAFE_PROSE_RUNS = new RegExp(`(?:${UNSAFE_PROSE_CHAR})+`, "gu");

/** Replace each RUN of invisible characters with one space, so a value cannot pad itself out with thousands of them. Ordinary whitespace and blank glyphs are deliberately left alone, and so in `prose` is PROSE_SPELLING. */
export function blankUnsafeRuns(value, { prose = false } = {}) {
  return String(value ?? "").replace(
    prose ? UNSAFE_PROSE_RUNS : UNSAFE_TEXT_RUNS,
    " ",
  );
}

/** An untrusted value as one line of displayable text, so a page cannot reorder the message it appears in; `prose` as blankUnsafeRuns takes it. */
export function safeDisplay(value, { prose = false } = {}) {
  return blankUnsafeRuns(value, { prose }).replace(/\s+/g, " ").trim();
}

/** The host of a URL, for naming it in a message. */
export function hostOf(url, fallback) {
  try {
    return new URL(url).host;
  } catch {
    return fallback;
  }
}
