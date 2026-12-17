import { useEffect, useRef, type ReactNode } from "react";
import { Download, FolderMinus, FolderPlus, Pencil, X } from "lucide-react";
import { Modal } from "./Modal";
import { AppFooter } from "./AppFooter";
import { bookmarkletHref } from "../lib/clip";
import { WORD_SOURCES_FILE } from "../lib/wordSources";

/** A library as Settings lists it. */
export interface SettingsLibrary {
  id: string;
  name: string;
  folderName: string;
}

/** The app's settings, the same whichever library is on screen: every library (added, renamed, removed here), the bookmarklet, Word, installing, a few tips, and the credits. Each action closes the dialog first (see App), so a picker or a dialog it opens isn't left behind this one. */
export function SettingsDialog({
  libraries,
  activeId,
  onAdd,
  onRename,
  onRemove,
  onInstall,
  onClose,
}: {
  libraries: SettingsLibrary[];
  /** The library on screen, marked in the list. */
  activeId?: string;
  onAdd: () => void;
  onRename: (id: string) => void;
  onRemove: (id: string) => void;
  /** Shows the browser's install prompt; left out unless the browser offers one. */
  onInstall?: () => void;
  onClose: () => void;
}) {
  return (
    <Modal onDismiss={onClose} labelledBy="rm-settings-title" size="wide">
      <div className="rm-settings stack lg">
        <div className="row xs nowrap">
          <h2 id="rm-settings-title" className="dialog-title grow">
            Settings
          </h2>
          <button
            type="button"
            className="icon-button ghost compact"
            aria-label="Close"
            onClick={onClose}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        <Section title="Libraries">
          <p className="text-sm text-muted">
            Each library is a folder of its own, with its{" "}
            <code>library.bib</code>, <code>files/</code> and{" "}
            <code>{WORD_SOURCES_FILE}</code>. Switch between them with the list
            beside the Settings button.
          </p>
          {libraries.length > 0 && (
            <ul className="rm-settings-libraries stack xxs">
              {libraries.map((library) => (
                <li key={library.id} className="row xs nowrap">
                  <span className="grow text-sm">
                    <strong>{library.name}</strong>
                    <span className="text-muted">
                      {" "}
                      · folder {library.folderName}
                    </span>
                    {library.id === activeId && (
                      <span className="text-muted"> · open now</span>
                    )}
                  </span>
                  <button
                    type="button"
                    className="icon-button ghost compact"
                    aria-label={`Rename ${library.name}`}
                    title="Rename…"
                    onClick={() => onRename(library.id)}
                  >
                    <Pencil size={14} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="icon-button ghost compact"
                    aria-label={`Remove ${library.name}`}
                    title="Remove from this app…"
                    onClick={() => onRemove(library.id)}
                  >
                    <FolderMinus size={14} aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="row xs">
            <button type="button" className="compact" onClick={onAdd}>
              <FolderPlus size={14} aria-hidden="true" /> Add library…
            </button>
          </div>
        </Section>

        <Section title="Save from the web">
          <div className="row xs nowrap">
            <BookmarkletLink />
            <span className="text-sm text-muted">
              Drag this to your bookmarks bar.
            </span>
          </div>
          <p className="text-sm text-muted">
            Click it on an article page, or on a PDF open in the browser, to add
            that reference here. It brings the PDF too where the site allows it.
          </p>
        </Section>

        <Section title="Word">
          <ul className="rm-tips text-sm">
            <li>
              Each library folder holds its own <code>library.bib</code> and a
              Word copy of it, <code>{WORD_SOURCES_FILE}</code>. The app
              rewrites that copy whenever the library changes.
            </li>
            <li>
              The copy only goes one way. Edit references here, not in Word,
              because changes made in Word aren’t read back.
            </li>
            <li>
              In Word, choose References › Manage Sources › Browse and open{" "}
              <code>{WORD_SOURCES_FILE}</code>. It shows on the left, for every
              document.
            </li>
            <li>
              Copy a source to the Current List, or cite it, to save it in the
              document. To pick up a later edit, copy it across again.
            </li>
          </ul>
        </Section>

        {onInstall && (
          <Section title="App">
            <button
              type="button"
              className="compact rm-settings-item"
              onClick={onInstall}
            >
              <Download size={14} aria-hidden="true" />
              <span className="grow">Install as app</span>
            </button>
          </Section>
        )}

        <Section title="Getting started">
          <ul className="rm-tips text-sm">
            <li>
              <strong>Add reference</strong> takes PDFs (or drop them on the
              list), a DOI, or pasted BibTeX.
            </li>
            <li>
              Type a tag like <code>phd/chapter2</code> to nest it under{" "}
              <code>phd</code>. Drag references onto a tag to tag them, and
              Ctrl-click tags to filter by several at once.
            </li>
            <li>
              Double-click a reference, or press Enter, to open its PDF.
              Right-click for Copy and Export.
            </li>
            <li>
              Everything lives in your folder as <code>library.bib</code> and{" "}
              <code>files/</code>, plain files that LaTeX, JabRef or any other
              BibTeX tool can read too.
            </li>
            <li>
              To share a library, keep its folder in a synced folder such as
              OneDrive or Dropbox. Changes saved by others, or made to{" "}
              <code>library.bib</code> by hand, show here within a few seconds.
              If two people save at once and the sync makes a conflict copy, the
              app stops saving until it&rsquo;s merged.
            </li>
          </ul>
        </Section>

        <AppFooter />
      </div>
    </Modal>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="stack xs">
      <h3 className="text-xs text-label text-muted">{title}</h3>
      {children}
    </section>
  );
}

/** The bookmarklet, as a link to drag to the bookmarks bar. Its javascript: address is set on the element directly: React refuses to render one, rightly for any address that came from data, but this one is the app's own code. A click here does nothing, since it's meant to be dragged. */
function BookmarkletLink() {
  const ref = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    ref.current?.setAttribute(
      "href",
      bookmarkletHref(new URL(import.meta.env.BASE_URL, location.href).href),
    );
  }, []);
  return (
    <a
      ref={ref}
      className="button-look rm-bookmarklet"
      onClick={(e) => e.preventDefault()}
      title="Drag to your bookmarks bar"
    >
      Save to Reference Manager
    </a>
  );
}
