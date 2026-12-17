# reference-manager

Live site: <https://jack-hallybone.github.io/reference-manager/>

A lightweight reference management tool which uses a .bib file as its data and source of truth.

This app needs Chrome or Edge on a computer: it opens your library's folder through the File System Access API, which Firefox, Safari and phones don't have.

This project was written by AI.

## Privacy

Your library stays in the folder you choose; nothing is uploaded, and the app keeps no account, analytics or tracking. The one exception is looking a reference up by its DOI: when you add by DOI, refresh a reference from its DOI, or add a page or PDF that names one, the app sends that DOI to doi.org, Crossref (api.crossref.org) and DataCite (api.datacite.org) to fetch its details. Those services see the DOI and your IP address, as with any web request; the app sends them nothing else, not even which page it was asked from.

## Hosting

Browsers treat every project published at jack-hallybone.github.io as one site, so any page there could reach the folders a user has allowed this app to open. Publish only trusted code at that address, or give this app an address of its own.

## Licence

UNLICENSED — all rights reserved, with one exception that section 4 of the LGPL-3.0 requires for the bundled bibliojson: you may modify this app and rebuild it from this repository to combine it with a modified version of bibliojson, use what you rebuild, and reverse-engineer this app to debug such modifications; nothing else is granted, and this is not an open-source licence. Third-party notices are generated at build time (`scripts/notices.mjs`) and shipped with the app as `THIRD-PARTY-NOTICES.md`, so the repository keeps no copy; `licenses/` holds only the licence texts the citation engine's notices refer to and no package ships.
