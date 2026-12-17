// DOI -> publisher-quality BibTeX via DOI content negotiation. doi.org REDIRECTS to the registration agency's own content-negotiation host, which a page's CSP must allow and which answers only where it sends CORS headers — hence a caller may name endpoints of its own.

import { decodeLatex } from "./latex.mjs";
import {
  balancedSpan,
  duplicateFieldName,
  splitTopLevelSegments,
  readFieldValue,
} from "./bibtex-syntax.mjs";
import { doiIsRequestable } from "./identity.mjs";
// Read from the write boundary rather than restated, so this reader never keeps a field the renderer drops or decodes one it treats as an identifier.
import {
  KNOWN_FIELDS,
  conformsToField,
  decodeTexEscapes,
  isProseField,
} from "./bib-render.mjs";

// A real entry is a few KB; this bounds a broken or hostile endpoint.
const MAX_BIBTEX_BYTES = 256 * 1024;
const DEFAULT_TIMEOUT_MS = 12_000;

/** URL builders for the places a DOI's BibTeX can be asked for; doi.org covers every agency, the direct ones answer CORS but each covers only its own DOIs. */
export const ENDPOINTS = Object.freeze({
  doiOrg: (doi) => `https://doi.org/${doi}`,
  crossref: (doi) =>
    `https://api.crossref.org/works/${encodeURIComponent(doi)}/transform/application/x-bibtex`,
  datacite: (doi) => `https://api.datacite.org/dois/${encodeURIComponent(doi)}`,
});

// Crossref's bibtex transform is generated from XML whose entities sometimes arrive unresolved ("Sales &amp; Marketing", "3 &amp; 4"); decoded first so the write boundary TeX-escapes the real "&", not "&amp;".
const HTML_ENTITIES = new Map(
  Object.entries({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" }),
);

function decodeHtmlEntities(value) {
  return String(value ?? "").replace(
    /&(?:#(\d+)|#x([0-9a-fA-F]+)|([a-z]+));/g,
    (m, dec, hex, name) => {
      // Out of range throws from fromCodePoint: a hostile or malformed numeric entity is left as its literal text rather than crashing the whole import.
      if (dec) {
        const code = Number(dec);
        return code <= 0x10ffff ? String.fromCodePoint(code) : m;
      }
      if (hex) {
        const code = parseInt(hex, 16);
        return code <= 0x10ffff ? String.fromCodePoint(code) : m;
      }
      return HTML_ENTITIES.get(name) ?? m;
    },
  );
}

/** LaTeX-decoded: human-readable prose that may carry escapes. */
const TEXT_FIELDS = KNOWN_FIELDS.filter(isProseField);

/** Identifiers, never LaTeX-decoded: `~` and `_` are literal there, and a range's `--` is two hyphens. */
const IDENT_FIELDS = KNOWN_FIELDS.filter((name) => !isProseField(name));

/** Raw BibTeX for a DOI, or null on any failure; never throws (callers fall back to whatever metadata they already hold), endpoints tried in order until one answers. */
export async function fetchBibtexByDoi(
  doi,
  fetchImpl = fetch,
  { timeoutMs = DEFAULT_TIMEOUT_MS, endpoints = [ENDPOINTS.doiOrg] } = {},
) {
  // identity.mjs owns the rule, so an editor's DOI field cannot accept one this would drop.
  if (!doiIsRequestable(doi)) return null;
  for (const endpoint of endpoints) {
    const text = await fetchOnce(endpoint(doi), fetchImpl, timeoutMs);
    if (text) return text;
  }
  return null;
}

async function fetchOnce(url, fetchImpl, timeoutMs) {
  const controller = new AbortController();
  const waitMs =
    Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : DEFAULT_TIMEOUT_MS;
  let timer;
  try {
    const res = await Promise.race([
      fetchImpl(url, {
        headers: { Accept: "application/x-bibtex; charset=utf-8" },
        redirect: "follow",
        credentials: "omit",
        signal: controller.signal,
      }),
      new Promise((resolve) => {
        timer = setTimeout(() => {
          controller.abort();
          resolve(null);
        }, waitMs);
      }),
    ]);
    if (!res || !res.ok) return null;
    const text = await readCappedText(res, MAX_BIBTEX_BYTES);
    if (text == null) return null;
    const trimmed = text.trim();
    return trimmed.startsWith("@") ? trimmed : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** A response body as text, bounded to maxBytes; bails out mid-stream rather than buffering first, which would already have paid the cost the cap avoids. */
async function readCappedText(res, maxBytes) {
  const declared = Number(res.headers?.get?.("content-length") || 0);
  if (declared && declared > maxBytes) return null;

  if (!res.body || !res.body.getReader) {
    const text = await res.text();
    return new TextEncoder().encode(text).byteLength > maxBytes ? null : text;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      reader.cancel();
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
  text += decoder.decode();
  return text;
}

/** One registrar BibTeX entry as the normalized field shape, or null; field lookup is scoped to the entry's balanced body and top-level segments, since an unscoped "doi\s*=\s*" scan matches an abstract quoting one. */
export function bibtexToMeta(bibtex, { url = null } = {}) {
  if (!bibtex || !bibtex.trim().startsWith("@")) return null;
  const typeMatch = bibtex.match(/^@(\w+)\s*\{/);
  if (!typeMatch) return null;
  const type = typeMatch[1].toLowerCase();
  if (type === "comment" || type === "string" || type === "preamble")
    return null;

  const span = balancedSpan(bibtex, bibtex.indexOf("{", typeMatch.index));
  if (span == null || bibtex.slice(span.end + 1).trim()) return null;
  const body = span.body;

  const segments = splitTopLevelSegments(body);
  if (duplicateFieldName(segments.slice(1))) return null;
  const rawValue = (name) => readFieldValue(segments, name);

  /** doi and url, kept verbatim: strip capitalization braces, do not decode. */
  const plainField = (name) => {
    const value = rawValue(name);
    return value == null ? null : clean(value) || null;
  };

  // Decoded here so the escape becomes its character before esc() strips backslashes.
  const field = (name) => decodeLatex(decodeHtmlEntities(rawValue(name))) || null;

  // An identifier's only escapes undone are the write boundary's own ("3 \& 4" is "3 & 4", written back escaped once). A value the boundary would refuse (an ISBN carrying "&") is not kept: a preview would show what never gets written, and a refresh would remove the entry's own value, since updateEntry drops a refused one.
  const identField = (name) => {
    const value = clean(decodeTexEscapes(decodeHtmlEntities(rawValue(name))));
    return value && conformsToField(name, value) ? value : null;
  };

  // journal and booktitle are both read, never merged, since styles rendering @inproceedings look in booktitle; `pages` keeps its "361--376" form, which BibTeX consumers expect.
  const meta = { type };
  for (const name of TEXT_FIELDS) meta[name] = field(name);
  for (const name of IDENT_FIELDS) meta[name] = identField(name);
  meta.doi = (plainField("doi") || "").toLowerCase() || null;
  meta.url = plainField("url") || url;

  // `school` is a biblatex alias of `institution`; emitting both makes a parser report a duplicate field for one value.
  if (meta.institution && meta.school) meta.school = null;

  // An entry with no usable field enriched nothing, and reporting it as registrar provenance is the conflation `enrichment` exists to prevent.
  return KNOWN_FIELDS.some((f) => meta[f]) ? meta : null;
}

/** Strip the braces registrars use to protect capitalization. */
function clean(s) {
  return s.replace(/\s+/g, " ").replace(/[{}]/g, "").trim();
}
