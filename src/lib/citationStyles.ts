// The styles a reference can be copied in: bibcore's (src/bibcore/csl-styles.mjs). Imported from that module itself, which bibcore's index.mjs leaves out, and typed by its own `@type {const}`, which gives each style its literal id, label and locale, so ./bibcore.ts need not re-type it.

import { CITATION_STYLES } from "../bibcore/csl-styles.mjs";

export { CITATION_STYLES };
export type CitationStyleId = (typeof CITATION_STYLES)[number]["id"];
