import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import {
  Check,
  ChevronDown,
  Download,
  ExternalLink,
  FileText,
  FolderMinus,
  FolderPlus,
  Globe,
  Pencil,
} from "lucide-react";

interface LibraryMenuProps {
  libraries: { id: string; name: string }[];
  activeId: string;
  onSwitch: (id: string) => void;
  onAdd: () => void;
  /** Rename and Remove act on the active library. */
  onRename: () => void;
  onRemove: () => void;
  /** Shows the browser's install prompt; left out, and Install as app with it, until the browser offers to install the app, and once it runs installed. */
  onInstall?: () => void;
}

/** The apps that work on the same library.bib, linked at the menu's foot. */
const WORD_ADDIN_URL =
  "https://github.com/jack-hallybone/word-bibtex-citation-addin";
const WEB_IMPORTER_URL =
  "https://github.com/jack-hallybone/literature-pdf-bibtex-downloader";

/** The items the arrow keys move between: links as well as buttons. */
const MENU_ITEM = '[role="menuitem"], [role="menuitemradio"]';

/** The sidebar's library button: the active library's name, opening a menu of every library and the actions on them. */
export function LibraryMenu({
  libraries,
  activeId,
  onSwitch,
  onAdd,
  onRename,
  onRemove,
  onInstall,
}: LibraryMenuProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const active = libraries.find((library) => library.id === activeId);

  useEffect(() => {
    if (!open) return;
    rootRef.current
      ?.querySelector<HTMLElement>('[role="menu"] [aria-checked="true"]')
      ?.focus();
    function onPointerDown(e: PointerEvent) {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    }
    window.addEventListener("pointerdown", onPointerDown, true);
    return () => window.removeEventListener("pointerdown", onPointerDown, true);
  }, [open]);

  /** Closes the menu first, so an action that opens a dialog or a picker isn't left behind it. */
  function choose(action: () => void) {
    setOpen(false);
    action();
  }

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
    const items = [...e.currentTarget.querySelectorAll<HTMLElement>(MENU_ITEM)];
    const at = items.indexOf(document.activeElement as HTMLElement);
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

  return (
    <div className="rm-library" ref={rootRef}>
      <button
        ref={buttonRef}
        type="button"
        className="compact rm-library-button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        <span className="truncate">{active?.name}</span>
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      {open && (
        <div
          className="panel floating menu z-menu rm-library-menu"
          role="menu"
          aria-label="Libraries"
          onKeyDown={onMenuKeyDown}
        >
          {libraries.map((library) => (
            <button
              key={library.id}
              type="button"
              role="menuitemradio"
              aria-checked={library.id === activeId}
              tabIndex={-1}
              onClick={() => choose(() => onSwitch(library.id))}
            >
              <Check
                size={15}
                aria-hidden="true"
                visibility={library.id === activeId ? "visible" : "hidden"}
              />
              <span className="truncate">{library.name}</span>
            </button>
          ))}
          <span className="menu-separator" role="separator" />
          <button
            type="button"
            role="menuitem"
            tabIndex={-1}
            onClick={() => choose(onAdd)}
          >
            <FolderPlus size={15} aria-hidden="true" />
            Add library…
          </button>
          <button
            type="button"
            role="menuitem"
            tabIndex={-1}
            onClick={() => choose(onRename)}
          >
            <Pencil size={15} aria-hidden="true" />
            Rename library…
          </button>
          <button
            type="button"
            role="menuitem"
            tabIndex={-1}
            onClick={() => choose(onRemove)}
          >
            <FolderMinus size={15} aria-hidden="true" />
            Remove library…
          </button>
          <span className="menu-separator" role="separator" />
          {onInstall && (
            <button
              type="button"
              role="menuitem"
              tabIndex={-1}
              onClick={() => choose(onInstall)}
            >
              <Download size={15} aria-hidden="true" />
              Install as app
            </button>
          )}
          <MenuLink href={WORD_ADDIN_URL} onOpen={() => setOpen(false)}>
            <FileText size={15} aria-hidden="true" />
            <span className="grow">Word add-in on GitHub</span>
          </MenuLink>
          <MenuLink href={WEB_IMPORTER_URL} onOpen={() => setOpen(false)}>
            <Globe size={15} aria-hidden="true" />
            <span className="grow">Web importer on GitHub</span>
          </MenuLink>
        </div>
      )}
    </div>
  );
}

/** A menu item that opens another site in a new tab, marked so by its trailing icon. */
function MenuLink({
  href,
  onOpen,
  children,
}: {
  href: string;
  onOpen: () => void;
  children: ReactNode;
}) {
  return (
    <a
      className="menu-item rm-menu-link"
      role="menuitem"
      tabIndex={-1}
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      onClick={onOpen}
    >
      {children}
      <ExternalLink size={12} aria-hidden="true" className="text-muted" />
    </a>
  );
}
