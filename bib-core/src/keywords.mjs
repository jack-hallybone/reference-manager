// Tags live in the standard `keywords` field, comma-separated (JabRef/biblatex default), "/" marking hierarchy (`phd/chapter2` also reads as a folder); semicolons are read as separators too but never written.

export const KEYWORD_SEPARATOR = ", ";
export const TAG_HIERARCHY = "/";

// A tag is one line of text: separators and structure are refused up front so the write boundary never has to mangle one.
const TAG_UNWRITABLE = /[,;{}\\@\r\n]/;
const MAX_TAG_LEN = 200;

/** The tags in a raw keywords value, trimmed, deduplicated, order kept. */
export function parseKeywords(raw) {
  if (raw == null) return [];
  const seen = new Set();
  const out = [];
  for (const part of String(raw).split(/[,;]/)) {
    const tag = normalizeTag(part);
    if (!tag || seen.has(tag.toLowerCase())) continue;
    seen.add(tag.toLowerCase());
    out.push(tag);
  }
  return out;
}

/** The keywords value for a list of tags, or null for none. */
export function formatKeywords(tags) {
  const cleaned = parseKeywords(tags.join(","));
  return cleaned.length ? cleaned.join(KEYWORD_SEPARATOR) : null;
}

/** Why a tag cannot be written, or null. */
export function checkTag(tag) {
  const value = String(tag ?? "");
  if (value.length > MAX_TAG_LEN)
    return `A tag is longer than ${MAX_TAG_LEN} characters.`;
  if (TAG_UNWRITABLE.test(value))
    return "A tag may not contain , ; @ { } or \\.";
  if (!normalizeTag(value)) return "A tag cannot be empty.";
  return null;
}

/** Collapse whitespace and empty hierarchy segments: "a / /b" is "a/b". */
export function normalizeTag(tag) {
  return String(tag ?? "")
    .split(TAG_HIERARCHY)
    .map((s) => s.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join(TAG_HIERARCHY);
}

/** Every ancestor of a tag including itself: "a/b/c" -> ["a", "a/b", "a/b/c"]. */
export function tagAncestors(tag) {
  const parts = normalizeTag(tag).split(TAG_HIERARCHY);
  return parts.map((_, i) => parts.slice(0, i + 1).join(TAG_HIERARCHY));
}

/** True when `tag` is `folder` or lies beneath it. */
export function tagWithin(tag, folder) {
  const t = normalizeTag(tag);
  const f = normalizeTag(folder);
  return t === f || t.startsWith(f + TAG_HIERARCHY);
}

/** `tag` with the prefix `from` replaced by `to`, or unchanged if not within it. */
export function renameTagPrefix(tag, from, to) {
  if (!tagWithin(tag, from)) return normalizeTag(tag);
  const rest = normalizeTag(tag).slice(normalizeTag(from).length);
  return normalizeTag(to + rest);
}
