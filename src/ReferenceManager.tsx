import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { useLibrary } from "./lib/useLibrary";
import { allTags, buildTagTree, untaggedCount } from "./lib/tags";
import { sortEntries, type SortKey } from "./lib/entry";
import {
  matchesSelection,
  searchFilter,
  type Selection,
} from "./lib/selection";
import { describeError } from "./lib/errors";
import type { ReceivedClip } from "./lib/clip";
import { deleteReferences } from "./lib/referenceActions";
import { useResizableWidths } from "./lib/useResizableWidths";
import { usePaneVisibility } from "./lib/usePaneVisibility";
import type { FileHandleLike, FsaBibStore } from "./lib/bibcore";
import type { ReferenceEntry } from "./lib/entry";
import { Sidebar } from "./components/Sidebar";
import { StatusLayout } from "./components/StatusLayout";
import { EntryList, type SelectMode } from "./components/EntryList";
import { DetailPanel } from "./components/DetailPanel";
import { ImportDialog, type ImportTargets } from "./components/ImportDialog";
import { IntegrityDialog } from "./components/IntegrityDialog";
import { ReferenceContextMenu } from "./components/ReferenceContextMenu";
import { DeleteReferencesDialog } from "./components/DeleteReferencesDialog";
import {
  MessageList,
  type Message,
  type MessageTone,
} from "./components/MessageList";

export interface ReferenceManagerProps {
  /** The library's storage; the caller builds it and owns its lifetime. */
  store: FsaBibStore;
  /** Called to open the reference's file at `path` (App's openLibraryFile, which never makes a copy). A string it resolves to is shown as a warning, giving the path of a file it couldn't open; a rejection is shown as the reason it couldn't. */
  onOpen: (
    entry: ReferenceEntry,
    file: FileHandleLike,
    path: string,
  ) => void | Promise<string | void>;
  /** The library button, at the top of the sidebar on every screen (see LibrarySwitcher). */
  libraryMenu?: ReactNode;
  /** The folder behind `store` no longer resolves; retrying the same handle can't recover, so this is the cue to let the person pick again. Omit to just show the message with no way back. */
  onFolderMissing?: () => void;
  /** Names this library for what the app remembers per library, such as which tags are collapsed. */
  libraryId?: string;
  /** A page's reference the bookmarklet sent (see clip.ts): Add a reference opens on it once the library has loaded, then `onClipTaken` is called. */
  clip?: ReceivedClip | null;
  onClipTaken?: () => void;
  /** The clip's reference was added, to this library or another. */
  onClipAdded?: () => void;
  /** This is the tab the bookmarklet opened: it shows only Add a reference, not the library behind it, since the tab closes once the reference is added. */
  clipOnly?: boolean;
  /** The other libraries an import can go into, and how to open one; without it, imports go into this library. */
  importTargets?: Omit<ImportTargets, "activeId">;
}

