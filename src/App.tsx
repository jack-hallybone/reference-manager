import { useEffect, useState } from "react";
import { FsaBibStore } from "./lib/bibcore";
import {
  FIRST_LIBRARY_NAME,
  addLibrary,
  editLibrary,
  libraryForFolder,
  loadLibraries,
  newLibrary,
  pickDirectory,
  rememberActiveLibrary,
  removeLibrary,
  verifyPermission,
  type LibraryRecord,
  type SavedLibraries,
} from "./lib/directoryAccess";
import { describeError } from "./lib/errors";
import { openLibraryFile } from "./lib/openLibraryFile";
import { ReferenceManager } from "./ReferenceManager";
import { Library } from "./lib/library";
import { LibrarySwitcher } from "./components/LibrarySwitcher";
import { SettingsDialog } from "./components/SettingsDialog";
import { HomeScreen } from "./components/HomeScreen";
import { useClipReceiver } from "./lib/useClipReceiver";
import {
  LibraryNameDialog,
  RemoveLibraryDialog,
} from "./components/LibraryDialogs";
import { StatusLayout } from "./components/StatusLayout";

type Screen =
  | { status: "checking" }
  // No library yet: the first-run screen, with why the last attempt failed, if it did.
  | { status: "none"; error?: string }
  | { status: "needs-permission"; id: string }
  | { status: "ready"; id: string; store: FsaBibStore }
  // The folder picker failed while library `id` was on screen.
  | { status: "error"; id: string; message: string };

type Dialog =
  | { kind: "add"; handle: FileSystemDirectoryHandle; name: string }
  | { kind: "rename"; library: LibraryRecord }
  | { kind: "remove"; library: LibraryRecord };

/** The browser's offer to install the app (Chromium's, not in the DOM's own types), which can show its install prompt once. */
type BeforeInstallPromptEvent = Event & { prompt: () => Promise<void> };

/** The display modes an installed app runs in, as the PDF annotator tells them. */
const INSTALLED_DISPLAY_MODES = [
  "(display-mode: standalone)",
  "(display-mode: window-controls-overlay)",
];

