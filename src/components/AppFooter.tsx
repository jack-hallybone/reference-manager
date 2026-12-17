import { RELEASE_VERSION } from "../lib/releaseVersion";

/** The credit, the notices and the version, on one centred line: under the home screen's card, and at the foot of Settings. */
export function AppFooter() {
  return (
    <footer className="rm-footer row xs text-muted">
      <a
        className="rm-credit tap-target text-xs text-muted"
        href="https://jack-hallybone.github.io/"
        rel="noopener noreferrer"
        target="_blank"
      >
        Made by Jack (and the machines)
      </a>
      {/* Relative, so it resolves under the site's base path; the build writes the file into public/ (see scripts/notices.mjs). */}
      <a
        className="rm-credit tap-target text-xs text-muted"
        href="THIRD-PARTY-NOTICES.md"
        rel="noopener noreferrer"
        target="_blank"
      >
        Third-party notices
      </a>
      <span className="rm-version text-xs">{RELEASE_VERSION}</span>
    </footer>
  );
}
