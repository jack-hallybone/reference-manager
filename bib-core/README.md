# bib-core

The shared core of a BibTeX-file reference library: read it, edit it without
disturbing what you did not touch, render new entries, identify papers, fetch
registrar metadata, write the file safely through the File System Access
API, and format references in the citation styles the apps share. Plain ES
modules, no build step, tested under `node --test`, and no dependencies but the
citation engine's: `csl-engine` imports bibliojson 4.0.4 and citeproc 2.4.63,
resolved from each consumer's own `node_modules`, so `index.mjs` leaves it out
and an app loads them only where it imports that module.

Consumers: lit-downloader (the browser extension, the first writer),
reference-manager (the second writer), BibCite (the Word add-in, read-only;
vendors the contract, `safe-json`, `names`, `csl-styles`, `csl-engine` and the
files in `csl/` only).

This project was written by AI. UNLICENSED.

## The canonical version and its copies

This folder is the canonical version of bib-core. Two projects keep
read-only, byte-identical copies of some of its files, with no bundler,
package install, script or automated check between them:

- lit-downloader (`literature-pdf-bibtex-downloader`) copies
  `citekey-conformance.json` to `tests/citekey-conformance.json`, and
  `bibtex-syntax.mjs`, `identity.mjs`, `latex.mjs`, `safe-json.mjs`,
  `text-safety.mjs` and `timestamp.mjs` from `src/` to its own `src/`.
- BibCite (`word-bibtex-citation-addin`) copies `citekey-conformance.json` to
  `tests/citekey-conformance.json`, `safe-json.mjs`, `names.mjs`,
  `csl-styles.mjs` and `csl-engine.mjs` from `src/` to its own `src/` as `.js`
  files of the same names, and every file in `csl/` to `public/assets/csl/`,
  from which it serves them.

Any change made to one of these files here must be copied by hand to every
project that keeps a copy of it: keeping the copies in step is the
maintainer's job, not a script's. A copy is never changed on its own; a change
can be suggested for the version here, which decides. Each of these files but
the styles and locales in `csl/` says so at its top, in the same words here
and in every copy, so the copies stay byte-identical and a plain diff shows
whether one is current.

## Conventions the file follows