/** The reference manager: a folder's library.bib as a browsable, taggable, editable list. */
export function ReferenceManager({
  store,
  onOpen,
  libraryMenu,
  onFolderMissing,
  libraryId,
  clip,
  onClipTaken,
  onClipAdded,
  clipOnly = false,
  importTargets,
}: ReferenceManagerProps) {
  const {
    library,
    status,
    entries,
    issues,
    blocking,
    error,
    wordSourcesError,
  } = useLibrary(store);

  const [selection, setSelection] = useState<Selection>({ kind: "all" });
  const [search, setSearch] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("author");
  const [sortAscending, setSortAscending] = useState(true);
  const [selectedCitekeys, setSelectedCitekeys] = useState<Set<string>>(
    () => new Set(),
  );
  // Where a Shift-click range starts: the row last clicked without Shift.
  const [anchorCitekey, setAnchorCitekey] = useState<string | null>(null);
  /** In the bookmarklet's tab: what became of the clip, once its dialog has closed; "full" once the person asked for the library itself. */
  const [clipOutcome, setClipOutcome] = useState<
    null | "added" | "cancelled" | "full"
  >(null);
  const [importState, setImportState] = useState<{
    open: boolean;
    files: File[] | null;
    clip?: ReceivedClip;
  }>({
    open: false,
    files: null,
  });
  const [issuesOpen, setIssuesOpen] = useState(false);
  // The list's right-click menu: what it acts on, where it opened, and the row it opened from.
  const [contextMenu, setContextMenu] = useState<{
    citekeys: string[];
    x: number;
    y: number;
    row: HTMLElement;
  } | null>(null);
  const closeContextMenu = useCallback(() => setContextMenu(null), []);
  // The references a Delete, in the detail panel or the list's menu, is asking to confirm.
  const [deleting, setDeleting] = useState<{
    citekeys: string[];
    busy: boolean;
  } | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const nextMessageId = useRef(0);
  // Cleared with the app, so a toast's timer can't fire once it's gone.
  const toastTimers = useRef(new Set<number>());
  useEffect(() => {
    const timers = toastTimers.current;
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, []);
  const { widths: paneWidths, handleProps: paneHandleProps } =
    useResizableWidths({ sidebar: 240, detail: 352 }, { min: 160, max: 560 });

  const panes = usePaneVisibility();

  const pushMessage = useCallback((text: string, tone: MessageTone) => {
    const id = nextMessageId.current++;
    setMessages((current) => [{ id, text, tone }, ...current].slice(0, 4));
    // A success toast floats and clears itself (see MessageList); a warning/danger one is left for a person to dismiss.
    if (tone === "success") {
      const timer = window.setTimeout(() => {
        toastTimers.current.delete(timer);
        setMessages((current) => current.filter((m) => m.id !== id));
      }, 3500);
      toastTimers.current.add(timer);
    }
  }, []);
  const dismissMessage = useCallback((id: number) => {
    setMessages((current) => current.filter((message) => message.id !== id));
  }, []);

  // A clip opens Add a reference once there's a library to add it to.
  const takenClip = useRef<ReceivedClip | null>(null);
  useEffect(() => {
    // Once only, even if a reload passes through another status and back.
    if (!clip || status !== "ready" || takenClip.current === clip) return;
    takenClip.current = clip;
    // Handing an outside event (the bookmarklet's message) to the dialog, once.
    setImportState({ open: true, files: null, clip });
    onClipTaken?.();
  }, [clip, status, onClipTaken]);

  // Said once each time it starts failing, not on every reload while it still does.
  useEffect(() => {
    if (wordSourcesError) pushMessage(wordSourcesError, "warning");
  }, [wordSourcesError, pushMessage]);

  const tagTree = useMemo(() => buildTagTree(entries), [entries]);
  const untagged = useMemo(() => untaggedCount(entries), [entries]);
  const knownTags = useMemo(() => allTags(entries), [entries]);

  // Sorted apart from the filter, so typing a search or picking a tag filters the sorted list without sorting it again.
  const sortedEntries = useMemo(
    () => sortEntries(entries, sortKey, sortAscending),
    [entries, sortKey, sortAscending],
  );
  const visibleEntries = useMemo(() => {
    const matches = searchFilter(search);
    return sortedEntries.filter(
      (e) => matchesSelection(e, selection) && matches(e),
    );
  }, [sortedEntries, selection, search]);

  // From all entries, not just visible ones: a row a search hides stays selected.
  const selectedEntries = entries.filter((e) =>
    selectedCitekeys.has(e.citekey),
  );
  // In library order, as selectedEntries are, so the menu copies and exports exactly what the detail panel would.
  const menuEntries = contextMenu
    ? entriesNamed(entries, contextMenu.citekeys)
    : [];
  const deletingEntries = deleting
    ? entriesNamed(entries, deleting.citekeys)
    : [];

  function handleSort(key: SortKey) {
    if (key === sortKey) setSortAscending((asc) => !asc);
    else {
      setSortKey(key);
      setSortAscending(true);
    }
  }

  /** Ctrl/Cmd-click toggles a row, Shift-click selects the visible range from the anchor, and a plain click selects just this row. */
  function handleSelect(citekey: string, mode: SelectMode) {
    if (mode === "replace") {
      setSelectedCitekeys(new Set([citekey]));
      setAnchorCitekey(citekey);
      return;
    }
    if (mode === "toggle") {
      setSelectedCitekeys((current) => {
        const next = new Set(current);
        if (next.has(citekey)) next.delete(citekey);
        else next.add(citekey);
        return next;
      });
      setAnchorCitekey(citekey);
      return;
    }
    const order = visibleEntries.map((e) => e.citekey);
    const from = order.indexOf(anchorCitekey ?? citekey);
    const to = order.indexOf(citekey);
    if (from === -1 || to === -1) {
      setSelectedCitekeys(new Set([citekey]));
      setAnchorCitekey(citekey);
      return;
    }
    const [lo, hi] = from < to ? [from, to] : [to, from];
    setSelectedCitekeys(new Set(order.slice(lo, hi + 1)));
    // The anchor itself doesn't move on a range select, so a further Shift-click keeps extending (or shrinking) from the same start.
  }

  /** A row outside the selection becomes the selection, as a plain click would make it; one inside it keeps the whole selection, which the menu then acts on. */
  function openContextMenu(
    citekey: string,
    x: number,
    y: number,
    row: HTMLElement,
  ) {
    const inSelection = selectedCitekeys.has(citekey);
    if (!inSelection) handleSelect(citekey, "replace");
    setContextMenu({
      citekeys: inSelection ? [...selectedCitekeys] : [citekey],
      x,
      y,
      row,
    });
  }

  /** The confirmed delete, asked for in the detail panel or the list's menu alike; the selection that held the references goes with them. */
  async function confirmDelete(deleteFiles: boolean) {
    if (!deleting) return;
    setDeleting({ ...deleting, busy: true });
    if (
      await deleteReferences(library, deletingEntries, deleteFiles, pushMessage)
    ) {
      setDeleting(null);
      setSelectedCitekeys(new Set());
    } else {
      // Left open, as any dialog is whose action failed: the toast says why.
      setDeleting({ ...deleting, busy: false });
    }
  }

  /** A plain click filters by this tag alone; Ctrl/Cmd adds it to or removes it from the tags the filter requires. */
  function selectTag(path: string, additive: boolean) {
    setSelection((current) => {
      if (!additive || current.kind !== "tag")
        return { kind: "tag", paths: [path] };
      const paths = current.paths.includes(path)
        ? current.paths.filter((p) => p !== path)
        : [...current.paths, path];
      return paths.length ? { kind: "tag", paths } : { kind: "all" };
    });
  }

  const openFile = useCallback(
    async (target: ReferenceEntry, path: string | null) => {
      if (!path) return;
      try {
        const handle = await library.store.fileHandle(path);
        if (!handle) {
          pushMessage(`${path} is missing. See Issues to locate it.`, "danger");
          return;
        }
        const notice = await onOpen(target, handle, path);
        if (notice) pushMessage(notice, "warning");
      } catch (err) {
        pushMessage(`Could not open file: ${describeError(err)}`, "danger");
      }
    },
    [library, onOpen, pushMessage],
  );

  const openEntry = useCallback(
    (citekey: string) => {
      const target = entries.find((e) => e.citekey === citekey);
      if (target) void openFile(target, target.file);
    },
    [entries, openFile],
  );

  /** Closes the import dialog, selects what it added and reports it: `message` is the batch view's own summary, and a `warning` (a PDF left out) gets a toast of its own, since a success toast clears itself. */
  function handleImported(
    citekeys: string[],
    message?: string,
    warning?: string | null,
  ) {
    if (importState.clip && citekeys.length) {
      onClipAdded?.();
      setClipOutcome((o) => (o === "full" ? o : "added"));
    }
    setImportState({ open: false, files: null });
    setSelectedCitekeys(new Set(citekeys));
    setAnchorCitekey(citekeys.at(-1) ?? null);
    pushMessage(
      message ?? `Added @${citekeys[0]}.`,
      citekeys.length ? "success" : "warning",
    );
    if (warning) pushMessage(warning, "warning");
  }

  /** Closes the import dialog and says where the references went, selecting nothing, since they're not in this library. */
  function handleImportedElsewhere(
    libraryName: string,
    citekeys: string[],
    message?: string,
    warning?: string | null,
  ) {
    if (importState.clip && citekeys.length) {
      onClipAdded?.();
      setClipOutcome((o) => (o === "full" ? o : "added"));
    }
    setImportState({ open: false, files: null });
    pushMessage(
      message
        ? `${libraryName}: ${message}`
        : `Added @${citekeys[0]} to ${libraryName}.`,
      citekeys.length ? "success" : "warning",
    );
    if (warning) pushMessage(warning, "warning");
  }

  async function handleDropTag(citekeys: string[], tag: string) {
    try {
      await library.addTagToAll(citekeys, tag);
      pushMessage(
        citekeys.length > 1
          ? `Tagged ${citekeys.length} references with ${tag}.`
          : `Tagged @${citekeys[0]} with ${tag}.`,
        "success",
      );
    } catch (err) {
      pushMessage(`Could not add tag: ${describeError(err)}`, "danger");
    }
  }

  /** A duplicate's "View existing entry" action: closes the import dialog and selects the entry it duplicates, in place of adding a new one. */
  function viewExisting(citekey: string) {
    setImportState({ open: false, files: null });
    setSelectedCitekeys(new Set([citekey]));
    setAnchorCitekey(citekey);
  }

  if (status === "loading") {
    return (
      <StatusLayout libraryMenu={libraryMenu}>
        <p className="row text-muted">
          <span className="spinner" aria-hidden="true" /> Loading library…
        </p>
      </StatusLayout>
    );
  }

  if (status === "error") {
    return (
      <StatusLayout libraryMenu={libraryMenu}>
        <div className="panel raised danger stack">
          <p className="banner-title">This library.bib could not be read</p>
          <p className="text-sm">{error}</p>
          <button
            type="button"
            className="primary"
            onClick={() => void library.reload()}
          >
            Retry
          </button>
        </div>
      </StatusLayout>
    );
  }

  if (status === "missing") {
    return (
      <StatusLayout libraryMenu={libraryMenu}>
        <div className="panel raised danger stack">
          <p className="banner-title">This folder could not be found</p>
          <p className="text-sm">{error}</p>
          {onFolderMissing && (
            <button type="button" className="primary" onClick={onFolderMissing}>
              Choose a different folder…
            </button>
          )}
        </div>
      </StatusLayout>
    );
  }

  const importDialog = importState.open && (
    <ImportDialog
      library={library}
      initialFiles={importState.files}
      clip={importState.clip}
      onClose={() => {
        if (importState.clip)
          setClipOutcome((o) => (o === "full" ? o : "cancelled"));
        setImportState({ open: false, files: null });
      }}
      targets={
        importTargets && libraryId
          ? { ...importTargets, activeId: libraryId }
          : undefined
      }
      onImported={handleImported}
      onImportedElsewhere={handleImportedElsewhere}
      onViewExisting={viewExisting}
    />
  );

  if (clipOnly && clipOutcome !== "full") {
    return (
      <div className="rm-app rm-clip-only">
        <MessageList messages={messages} onDismiss={dismissMessage} />
        {importDialog || (
          <ClipStatus
            outcome={clipOutcome}
            onShowLibrary={() => setClipOutcome("full")}
          />
        )}
      </div>
    );
  }

  return (
    <div className="rm-app">
      <MessageList messages={messages} onDismiss={dismissMessage} />
      <div
        className={`rm-body${panes.sidebarHidden ? " rm-hide-sidebar" : ""}${panes.detailHidden ? " rm-hide-detail" : ""}`}
        style={
          {
            "--rm-col-sidebar": `${paneWidths.sidebar}px`,
            "--rm-col-detail": `${paneWidths.detail}px`,
          } as CSSProperties
        }
      >
        <Sidebar
          libraryMenu={libraryMenu}
          issuesCount={issues.length + blocking.length}
          onShowIssues={() => setIssuesOpen(true)}
          tagTree={tagTree}
          untaggedCount={untagged}
          totalCount={entries.length}
          selection={selection}
          onSelect={setSelection}
          onSelectTag={selectTag}
          onDropTag={(citekeys, tag) => void handleDropTag(citekeys, tag)}
          collapseKey={libraryId && `rm-collapsed-tags:${libraryId}`}
        />
        <div
          className="rm-pane-resizer"
          {...paneHandleProps("sidebar", "Resize sidebar")}
        />
        <EntryList
          entries={visibleEntries}
          totalCount={entries.length}
          selectedCitekeys={selectedCitekeys}
          sortKey={sortKey}
          sortAscending={sortAscending}
          onSelect={handleSelect}
          onOpen={(citekey) => void openEntry(citekey)}
          onContextMenu={openContextMenu}
          onSort={handleSort}
          onDropFile={(files) => setImportState({ open: true, files })}
          search={search}
          onSearchChange={setSearch}
          onAddReference={() => setImportState({ open: true, files: null })}
          sidebarHidden={panes.sidebarHidden}
          detailHidden={panes.detailHidden}
          onToggleSidebar={panes.toggleSidebar}
          onToggleDetail={panes.toggleDetail}
        />
        <div
          className="rm-pane-resizer"
          {...paneHandleProps("detail", "Resize detail panel", true)}
        />
        <DetailPanel
          entries={selectedEntries}
          library={library}
          knownTags={knownTags}
          onOpenFile={(path) => {
            const only = selectedEntries[0];
            if (only) void openFile(only, path);
          }}
          onMessage={pushMessage}
          onDelete={() =>
            setDeleting({
              citekeys: selectedEntries.map((e) => e.citekey),
              busy: false,
            })
          }
          onRenamed={(from, to) => {
            setSelectedCitekeys((current) =>
              current.has(from)
                ? new Set([...current].map((key) => (key === from ? to : key)))
                : current,
            );
            setAnchorCitekey((anchor) => (anchor === from ? to : anchor));
          }}
        />
      </div>
      {importDialog}
      {issuesOpen && (
        <IntegrityDialog
          library={library}
          issues={issues}
          blocking={blocking}
          entries={entries}
          onClose={() => setIssuesOpen(false)}
          onMessage={pushMessage}
        />
      )}
      {/* Shown only while every reference it opened on is still there: another tool may delete or rename one meanwhile. */}
      {contextMenu && menuEntries.length === contextMenu.citekeys.length && (
        <ReferenceContextMenu
          entries={menuEntries}
          library={library}
          x={contextMenu.x}
          y={contextMenu.y}
          anchor={contextMenu.row}
          onMessage={pushMessage}
          onOpenFile={(entry) => openEntry(entry.citekey)}
          onDelete={() =>
            setDeleting({ citekeys: contextMenu.citekeys, busy: false })
          }
          onClose={closeContextMenu}
        />
      )}
      {deleting && deletingEntries.length > 0 && (
        <DeleteReferencesDialog
          entries={deletingEntries}
          busy={deleting.busy}
          onCancel={() => setDeleting(null)}
          onDelete={(deleteFiles) => void confirmDelete(deleteFiles)}
        />
      )}
    </div>
  );
}

/** The entries `citekeys` names, in library order: a set, not a search of the list for each, since a selection can be thousands. */
function entriesNamed(
  entries: readonly ReferenceEntry[],
  citekeys: readonly string[],
): ReferenceEntry[] {
  const named = new Set(citekeys);
  return entries.filter((e) => named.has(e.citekey));
}

/** The bookmarklet's tab, around its Add a reference dialog: waiting for the page's reference, then what became of it. */
function ClipStatus({
  outcome,
  onShowLibrary,
}: {
  outcome: null | "added" | "cancelled";
  onShowLibrary: () => void;
}) {
  return (
    <div className="rm-clip-status panel raised stack" role="status">
      <p className="text-sm">
        {outcome === "added"
          ? "Added. This tab closes in a moment."
          : outcome === "cancelled"
            ? "Nothing was added."
            : "Getting the reference from the page…"}
      </p>
      {outcome !== null && (
        <div className="row xs">
          <button type="button" className="compact" onClick={onShowLibrary}>
            Show the library
          </button>
          <button
            type="button"
            className="compact"
            onClick={() => window.close()}
          >
            Close this tab
          </button>
        </div>
      )}
    </div>
  );
}
