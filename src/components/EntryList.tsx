import {
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from "react";
import {
  ChevronDown,
  ChevronUp,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  Search,
  X,
} from "lucide-react";
import {
  CITEKEY_DRAG_TYPE,
  shortAuthor,
  sortKeyText,
  type ReferenceEntry,
  type SortKey,
} from "../lib/entry";
import { useResizableWidths } from "../lib/useResizableWidths";
import { useRowWindow } from "../lib/useRowWindow";

/** How a click changes the selection: plain replaces it, Ctrl/Cmd toggles the row, Shift selects a range. */
export type SelectMode = "replace" | "toggle" | "range";

interface EntryListProps {
  entries: ReferenceEntry[];
  /** The library's unfiltered size, so an empty `entries` can say "nothing imported yet" instead of "No references match" when nothing was filtered out. */
  totalCount: number;
  selectedCitekeys: ReadonlySet<string>;
  sortKey: SortKey;
  sortAscending: boolean;
  onSelect: (citekey: string, mode: SelectMode) => void;
  onOpen: (citekey: string) => void;
  /** A right-click on a row, or Shift+F10 or the ContextMenu key on a focused one: the menu opens at `x`, `y` and gives focus back to `row`. */
  onContextMenu: (
    citekey: string,
    x: number,
    y: number,
    row: HTMLElement,
  ) => void;
  onSort: (key: SortKey) => void;
  /** Files dropped anywhere on the list open the import dialog with them preloaded. */
  onDropFile: (files: File[]) => void;
  /** This panel's own search box and "Add reference" trigger. */
  search: string;
  onSearchChange: (value: string) => void;
  onAddReference: () => void;
  /** Whether the tag sidebar and the detail panel are hidden, and the buttons at either end of this pane's header that hide and show them. */
  sidebarHidden: boolean;
  detailHidden: boolean;
  onToggleSidebar: () => void;
  onToggleDetail: () => void;
}

function selectModeOf(e: {
  shiftKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
}): SelectMode {
  if (e.shiftKey) return "range";
  if (e.ctrlKey || e.metaKey) return "toggle";
  return "replace";
}

const COLUMNS: { key: SortKey; label: string }[] = [
  { key: "author", label: "Author" },
  { key: "title", label: "Title" },
  { key: "year", label: "Year" },
  { key: "added", label: "Added" },
  { key: "updated", label: "Updated" },
];

const DEFAULT_COLUMN_WIDTHS: Record<SortKey, number> = {
  author: 168,
  // With the others, the five defaults fit the list pane of a 1400px-wide window, with room for a classic scrollbar beside them.
  title: 208,
  year: 56,
  // Wide enough for "2026-09-16 10:32" (see formatTimestamp) at the row's own text size.
  added: 128,
  updated: 128,
};

// Letters and digits jump by whichever column the list is sorted on: M to the authors under M, 19 to the 1900s, 202610 to October 2026 in Added or Updated.
const TYPEAHEAD_CHAR = /^[a-z0-9]$/i;
const TYPEAHEAD_RESET_MS = 900;

export function EntryList({
  entries,
  totalCount,
  selectedCitekeys,
  sortKey,
  sortAscending,
  onSelect,
  onOpen,
  onContextMenu,
  onSort,
  onDropFile,
  search,
  onSearchChange,
  onAddReference,
  sidebarHidden,
  detailHidden,
  onToggleSidebar,
  onToggleDetail,
}: EntryListProps) {
  const [dragActive, setDragActive] = useState(false);
  const { widths, handleProps } = useResizableWidths(DEFAULT_COLUMN_WIDTHS, {
    min: 48,
    max: 480,
  });
  const itemRefs = useRef(new Map<string, HTMLLIElement>());
  // Only the rows on screen are drawn (see useRowWindow).
  const {
    scrollerRef,
    listRef,
    start,
    end,
    paddingTop,
    paddingBottom,
    reveal,
  } = useRowWindow(entries.length);
  const drawn = entries.slice(start, end);
  // The row Tab lands on, among those drawn: the last one focused, else the first selected row, else the first row. Every other row is reached with the arrow keys, so the list is one tab stop however long it is (the listbox pattern's roving tabindex).
  const [focusedCitekey, setFocusedCitekey] = useState<string | null>(null);
  const tabStopCitekey =
    drawn.find((entry) => entry.citekey === focusedCitekey)?.citekey ??
    drawn.find((entry) => selectedCitekeys.has(entry.citekey))?.citekey ??
    drawn[0]?.citekey;
  // A row to focus once it's drawn: the arrow keys and typeahead can reach one that's scrolled out of the window.
  const pendingFocus = useRef<string | null>(null);
  useLayoutEffect(() => {
    const citekey = pendingFocus.current;
    const row = citekey && itemRefs.current.get(citekey);
    if (!row) return;
    pendingFocus.current = null;
    row.focus();
    row.scrollIntoView({ block: "nearest" });
  });
  // A short-lived buffer of what's been typed so far, e.g. "fie" -> "Field"; resets after TYPEAHEAD_RESET_MS of no further input.
  const typeahead = useRef({ buffer: "", timer: 0 });

  const gridStyle = {
    "--rm-col-author": `${widths.author}px`,
    "--rm-col-title": `${widths.title}px`,
    "--rm-col-year": `${widths.year}px`,
    "--rm-col-added": `${widths.added}px`,
    "--rm-col-updated": `${widths.updated}px`,
  } as CSSProperties;

  /** Up, Down, Home and End move to a row and select it, as a click would; with Shift they extend the selection from the anchor, as a Shift-click does. */
  function handleArrowKey(e: KeyboardEvent<HTMLLIElement>, index: number) {
    const target =
      e.key === "ArrowDown"
        ? Math.min(index + 1, entries.length - 1)
        : e.key === "ArrowUp"
          ? Math.max(index - 1, 0)
          : e.key === "Home"
            ? 0
            : entries.length - 1;
    e.preventDefault();
    const citekey = entries[target].citekey;
    onSelect(citekey, e.shiftKey ? "range" : "replace");
    focusRow(target);
  }

  /** Focuses row `index` and scrolls it into view, drawing it first if it's outside the window. */
  function focusRow(index: number) {
    const citekey = entries[index].citekey;
    pendingFocus.current = citekey;
    if (!reveal(index)) return;
    pendingFocus.current = null;
    const row = itemRefs.current.get(citekey);
    row?.focus();
    row?.scrollIntoView({ block: "nearest" });
  }

  function handleTypeahead(e: KeyboardEvent<HTMLUListElement>) {
    if (!TYPEAHEAD_CHAR.test(e.key) || e.ctrlKey || e.metaKey || e.altKey)
      return;
    const state = typeahead.current;
    window.clearTimeout(state.timer);
    state.buffer += e.key.toLowerCase();
    state.timer = window.setTimeout(() => {
      state.buffer = "";
    }, TYPEAHEAD_RESET_MS);
    const index = entries.findIndex((entry) =>
      sortKeyText(entry, sortKey).startsWith(state.buffer),
    );
    if (index === -1) return;
    onSelect(entries[index].citekey, "replace");
    focusRow(index);
  }

  return (
    <div
      className={`rm-list-region panel raised${dragActive ? " rm-drop-target" : ""}`}
      style={gridStyle}
      onDragOver={(e) => {
        // Only an OS file drag is this region's own drop target; an entry dragged onto a sidebar tag passes through here too but shouldn't light up the whole list.
        if (!e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        setDragActive(true);
      }}
      onDragLeave={() => setDragActive(false)}
      onDrop={(e) => {
        const files = Array.from(e.dataTransfer.files);
        if (!files.length) return;
        e.preventDefault();
        setDragActive(false);
        onDropFile(files);
      }}
    >
      <div className="rm-pane-header">
        <button
          type="button"
          className="icon-button ghost sm"
          aria-label={sidebarHidden ? "Show tags" : "Hide tags"}
          title={sidebarHidden ? "Show tags" : "Hide tags"}
          aria-pressed={!sidebarHidden}
          onClick={onToggleSidebar}
        >
          {sidebarHidden ? (
            <PanelLeftOpen size={16} aria-hidden="true" />
          ) : (
            <PanelLeftClose size={16} aria-hidden="true" />
          )}
        </button>
        <div className="input-shell grow" style={{ maxWidth: "24rem" }}>
          <Search size={14} aria-hidden="true" style={{ flexShrink: 0 }} />
          <input
            type="text"
            placeholder="Search by author, year, title…"
            aria-label="Search references"
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
          />
          {search && (
            <button
              type="button"
              className="icon-button ghost xs"
              aria-label="Clear search"
              style={{ marginInlineEnd: "0.25em", flexShrink: 0 }}
              onClick={() => onSearchChange("")}
            >
              <X size={12} />
            </button>
          )}
        </div>
        <button
          type="button"
          className="primary compact"
          aria-label="Add reference"
          title="Add reference"
          onClick={onAddReference}
        >
          <Plus size={14} aria-hidden="true" />{" "}
          <span className="rm-add-label">Add reference</span>
        </button>
        <span className="grow" />
        <button
          type="button"
          className="icon-button ghost sm"
          aria-label={detailHidden ? "Show details" : "Hide details"}
          title={detailHidden ? "Show details" : "Hide details"}
          aria-pressed={!detailHidden}
          onClick={onToggleDetail}
        >
          {detailHidden ? (
            <PanelRightOpen size={16} aria-hidden="true" />
          ) : (
            <PanelRightClose size={16} aria-hidden="true" />
          )}
        </button>
      </div>
      {/* One scroller for the column labels and the rows, so a list wider than its pane scrolls sideways as one piece. */}
      <div className="rm-list-scroll" ref={scrollerRef}>
        <div className="rm-list-header rm-row-grid text-muted text-xs text-label">
          {COLUMNS.map((column) => (
            <div key={column.key} className="rm-col-header">
              <button
                type="button"
                // The chevron is only a picture, so the sort order is also said in words.
                aria-label={
                  sortKey === column.key
                    ? `${column.label}, sorted ${sortAscending ? "ascending" : "descending"}`
                    : undefined
                }
                onClick={() => onSort(column.key)}
              >
                {column.label}
                {sortKey === column.key &&
                  (sortAscending ? (
                    <ChevronUp size={12} aria-hidden="true" />
                  ) : (
                    <ChevronDown size={12} aria-hidden="true" />
                  ))}
              </button>
              <span
                className="rm-col-resizer"
                {...handleProps(column.key, `Resize ${column.label} column`)}
                onClick={(e) => e.stopPropagation()}
              />
            </div>
          ))}
        </div>
        {entries.length === 0 ? (
          // A status message, not a listbox option: it never had a role="option" of its own, so a bare <li> here rendered with a default bullet marker instead of the row styling that otherwise suppresses one.
          <p
            className="text-muted text-sm"
            role="status"
            style={{ padding: "var(--theme-space-md) var(--theme-space-sm)" }}
          >
            {totalCount === 0
              ? "No references yet. Add a reference to get started."
              : "No references match."}
          </p>
        ) : (
          <ul
            className="list rm-list-rows"
            role="listbox"
            aria-label="References"
            aria-multiselectable="true"
            onKeyDown={handleTypeahead}
            ref={listRef}
            style={{
              paddingBlockStart: paddingTop,
              paddingBlockEnd: paddingBottom,
            }}
          >
            {drawn.map((entry, drawnIndex) => {
              const index = start + drawnIndex;
              return (
                <li
                  key={entry.citekey}
                  ref={(el) => {
                    if (el) itemRefs.current.set(entry.citekey, el);
                    else itemRefs.current.delete(entry.citekey);
                  }}
                  role="option"
                  aria-selected={selectedCitekeys.has(entry.citekey)}
                  // Undrawn rows aren't in the page, so each says where it sits in the whole list.
                  aria-posinset={index + 1}
                  aria-setsize={entries.length}
                  tabIndex={entry.citekey === tabStopCitekey ? 0 : -1}
                  onFocus={() => setFocusedCitekey(entry.citekey)}
                  draggable
                  className="list-item rm-row-grid"
                  onClick={(e) => onSelect(entry.citekey, selectModeOf(e))}
                  onDoubleClick={() => onOpen(entry.citekey)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    onContextMenu(
                      entry.citekey,
                      e.clientX,
                      e.clientY,
                      e.currentTarget,
                    );
                  }}
                  onDragStart={(e) => {
                    // A row in a multi-selection carries the whole selection; any other row carries itself.
                    const keys =
                      selectedCitekeys.size > 1 &&
                      selectedCitekeys.has(entry.citekey)
                        ? [...selectedCitekeys]
                        : [entry.citekey];
                    e.dataTransfer.setData(
                      CITEKEY_DRAG_TYPE,
                      JSON.stringify(keys),
                    );
                    e.dataTransfer.effectAllowed = "copy";
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") onOpen(entry.citekey);
                    else if (
                      ["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key) &&
                      !e.ctrlKey &&
                      !e.metaKey &&
                      !e.altKey
                    )
                      handleArrowKey(e, index);
                    else if (e.key === " ") {
                      e.preventDefault();
                      onSelect(entry.citekey, selectModeOf(e));
                    } else if (
                      e.key === "ContextMenu" ||
                      (e.key === "F10" && e.shiftKey)
                    ) {
                      // Prevented, so the browser doesn't open a second menu of its own; this one opens under the row.
                      e.preventDefault();
                      const { left, bottom } =
                        e.currentTarget.getBoundingClientRect();
                      onContextMenu(
                        entry.citekey,
                        left,
                        bottom,
                        e.currentTarget,
                      );
                    }
                  }}
                >
                  <span
                    className="text-sm truncate"
                    title={entry.author ?? undefined}
                  >
                    {shortAuthor(entry) || (
                      <span className="rm-missing">No author</span>
                    )}
                  </span>
                  <span
                    className="text-sm truncate"
                    title={entry.title ?? undefined}
                  >
                    {entry.title ?? (
                      <span className="rm-missing">
                        Untitled · @{entry.citekey}
                      </span>
                    )}
                  </span>
                  <span
                    className="text-sm truncate"
                    title={entry.year ?? undefined}
                  >
                    {entry.year ?? "—"}
                  </span>
                  <span
                    className="text-sm truncate"
                    title={fullTimestamp(entry.added)}
                  >
                    {formatTimestamp(entry.added)}
                  </span>
                  <span
                    className="text-sm truncate"
                    title={fullTimestamp(entry.updated)}
                  >
                    {formatTimestamp(entry.updated)}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}

/** "2026-09-16 10:32" — bibcore stores a full local timestamp, not just a date, and added/updated must show it rather than silently dropping it. */
function formatTimestamp(timestamp: string | null): string {
  if (!timestamp) return "—";
  const [date, time] = timestamp.split("T");
  return time ? `${date} ${time.slice(0, 5)}` : date;
}

/** The exact stored timestamp (with seconds), for the Added/Updated tooltip — formatTimestamp shortens the cell itself, so the tooltip is where the rest of it still shows. */
function fullTimestamp(timestamp: string | null): string | undefined {
  return timestamp ? timestamp.replace("T", " ") : undefined;
}
