/// <reference types="vite/client" />
// Formats references for the clipboard with bib-core's citation engine (bib-core/src/csl-engine.mjs), which the Word add-in cites with too: citeproc-js over bibliojson's reading of the BibTeX, with every fix the two apps share, and the CSL files in bib-core/csl, unchanged. Imported only when a reference is copied in a style, since citeproc and bibliojson outweigh the rest of the app.

import {
  CITEPROC_HTML_TAG,
  createProcessor,
  cslItems,
  parseBibtex,
} from "../../bib-core/src/csl-engine.mjs";
import enGB from "../../bib-core/csl/locales-en-GB.xml?raw";
import enUS from "../../bib-core/csl/locales-en-US.xml?raw";
import { CITATION_STYLES, type CitationStyleId } from "./citationStyles";

// citeproc reads en-US's terms beneath any other locale's, so it is asked for too.
const LOCALES: Record<string, string> = { "en-GB": enGB, "en-US": enUS };

// One chunk per style, fetched the first time it's used.
const STYLES = import.meta.glob<string>("../../bib-core/csl/*.csl", {
  query: "?raw",
  import: "default",
});

export interface FormattedReferences {
  /** One paragraph per reference, in the style's own markup. */
  html: string;
  /** The same, one line per reference. */
  text: string;
}

/** Refuses on any parse failure rather than format what it half read. */
function parseEntries(bibtex: string) {
  const parsed = parseBibtex(bibtex);
  if (parsed.errors.length > 0) {
    throw new Error("These entries could not be read for formatting.");
  }
  if (parsed.cutShort !== undefined) {
    throw new Error(
      `@${parsed.cutShort} could not be read in full for formatting: check its quoted values for {"} or an unmatched "{".`,
    );
  }
  return parsed;
}

/** One reference as its own paragraph: a numeric style's label and text, set in two blocks for a reference list, are joined into one line. */
function paragraph(entry: string): string {
  return entry
    .replace(/<div class="csl-[a-z-]+">/g, "")
    .replace(/<\/div>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** `bibtex` (one or more entries) as a reference list in `style`, in the entries' order where the style numbers them. */
export async function formatReferences(
  bibtex: string,
  style: CitationStyleId,
): Promise<FormattedReferences> {
  const loadStyle = STYLES[`../../bib-core/csl/${style}.csl`];
  const definition = CITATION_STYLES.find(({ id }) => id === style);
  if (!loadStyle || !definition) throw new Error(`No citation style ${style}.`);
  const styleXml = await loadStyle();

  const parsed = parseEntries(bibtex);
  const items = new Map<string, unknown>();
  for (const [key, item] of cslItems(parsed.entries)) {
    if (!item) throw new Error(`@${key} could not be formatted.`);
    items.set(key, item);
  }

  const engine = createProcessor(
    styleXml,
    definition.locale,
    (lang: string) => LOCALES[lang] ?? enUS,
    items,
  );
  engine.setOutputFormat("html");
  const ids = [...items.keys()];
  engine.updateItems(ids);
  const bibliography = engine.makeBibliography();
  if (!bibliography)
    throw new Error("The citation processor returned nothing.");
  // APA, for one, cites a personal communication (a @letter) in the text only, which citeproc reports as an entry with no rendered form; a copy that silently left it out would read as complete.
  const [unlisted] = bibliography[0].bibliography_errors.map(
    (error) => (error as { itemID?: unknown }).itemID,
  );
  if (unlisted !== undefined) {
    throw new Error(
      `@${String(unlisted)} has no reference-list entry in this style.`,
    );
  }
  const entries = bibliography[1].map(paragraph);
  if (
    entries.length !== ids.length ||
    entries.some(
      (entry) => !entry || entry.replace(CITEPROC_HTML_TAG, "").includes("<"),
    )
  ) {
    throw new Error("The citation processor returned an unexpected result.");
  }
  const reader = new DOMParser();
  return {
    html: entries.map((entry) => `<p>${entry}</p>`).join("\n"),
    text: entries
      .map(
        (entry) =>
          reader.parseFromString(entry, "text/html").body.textContent ?? "",
      )
      .join("\n"),
  };
}
