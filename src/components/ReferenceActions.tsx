import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { ChevronDown, Copy, Download, ExternalLink } from "lucide-react";
import type { ReferenceEntry } from "../lib/entry";
import { CITATION_STYLES, type CitationStyleId } from "../lib/citationStyles";
import { copyReferences, exportReferences } from "../lib/referenceActions";
import type { MessageTone } from "./MessageList";

/** Copy the selected references, as BibTeX or formatted in a citation style, or download them as a .bib file. */
export function ReferenceActions({
  entries,
  onMessage,
  onOpen,
}: {
  entries: ReferenceEntry[];
  onMessage: (text: string, tone: MessageTone) => void;
  /** Opens the reference's primary file; left out where there is none to open. */
  onOpen?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    rootRef.current
      ?.querySelector<HTMLElement>('[role="menu"] [role="menuitem"]')
      ?.focus();
    function onPointerDown(e: PointerEvent) {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    }
    window.addEventListener("pointerdown", onPointerDown, true);
    return () => window.removeEventListener("pointerdown", onPointerDown, true);
  }, [open]);

  /** The menu's keys: Escape closes it back to its button, Tab closes it, and the arrows, Home and End move between its items. */
  function onMenuKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === "Escape") {
      e.preventDefault();
      setOpen(false);
      buttonRef.current?.focus();
      return;
    }
    if (e.key === "Tab") {
      setOpen(false);
      return;
    }
    const items = [
      ...e.currentTarget.querySelectorAll<HTMLButtonElement>("button"),
    ];
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    const next =
      e.key === "ArrowDown"
        ? (at + 1) % items.length
        : e.key === "ArrowUp"
          ? (at - 1 + items.length) % items.length
          : e.key === "Home"
            ? 0
            : e.key === "End"
              ? items.length - 1
              : null;
    if (next === null) return;
    e.preventDefault();
    items[next].focus();
  }

  function copy(style: CitationStyleId | null) {
    setOpen(false);
    buttonRef.current?.focus();
    void copyReferences(entries, style, onMessage);
  }

  return (
    <div className="row xs">
      {onOpen && (
        <button type="button" className="compact" onClick={onOpen}>
          <ExternalLink size={14} aria-hidden="true" /> Open
        </button>
      )}
      <div className="rm-copy" ref={rootRef}>
        <button
          ref={buttonRef}
          type="button"
          className="compact"
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={() => setOpen((current) => !current)}
        >
          <Copy size={14} aria-hidden="true" /> Copy
          <ChevronDown size={14} aria-hidden="true" />
        </button>
        {open && (
          <div
            className="panel floating menu z-menu rm-copy-menu"
            role="menu"
            aria-label="Copy as"
            onKeyDown={onMenuKeyDown}
          >
            <CopyAsItems onCopy={copy} />
          </div>
        )}
      </div>
      <button
        type="button"
        className="compact"
        onClick={() => exportReferences(entries)}
      >
        <Download size={14} aria-hidden="true" /> Export .bib
      </button>
    </div>
  );
}

/** What references can be copied as, in this Copy menu and the list's right-click Copy as alike: BibTeX, then every citation style. */
export function CopyAsItems({
  onCopy,
}: {
  onCopy: (style: CitationStyleId | null) => void;
}) {
  return (
    <>
      <button
        type="button"
        role="menuitem"
        tabIndex={-1}
        onClick={() => onCopy(null)}
      >
        BibTeX
      </button>
      <span className="menu-separator" role="separator" />
      {CITATION_STYLES.map((style) => (
        <button
          key={style.id}
          type="button"
          role="menuitem"
          tabIndex={-1}
          onClick={() => onCopy(style.id)}
        >
          {style.label}
        </button>
      ))}
    </>
  );
}
