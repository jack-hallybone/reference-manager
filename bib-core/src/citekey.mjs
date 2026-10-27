// A deterministic citekey from a record: surname + year + first significant title word — without the title word, a -a/-b suffix would decide the key by save order, so the same paper keys differently on two machines.

import { sanitizeCitekey } from "./identity.mjs";

// Bounds the title scan on a page-supplied value.
const MAX_TITLE_LEN = 4_000;

/** "Last, First" or "First Last" -> surname. */
export function surname(author) {
  if (!author) return null;
  const a = String(author).trim();
  if (a.includes(",")) return a.split(",")[0].trim();
  const parts = a.split(/\s+/);
  return parts[parts.length - 1] || null;
}

/** Latin letters NFKD will not decompose to an ASCII base, so stripping non-ASCII after normalization would delete them: "Skłodowska" would key as "skodowska". */
const NON_DECOMPOSING = new Map(
  Object.entries({
    ł: "l",
    Ł: "L",
    ø: "o",
    Ø: "O",
    đ: "d",
    Đ: "D",
    ð: "d",
    Ð: "D",
    þ: "th",
    Þ: "Th",
    ß: "ss",
    æ: "ae",
    Æ: "Ae",
    œ: "oe",
    Œ: "Oe",
    ı: "i",
    ȷ: "j",
    ŋ: "n",
    Ŋ: "N",
  }),
);

/** Romanize to bare ASCII letters, mapping what NFKD will not decompose. */
export function foldToAscii(value) {
  return String(value)
    .replace(/[^\x20-\x7e]/g, (c) => NON_DECOMPOSING.get(c) ?? c)
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^A-Za-z]/g, "")
    .toLowerCase();
}

// Function words make every key look alike; words under three letters are skipped by length, so only the longer ones need naming.
const TITLE_STOPWORDS = new Set([
  "the", "and", "for", "from", "with", "into", "onto", "over", "under",
  "via", "are", "was", "were", "been", "being", "its", "this", "that",
  "these", "those", "using", "but", "nor", "yet", "per", "upon", "about",
  "after", "before", "between", "during", "without", "within", "toward",
  "towards", "their", "there", "when", "while", "which", "what", "how",
  "why", "can", "does", "not", "new", "novel",
]);

// Surname + year + title word must fit inside dedupeCitekey's base allowance, so a real key never reaches the truncation the suffix reserve guards against.
const MAX_SURNAME_LEN = 40;
const MAX_TITLE_WORD_LEN = 20;

/** The first title word worth reading, or '' if the title offers none. */
function titleWord(title) {
  if (!title) return "";
  const tokens = String(title)
    .slice(0, MAX_TITLE_LEN)
    .split(/[\s–—/:,.;()[\]-]+/);
  for (const token of tokens) {
    const word = foldToAscii(token);
    if (word.length < 3 || TITLE_STOPWORDS.has(word)) continue;
    return word.slice(0, MAX_TITLE_WORD_LEN);
  }
  return "";
}

/** @param {{author?:string|null, year?:string|null, title?:string|null}} meta */
export function makeCitekey(meta) {
  // The FIRST author's surname: meta.author may be an "A and B and C" list, so split before taking the surname or we key off the last author.
  const firstAuthor = meta.author
    ? String(meta.author).split(/\s+and\s+/)[0]
    : null;
  const sn =
    foldToAscii(surname(firstAuthor) || "anon").slice(0, MAX_SURNAME_LEN) ||
    "anon";
  const yr = meta.year || "nd";
  return `${sn}${yr}${titleWord(meta.title)}` || "ref";
}

// ── A human-readable file name ──────────────────────────────────────────────
//
// "ShortAuthor-Year-Title", filesystem-safe, for a PDF a person sees in their file manager; falls back to the citekey when the metadata to build it is missing or sanitizes away to nothing.

const MAX_FILE_AUTHOR_LEN = 40;
const MAX_FILE_YEAR_LEN = 4;
const MAX_FILE_TITLE_LEN = 60;

/** Fold to plain ASCII letters/digits: same romanisation as foldToAscii, but keeping case and word boundaries, since a file name reads as words, not one fused citekey token. */
function foldForFileName(value) {
  return String(value)
    .replace(/[^\x20-\x7e]/g, (c) => NON_DECOMPOSING.get(c) ?? c)
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "");
}

/** A file-name-safe fragment: folded, then any run outside A-Za-z0-9 collapses to one '-' (the same charset bib-render's FILE_NAME accepts), trimmed and capped at maxLen. */
function fileNameSlug(value, maxLen) {
  const slug = foldForFileName(value)
    .replace(/[^A-Za-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug.slice(0, maxLen).replace(/-+$/g, "");
}

/** @param {{author?:string|null, year?:string|null, title?:string|null}} meta
 *  @param {string} citekey the entry's own citekey, used as the fallback */
export function suggestedFileBaseName(meta, citekey) {
  const firstAuthor = meta?.author
    ? String(meta.author).split(/\s+and\s+/)[0]
    : null;
  const shortAuthor = fileNameSlug(
    surname(firstAuthor) || "",
    MAX_FILE_AUTHOR_LEN,
  );
  const year = fileNameSlug(meta?.year || "", MAX_FILE_YEAR_LEN);
  const title = fileNameSlug(meta?.title || "", MAX_FILE_TITLE_LEN);
  if (!shortAuthor || !year || !title) return sanitizeCitekey(citekey);
  return `${shortAuthor}-${year}-${title}`;
}
