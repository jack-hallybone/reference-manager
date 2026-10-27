import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  Paperclip,
  RefreshCw,
  Trash2,
} from "lucide-react";
import type { ReferenceEntry } from "../lib/entry";
import type { Library } from "../lib/library";
import {
  copyReferences,
  exportReferences,
  pickAndAttachFile,
  referencesLabel,
  refreshReferenceFromDoi,
} from "../lib/referenceActions";
import type { MessageTone } from "./MessageList";
import { CopyAsItems } from "./ReferenceActions";

interface ReferenceContextMenuProps {
  /** What it acts on: the selection, which a right-click on a row outside it has just replaced with that row. */
  entries: ReferenceEntry[];
  library: Library;
  /** Where it was asked for, the pointer or the row's corner, before it is moved in to stay inside the viewport. */
  x: number;
  y: number;
  /** The row it opened from: Escape, Tab and every item give focus back to it, and a scroll that moves it closes the menu. */
  anchor: HTMLElement;
  onMessage: (text: string, tone: MessageTone) => void;
  /** Opens the reference's primary file, as a double-click on its row does. */
  onOpenFile: (entry: ReferenceEntry) => void;
  /** Asks to delete `entries`, which DeleteReferencesDialog confirms. */
  onDelete: () => void;
  onClose: () => void;
}

/** How far inside the viewport's edges a menu is kept, as in the PDF annotator. */
const VIEWPORT_MARGIN = 8;

/** The items the arrow keys move between: a disabled one is skipped, as in the PDF annotator's menus. */
const ENABLED_ITEM = '[role="menuitem"]:not(:disabled)';

