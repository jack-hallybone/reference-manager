# bibcore

The app's BibTeX core: read `library.bib`, edit it without disturbing what
you did not touch, render new entries, identify papers, fetch registrar
metadata, write the file safely through the File System Access API, and
format references in citation styles. Plain ES modules, typed for the app in
`src/lib/bibcore.ts`, and tested under `node --test` (`test/bibcore/`, run by
`npm run test:bibcore`). It has no dependencies but the citation engine's:
`csl-engine` imports bibliojson and citeproc, so `index.mjs` leaves it out and
the app loads them only where it formats citations.

It used to be shared with other projects, which kept copies of some files.
It is this app's own now: change any of it freely.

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
| `bib-edit` | pure text transforms: `computeAppend`, `computeAppendAll`, `updateEntry`, `updateEntries`, `removeEntry`, `removeEntries`, `renameEntry` — each re-parses its output |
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
| `csl-styles` | the citation styles, in menu order, with each one's label and locale (`CITATION_STYLES`) and what Word-style citing needs of it (`STYLE_DETAILS`: the stylesheet's SHA-256, its citation format, superscript, pinpoints, in-text-only types, and the author macro APA's narrative citations read with "and"); the locales (`CSL_LOCALES`) |
| `csl-engine` | BibTeX to citeproc-js, with every fix it needs: `parseBibtex` (bibliojson's parser, and `cutShort` for an entry it read only partway), `cslItems`, `createProcessor`, `CITEPROC_HTML_TAG` |

`index.mjs` exports every module but the last two, which an app imports
directly where it formats citations.

## Citation styles

`csl/` holds the Citation Style Language project's styles and its en-US and
en-GB locales, unmodified (CC BY-SA 3.0), each pinned by its SHA-256 in
`csl-styles`; `.gitattributes` keeps their bytes as committed. Adding a style
is adding its file there and listing it in `CITATION_STYLES` and
`STYLE_DETAILS`.

## Tests

`test/bibcore/`: `node --test`, one file per module tested, focused on hostile
input (malformed and boundary values) rather than exhaustive coverage; the
app's own suite exercises the rest. `latex`, `text-safety`, `fsa-store` and
`csl-engine` have no tests of their own there: the app's suite covers them.
