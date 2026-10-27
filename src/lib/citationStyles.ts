// The styles a reference can be copied in: bib-core's (bib-core/src/csl-styles.mjs), which the Word add-in offers too, in the same order and with the same labels and locales, so a reference copied here reads as one the add-in inserts. Imported from that module itself, which bib-core's index.mjs leaves out, and typed by its own `@type {const}`, which gives each style its literal id, label and locale, so ./bib-core.ts need not re-type it.

import { CITATION_STYLES } from "../../bib-core/src/csl-styles.mjs";

export { CITATION_STYLES };
export type CitationStyleId = (typeof CITATION_STYLES)[number]["id"];