/** The reference list's right-click menu: the detail panel's actions on the selected references, with Copy as opening a submenu of the panel's own Copy menu. */
export function ReferenceContextMenu({
  entries,
  library,
  x,
  y,
  anchor,
  onMessage,
  onOpenFile,
  onDelete,
  onClose,
}: ReferenceContextMenuProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const submenuRef = useRef<HTMLDivElement>(null);
  const submenuId = useId();
  // Open, and whether to move focus into it: opened by a hover, it leaves focus where it is.
  const [submenu, setSubmenu] = useState<{ focus: boolean } | null>(null);
  const one = entries.length === 1 ? entries[0] : null;

  // Placed before the first paint, at its measured size, so it never shows past the viewport's edge.
  useLayoutEffect(() => {
    const menu = menuRef.current;
    if (!menu) return;
    const { width, height } = menu.getBoundingClientRect();
    const at = clampMenuPosition(x, y, width, height);
    menu.style.left = `${at.x}px`;
    menu.style.top = `${at.y}px`;
    menu.querySelector<HTMLElement>(ENABLED_ITEM)?.focus();
  }, [x, y]);

  // Beside the menu with its first item level with Copy as: to the right, or to the left where the right has no room.
  useLayoutEffect(() => {
    const sub = submenuRef.current;
    const menu = menuRef.current;
    const trigger = triggerRef.current;
    if (!submenu || !sub || !menu || !trigger) return;
    const parent = menu.getBoundingClientRect();
    const { top, width, height } = sub.getBoundingClientRect();
    const firstTop =
      sub.querySelector(ENABLED_ITEM)?.getBoundingClientRect().top ?? top;
    const roomRight =
      parent.right + width + VIEWPORT_MARGIN <= window.innerWidth;
    const at = clampMenuPosition(
      roomRight ? parent.right : parent.left - width,
      trigger.getBoundingClientRect().top - (firstTop - top),
      width,
      height,
    );
    sub.style.left = `${at.x}px`;
    sub.style.top = `${at.y}px`;
    if (submenu.focus) sub.querySelector<HTMLElement>(ENABLED_ITEM)?.focus();
  }, [submenu]);

  useEffect(() => {
    function onPointerDown(e: PointerEvent) {
      if (!(e.target instanceof Node && rootRef.current?.contains(e.target)))
        onClose();
    }
    // Only a scroll that moves the row, the list's own: one in the detail panel leaves the menu beside its row.
    function onScroll(e: Event) {
      if (e.target instanceof Node && e.target.contains(anchor)) onClose();
    }
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onClose);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onClose);
    };
  }, [anchor, onClose]);

  /** Closes the menu with focus back on its row. */
  function close() {
    if (anchor.isConnected) anchor.focus();
    onClose();
  }

  /** Closes the menu first, so an action that opens a dialog or a picker isn't left behind it. */
  function choose(action: () => void) {
    close();
    action();
  }

  function closeSubmenu() {
    // Focus in it would go with it, to nowhere.
    if (submenuRef.current?.contains(document.activeElement))
      triggerRef.current?.focus();
    setSubmenu(null);
  }

  function onMenuKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === "Escape") {
      e.preventDefault();
      close();
    } else if (e.key === "Tab") {
      // Not prevented: Tab carries on from the row, as if the menu had never opened.
      close();
    } else if (e.key === "ArrowRight" && e.target === triggerRef.current) {
      e.preventDefault();
      setSubmenu({ focus: true });
    } else if (moveMenuFocus(e) && submenu) {
      closeSubmenu();
    }
  }

  function onSubmenuKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === "Escape" || e.key === "ArrowLeft") {
      e.preventDefault();
      closeSubmenu();
    } else if (e.key === "Tab") {
      close();
    } else {
      moveMenuFocus(e);
    }
  }

  // As in a desktop menu, hovering Copy as opens its submenu, and hovering any other item closes it.
  function onMenuPointerOver(e: ReactPointerEvent<HTMLDivElement>) {
    const item = (e.target as Element).closest('[role="menuitem"]');
    if (item === triggerRef.current) {
      setSubmenu((current) => current ?? { focus: false });
    } else if (item && submenu) {
      closeSubmenu();
    }
  }

  return (
    <div ref={rootRef} onContextMenu={(e) => e.preventDefault()}>
      <div
        ref={menuRef}
        className="panel floating menu z-menu rm-context-menu"
        role="menu"
        aria-label={`Actions for ${referencesLabel(entries)}`}
        onKeyDown={onMenuKeyDown}
        onPointerOver={onMenuPointerOver}
      >
        {one && (
          <button
            type="button"
            role="menuitem"
            tabIndex={-1}
            disabled={!one.file}
            onClick={() => choose(() => onOpenFile(one))}
          >
            <ExternalLink size={15} aria-hidden="true" />
            Open file
          </button>
        )}
        <button
          ref={triggerRef}
          type="button"
          role="menuitem"
          tabIndex={-1}
          aria-haspopup="menu"
          aria-expanded={submenu !== null}
          aria-controls={submenu ? submenuId : undefined}
          onClick={() => setSubmenu({ focus: true })}
        >
          <Copy size={15} aria-hidden="true" />
          <span className="grow">Copy as</span>
          <ChevronRight size={15} aria-hidden="true" />
        </button>
        <button
          type="button"
          role="menuitem"
          tabIndex={-1}
          onClick={() => choose(() => exportReferences(entries))}
        >
          <Download size={15} aria-hidden="true" />
          Export .bib
        </button>
        <span className="menu-separator" role="separator" />
        {one && (
          <>
            <button
              type="button"
              role="menuitem"
              tabIndex={-1}
              onClick={() =>
                choose(
                  () => void pickAndAttachFile(library, one.citekey, onMessage),
                )
              }
            >
              <Paperclip size={15} aria-hidden="true" />
              Attach a file…
            </button>
            {one.doi && (
              <button
                type="button"
                role="menuitem"
                tabIndex={-1}
                onClick={() =>
                  choose(
                    () =>
                      void refreshReferenceFromDoi(
                        library,
                        one.citekey,
                        onMessage,
                      ),
                  )
                }
              >
                <RefreshCw size={15} aria-hidden="true" />
                Refresh from DOI
              </button>
            )}
            <span className="menu-separator" role="separator" />
          </>
        )}
        <button
          type="button"
          role="menuitem"
          tabIndex={-1}
          onClick={() => choose(onDelete)}
        >
          <Trash2 size={15} aria-hidden="true" />
          {one ? "Delete…" : `Delete ${entries.length} references…`}
        </button>
      </div>
      {submenu && (
        <div
          ref={submenuRef}
          id={submenuId}
          className="panel floating menu z-menu rm-context-menu"
          role="menu"
          aria-label="Copy as"
          onKeyDown={onSubmenuKeyDown}
        >
          <CopyAsItems
            onCopy={(style) =>
              choose(() => void copyReferences(entries, style, onMessage))
            }
          />
        </div>
      )}
    </div>
  );
}

/** Down, Up, Home and End move focus between the menu's enabled items, wrapping at either end; says whether the key was one of them. */
function moveMenuFocus(e: KeyboardEvent<HTMLElement>): boolean {
  if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return false;
  const items = [
    ...e.currentTarget.querySelectorAll<HTMLElement>(ENABLED_ITEM),
  ];
  if (!items.length) return false;
  e.preventDefault();
  const at = items.indexOf(document.activeElement as HTMLElement);
  const next =
    e.key === "Home"
      ? 0
      : e.key === "End"
        ? items.length - 1
        : e.key === "ArrowDown"
          ? (at + 1) % items.length
          : at <= 0
            ? items.length - 1
            : at - 1;
  items[next].focus();
  return true;
}

/** `x`, `y` moved in just far enough that a `width` × `height` menu keeps VIEWPORT_MARGIN clear of the viewport's edges, as the PDF annotator's clampMenuPosition does. */
function clampMenuPosition(
  x: number,
  y: number,
  width: number,
  height: number,
) {
  return {
    x: Math.max(
      VIEWPORT_MARGIN,
      Math.min(x, window.innerWidth - width - VIEWPORT_MARGIN),
    ),
    y: Math.max(
      VIEWPORT_MARGIN,
      Math.min(y, window.innerHeight - height - VIEWPORT_MARGIN),
    ),
  };
}
