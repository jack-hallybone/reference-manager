// Best-effort DOI discovery from a PDF's own bytes (no PDF-parsing dependency needed): publishers routinely leave it as plain ASCII in the trailer's Info dict or an XMP block, usually uncompressed. A miss just falls back to a stub entry.

// A DOI can hold parentheses (the Lancet's 10.1016/S0140-6736(20)30183-5), which a PDF string literal escapes or leaves balanced, so unnested groups are read either way; any other '(' or ')' is the literal's own delimiter, and taking it would swallow whatever syntax follows to the next close-paren.
const DOI = String.raw`(10\.\d{4,9}\/(?:[-._;/:A-Za-z0-9]|\\?\([-._;/:A-Za-z0-9]*\\?\))+)`;
// Where a match stops but the DOI goes on (a nested '(', or a SICI's '<' or '[' before a digit, raw, as XML escapes it or percent-encoded): a shortened DOI stays valid while naming a different paper, so it is no DOI at all.
const CUT_SHORT =
  /^(?:\\?\(|%28|(?:<|&lt;|&#0*60;|&#x0*3c;|%3C|\[|&#0*91;|&#x0*5b;|%5B)\d)/i;
const PREFIX = String.raw`(?:doi:\s*|https?:\/\/(?:dx\.)?doi\.org\/)`;
// Where the file's own metadata declares its DOI, as the web importer reads it. Only these count: a DOI anywhere else in the file, in a link or the reference list, is as likely a cited paper's as this one's, so a PDF that declares none gets none.
const DECLARING = [
  // XMP, as an element or an attribute.
  new RegExp(
    String.raw`(?:prism|pdfx|crossmark):doi\s*(?:>|=\s*["'])\s*${PREFIX}?${DOI}`,
    "i",
  ),
  // XMP's dc:identifier, alone or as the first item of a list.
  new RegExp(
    String.raw`<dc:identifier>(?:\s*<rdf:(?:bag|seq|alt)>\s*<rdf:li[^>]*>)?\s*${PREFIX}${DOI}`,
    "i",
  ),
  // The Info dictionary's own key, as a string: never a /URI, whose links name the papers cited as often as this one.
  new RegExp(String.raw`\/(?:doi|wps-articledoi)\s*\(\s*${PREFIX}?${DOI}`, "i"),
];
// Bounded scans: a real Info dict/XMP block sits within a few hundred KB of either end, and reading the whole file just costs time on a large PDF.
const HEAD_BYTES = 2 * 1024 * 1024;
const TAIL_BYTES = 512 * 1024;

/** The DOI the text's metadata declares, or null: one cut short is none at all, not the next pattern's. */
function findDoi(text: string): string | null {
  let match: RegExpExecArray | null = null;
  for (const pattern of DECLARING) {
    match = pattern.exec(text);
    if (match) break;
  }
  if (!match) return null;
  const end = match.index + match[0].length;
  // Room for the longest of CUT_SHORT's forms (a numeric reference with leading zeros); it is anchored, so nothing further on counts.
  if (CUT_SHORT.test(text.slice(end, end + 16))) return null;
  // A DOI embedded in PDF syntax can still trail into a bracket form (`/DOI/10.1/x]`): stop at whatever of PDF's own delimiters remain.
  return match[1].replace(/\\([()])/g, "$1").replace(/[/\]>]+$/, "");
}

async function readSlice(
  file: File,
  start: number,
  end: number,
): Promise<string> {
  const bytes = await file.slice(start, end).arrayBuffer();
  // latin1: byte-preserving, so ASCII text embedded in an otherwise binary stream reads intact regardless of the PDF's own declared encoding.
  return new TextDecoder("latin1").decode(bytes);
}

/** The DOI the file's own metadata declares, or null. Never throws — a read failure is simply no DOI found. */
export async function sniffDoiFromPdf(file: File): Promise<string | null> {
  try {
    // Head and tail as one text, since the metadata that declares a DOI can sit at either end.
    return findDoi(
      file.size > HEAD_BYTES + TAIL_BYTES
        ? `${await readSlice(file, 0, HEAD_BYTES)}\n${await readSlice(file, file.size - TAIL_BYTES, file.size)}`
        : await readSlice(file, 0, file.size),
    );
  } catch {
    /* best-effort */
  }
  return null;
}

/** A stub title from a file name: strips the extension and normalises separators, so it reads as a title rather than a filename until replaced. */
export function titleFromFileName(name: string): string {
  return name
    .replace(/\.[^.]+$/, "")
    .replace(/[_-]+/g, " ")
    .trim();
}
