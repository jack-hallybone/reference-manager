// citeproc ships no types: these cover exactly the calls src/lib/citationFormat.ts and bib-core/src/csl-engine.mjs make, after the Word add-in's own (word-bibtex-citation-addin/src/types/vendor.d.ts). bibliojson ships real types.

declare module "citeproc" {
  export interface CiteprocSys {
    retrieveLocale(lang: string): string;
    /** Must not return undefined: the engine only ever asks for ids it was given. */
    retrieveItem(id: string): unknown;
  }
  export class Engine {
    constructor(sys: CiteprocSys, style: string, lang?: string);
    setOutputFormat(format: "text" | "html" | "rtf"): void;
    /** Registers the items a reference list holds, numbered in this order by a numeric style. */
    updateItems(ids: string[]): void;
    makeBibliography():
      | [
          {
            entry_ids: string[][];
            bibliography_errors: unknown[];
            [key: string]: unknown;
          },
          string[],
        ]
      | false;
  }
  const CSL: { Engine: typeof Engine; [key: string]: unknown };
  export default CSL;
}