export function App() {
  const [libraries, setLibraries] = useState<LibraryRecord[]>([]);
  const [screen, setScreen] = useState<Screen>({ status: "checking" });
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const { clip, takeClip, clipAdded, isClipTab } = useClipReceiver();
  const [installPrompt, setInstallPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [installedAsApp, setInstalledAsApp] = useState(isPwaDisplayMode);
  const shownId =
    screen.status === "checking" || screen.status === "none" ? null : screen.id;

  // As the PDF annotator's BrowserShell does: the browser's own install offer is held back for the library menu's Install as app, and dropped once the app is installed.
  useEffect(() => {
    function onBeforeInstallPrompt(event: Event) {
      event.preventDefault();
      setInstallPrompt(event as BeforeInstallPromptEvent);
    }
    function onAppInstalled() {
      setInstallPrompt(null);
      setInstalledAsApp(true);
    }
    function onDisplayModeChange() {
      setInstalledAsApp(isPwaDisplayMode());
    }
    const displayModes = INSTALLED_DISPLAY_MODES.map((query) =>
      window.matchMedia(query),
    );
    window.addEventListener("beforeinstallprompt", onBeforeInstallPrompt);
    window.addEventListener("appinstalled", onAppInstalled);
    for (const mode of displayModes)
      mode.addEventListener("change", onDisplayModeChange);
    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstallPrompt);
      window.removeEventListener("appinstalled", onAppInstalled);
      for (const mode of displayModes)
        mode.removeEventListener("change", onDisplayModeChange);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const saved = await loadLibraries();
        const next = await screenAfter(saved, null);
        if (cancelled) return;
        setLibraries(saved.libraries);
        setScreen(next);
      } catch (error) {
        if (!cancelled)
          setScreen({ status: "none", error: describeError(error) });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  /** Takes the list as stored now (another window may have changed it too), then shows `showId`'s library, or keeps the one on screen while it is still listed. */
  async function adopt(saved: SavedLibraries, showId?: string) {
    const keep =
      !showId && saved.libraries.some((library) => library.id === shownId);
    const next = keep ? null : await screenAfter(saved, showId ?? null);
    setLibraries(saved.libraries);
    if (next) setScreen(next);
  }

  function fail(error: unknown) {
    const message = describeError(error);
    setScreen(
      shownId
        ? { status: "error", id: shownId, message }
        : { status: "none", error: message },
    );
  }

  /** The OS folder picker, from a click; null when it was cancelled or failed (and the failure is shown). */
  async function pick(): Promise<FileSystemDirectoryHandle | null> {
    try {
      return await pickDirectory();
    } catch (error) {
      // AbortError: the picker was cancelled, which is not a failure to report.
      if (!(error instanceof Error && error.name === "AbortError")) fail(error);
      return null;
    }
  }

  /** The browser's install prompt, from the click on Install as app; its offer can show it only once. */
  function installApp() {
    if (!installPrompt) return;
    setInstallPrompt(null);
    installPrompt.prompt().catch(() => {
      // Refused, the offer no longer standing: nothing to undo, and a new offer brings the item back.
    });
  }

  async function switchTo(id: string) {
    const library = libraries.find((l) => l.id === id);
    if (!library || (id === shownId && screen.status === "ready")) return;
    // Asked first, while the click this came from still lets the browser ask for access.
    setScreen(await screenFor(library, true));
    rememberActiveLibrary(id).catch(() => {
      // Only which library opens next time; this one is on screen regardless.
    });
  }

  async function startAdd() {
    const handle = await pick();
    if (!handle) return;
    // A second entry for the same folder would not be a separate library, so that folder's library opens instead.
    const listed = await libraryForFolder(handle, libraries);
    if (listed) return switchTo(listed.id);
    setDialog({
      kind: "add",
      handle,
      name: libraries.length ? handle.name : FIRST_LIBRARY_NAME,
    });
  }

  /** The library's folder has gone (moved, renamed, unmounted): point the same library at where it is now. */
  async function relink(library: LibraryRecord) {
    const handle = await pick();
    if (!handle) return;
    try {
      const others = libraries.filter((l) => l.id !== library.id);
      const listed = await libraryForFolder(handle, others);
      if (listed) return switchTo(listed.id);
      await adopt(await editLibrary(library.id, { handle }), library.id);
    } catch (error) {
      fail(error);
    }
  }

  const active = libraries.find((l) => l.id === shownId);
  const canInstall = Boolean(installPrompt) && !installedAsApp;

  /** Closes Settings first, so a picker or dialog the action opens isn't left behind it. */
  function fromSettings(action: () => void) {
    setSettingsOpen(false);
    action();
  }

  const dialogs = (
    <>
      {settingsOpen && (
        <SettingsDialog
          libraries={libraries.map((library) => ({
            id: library.id,
            name: library.name,
            folderName: library.handle.name,
          }))}
          activeId={shownId ?? undefined}
          onAdd={() => fromSettings(() => void startAdd())}
          onRename={(id) => {
            const library = libraries.find((l) => l.id === id);
            if (library)
              fromSettings(() => setDialog({ kind: "rename", library }));
          }}
          onRemove={(id) => {
            const library = libraries.find((l) => l.id === id);
            if (library)
              fromSettings(() => setDialog({ kind: "remove", library }));
          }}
          onInstall={canInstall ? () => fromSettings(installApp) : undefined}
          onClose={() => setSettingsOpen(false)}
        />
      )}
      {dialog && (
        <>
          {dialog.kind === "add" && (
            <LibraryNameDialog
              title="Name this library"
              folderName={dialog.handle.name}
              initialName={dialog.name}
              confirmLabel="Add library"
              onCancel={() => setDialog(null)}
              onConfirm={async (name) => {
                const library = newLibrary(name, dialog.handle);
                await adopt(await addLibrary(library), library.id);
                setDialog(null);
              }}
            />
          )}
          {dialog.kind === "rename" && (
            <LibraryNameDialog
              title="Rename library"
              folderName={dialog.library.handle.name}
              initialName={dialog.library.name}
              confirmLabel="Save"
              onCancel={() => setDialog(null)}
              onConfirm={async (name) => {
                await adopt(await editLibrary(dialog.library.id, { name }));
                setDialog(null);
              }}
            />
          )}
          {dialog.kind === "remove" && (
            <RemoveLibraryDialog
              name={dialog.library.name}
              onCancel={() => setDialog(null)}
              onConfirm={async () => {
                await adopt(await removeLibrary(dialog.library.id));
                setDialog(null);
              }}
            />
          )}
        </>
      )}
    </>
  );

  if (screen.status === "checking") return null;

  if (screen.status === "none") {
    return (
      <>
        <HomeScreen
          actionLabel="Choose folder…"
          hint={
            <>
              The folder that holds, or will hold, your <code>library.bib</code>{" "}
              and its <code>files/</code>.
            </>
          }
          onAction={() => void startAdd()}
          error={screen.error}
          onInstall={canInstall ? installApp : undefined}
        />
        {dialogs}
      </>
    );
  }

  const menu = (
    <LibrarySwitcher
      libraries={libraries}
      activeId={screen.id}
      onSwitch={(id) => void switchTo(id)}
      onOpenSettings={() => setSettingsOpen(true)}
    />
  );

  if (screen.status === "needs-permission") {
    return (
      <>
        <HomeScreen
          top={menu}
          actionLabel="Allow access…"
          hint={
            <>
              The browser asks again before this app can open{" "}
              {active ? (
                <>
                  <strong>{active.name}</strong> (folder{" "}
                  <code>{active.handle.name}</code>)
                </>
              ) : (
                "this library"
              )}
              .
            </>
          }
          onAction={() =>
            active && void screenFor(active, true).then(setScreen)
          }
          onInstall={canInstall ? installApp : undefined}
        />
        {dialogs}
      </>
    );
  }

  return (
    <>
      {screen.status === "ready" ? (
        // Keyed by library, so switching starts the next one afresh: no filter, search, selection or open dialog carries over.
        <ReferenceManager
          key={screen.id}
          libraryId={screen.id}
          clip={clip}
          onClipTaken={takeClip}
          onClipAdded={clipAdded}
          clipOnly={isClipTab}
          store={screen.store}
          libraryMenu={menu}
          onOpen={(_entry, file, path) =>
            openLibraryFile(file, path, active?.handle.name)
          }
          onFolderMissing={active && (() => void relink(active))}
          importTargets={{
            libraries: libraries.map(({ id, name }) => ({ id, name })),
            open: (id) => openForImport(libraries, id),
          }}
        />
      ) : (
        <StatusLayout libraryMenu={menu}>
          <div className="panel raised danger stack">
            <p className="banner-title">The folder picker failed</p>
            <p className="text-sm">{screen.message}</p>
            <button
              type="button"
              className="primary"
              onClick={() =>
                active && void screenFor(active, true).then(setScreen)
              }
            >
              Back to the library
            </button>
          </div>
        </StatusLayout>
      )}
      {dialogs}
    </>
  );
}

/** Library `id`, opened and loaded for an import into it from the dialog on another library's screen; asks for access to its folder first if needed, from the choice that called this. */
async function openForImport(
  libraries: LibraryRecord[],
  id: string,
): Promise<Library> {
  const record = libraries.find((l) => l.id === id);
  if (!record) throw new Error("That library is no longer listed.");
  if (!(await verifyPermission(record.handle, true)))
    throw new Error(
      `The browser didn’t allow access to ${record.name}’s folder, so nothing can be added to it.`,
    );
  const library = new Library(new FsaBibStore(record.handle));
  await library.reload();
  const { status, error } = library.getSnapshot();
  if (status !== "ready")
    throw new Error(`${record.name} can’t be opened: ${error ?? status}.`);
  return library;
}

/** Whether the app runs installed, in its own window, rather than in a browser tab; iOS says so through navigator.standalone instead. */
function isPwaDisplayMode(): boolean {
  return (
    INSTALLED_DISPLAY_MODES.some((query) => window.matchMedia(query).matches) ||
    Boolean((navigator as Navigator & { standalone?: boolean }).standalone)
  );
}

/** What showing `library` looks like: the library itself when this browser session already has access to its folder, its access screen otherwise. `interactive` may ask for access, which only a click can do. */
async function screenFor(
  library: LibraryRecord,
  interactive: boolean,
): Promise<Screen> {
  let granted = false;
  try {
    granted = await verifyPermission(library.handle, interactive);
  } catch {
    // Treated as not yet granted: the access screen asks again.
  }
  return granted
    ? {
        status: "ready",
        id: library.id,
        store: new FsaBibStore(library.handle),
      }
    : { status: "needs-permission", id: library.id };
}

/** The screen for `preferId`'s library when listed, else the stored active one, else the first; the first-run screen once there are none. */
async function screenAfter(
  saved: SavedLibraries,
  preferId: string | null,
): Promise<Screen> {
  const find = (id: string | null) =>
    saved.libraries.find((library) => library.id === id);
  const library = find(preferId) ?? find(saved.activeId) ?? saved.libraries[0];
  return library ? screenFor(library, false) : { status: "none" };
}