| Concern | Form |
| --- | --- |
| Library | exactly one `library.bib` in the chosen folder |
| Linked file | `file = {files/<citekey>.pdf}`, relative to the library; readers also accept a bare name |
| Tags | `keywords = {phd/chapter2, methods/fmri}`: comma-separated, `/` for hierarchy; semicolons read, never written |
| Dates | `creationdate` / `modificationdate` as `2026-09-16T10:32:00` (JabRef's local form); `date-added` / `date-modified` read as fallbacks |
| Values | Unicode, with `# $ % & _ ^ ~` TeX-escaped in prose and in free-text identifiers (`volume`, `number`, `issue`, `pages`, ...), which read back by undoing exactly those escapes (`decodeTexEscapes`); refused in formatted identifiers (dates, ISBN/ISSN/ISRN, `pubstate`, `eprinttype`, `eprintclass`), except EDTF's `~` and `%`, kept raw in `date`, `origdate`, `eventdate` and `urldate`; `doi`, `url` and `eprint` verbatim, or not at all when they hold a brace, a backslash or TeX's `^^`; braces and backslashes never written from input, except a pair around a whole name in a name list, as an organisation's `{Barnes and Noble}` |
| Citekey | `surname + year + first title word`, `[A-Za-z0-9_-]`, `-a`/`-b` on collision; read as liberally as BibTeX, minus the contract's rejections |

## Modules

| Module | Owns |
| --- | --- |
| `bibtex-syntax` | brace/quote/segment primitives every reader shares |
| `bib-parse` | `parseBib` → entries with ordered fields, spans, `commented`; `indexEntries`, `indexEntry`, `isDuplicate`, `findEntry`, `entryField` |
| `bib-edit` | pure text transforms: `computeAppend`, `computeAppendAll`, `updateEntry`, `removeEntry`, `renameEntry` — each re-parses its output |
| `bib-import` | `readForeignBib`: another tool's .bib read entry by entry into records to append, naming each entry it can't read |
| `bib-render` | the write boundary: `renderEntry`, `renderFieldValue`, `safeFileReference`, `FILES_DIR`, field rules |
| `identity` | DOI normalisation, the citekey read rule (with reserved names) and write rule, `dedupeCitekey` |
| `citekey` | `makeCitekey` and its romanisation |
| `names` | name lists: `splitNames`, `familyName`, and the short author form `shortAuthors` ("Doe and Roe", "Doe et al.") |
| `keywords` | tag list parsing, formatting, hierarchy |
| `timestamp` | JabRef-form timestamps |
| `meta-edit` | the rules for values a person types into a field editor |
| `registrar` | DOI → BibTeX with selectable endpoints; `bibtexToMeta` |
| `latex` | LaTeX → Unicode for display, registrar prose and copied-in .bib files |
| `text-safety`, `safe-json` | the invisible-character rule and the bounded JSON reader |
| `fsa-store` | `FsaBibStore`: `transact(transform, hooks)` under lock/backup/verify; `saveEntry`, `readLibrary`, `libraryStamp`, `listFiles`, `fileHandle`, `importFile`, `removeFile`, `conflictCopies`, `interruptedSave` |
| `handle-store` | `createHandleStore({ dbName, key })` for persisted folder handles: `load`, and `update(transform)` in one transaction; `verifyPermission` |
| `csl-styles` | the citation styles, in menu order, with each one's label and locale (`CITATION_STYLES`) and what the Word add-in needs of it (`STYLE_DETAILS`: the stylesheet's SHA-256, its citation format, superscript, pinpoints, in-text-only types, and the author macro APA's narrative citations read with "and"); the locales (`CSL_LOCALES`) |
| `csl-engine` | BibTeX to citeproc-js, with every fix both apps need: `parseBibtex` (bibliojson's parser, and `cutShort` for an entry it read only partway), `cslItems`, `createProcessor`, `CITEPROC_HTML_TAG` |

`index.mjs` exports every module but the last two, which an app imports
directly where it formats citations.

## Citation styles

`csl/` holds the Citation Style Language project's styles and its en-US and
en-GB locales, unmodified (CC BY-SA 3.0), each pinned by its SHA-256 in
`csl-styles`; `.gitattributes` keeps their bytes as committed. Adding a style
is adding its file there and listing it in `CITATION_STYLES` and
`STYLE_DETAILS`.

## Where lit-downloader still diverges

lit-downloader predates this file's current split and keeps its own
`bib-core.mjs` (a `parseBib`/`computeAppend`/`computeAttachFile` facade over
just what its writer needs: appending an entry, or adding a PDF to one already
held without a file), `bib-render.mjs`, `fsa-store.mjs`,
`crossref.mjs`/`idb-handle.mjs` (this file's `registrar`/`handle-store`,
under lit-downloader's original names) and `meta-edit.mjs`, rather than
keeping read-only copies of this file's
`bib-parse`/`bib-edit`/`registrar`/`handle-store`. It does keep one of
`timestamp`, so each entry it appends carries a `creationdate` in this file's
form, as `computeAppend` writes here. It does not use `handle-store`'s
multi-consumer `createHandleStore` factory. This is a deliberate, accepted gap
— adopting it is a feature decision for lit-downloader, not a copy that has
fallen behind.

## Tests

reference-manager's verify runs these (its `test:bib-core`): `node --test`,
one file per module tested
(`bib-edit`, `bib-import`, `bib-parse`, `bib-render`, `citekey`, `csl-styles`,
`handle-store`, `identity`, `keywords`, `meta-edit`, `names`, `registrar`,
`safe-json`, `timestamp`),
hostile-input-focused: malformed and
boundary values, not exhaustive coverage. `bib-parse`'s own file covers its
whole-file caps (`MAX_BIB_TEXT_LEN`/`MAX_BIB_ENTRIES`/`MAX_BIB_FIELDS`), line
breaks, `%` comments, linear time on one long line and the shared-DOI message;
the rest of its ordinary parsing behaviour, like the other modules below, is
exercised indirectly through reference-manager's own app-level suite. `latex`,
`text-safety` and `fsa-store` have no tests of their own here, nor has
`csl-engine`, which needs a consumer's bibliojson and citeproc: both apps'
suites format with it.
