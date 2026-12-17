import { useEffect, useMemo, useSyncExternalStore } from "react";
import { Library, type LibrarySnapshot } from "./library";
import type { FsaBibStore } from "./bibcore";

export interface UseLibraryResult extends LibrarySnapshot {
  library: Library;
}

/** How often, while the app is on screen, library.bib is checked for edits made elsewhere (by hand, another app, or someone else through a synced folder). A check reads only the file's size and time. */
export const EXTERNAL_CHECK_MS = 3_000;

/** One Library per store identity, kept alive for the component's lifetime and reloaded on mount, whenever the window comes back, and every few seconds while it's on screen, each time only if library.bib has changed; every mutation reloads itself. */
export function useLibrary(store: FsaBibStore): UseLibraryResult {
  const library = useMemo(() => new Library(store), [store]);
  const snapshot = useSyncExternalStore(library.subscribe, library.getSnapshot);

  useEffect(() => {
    void library.reload();
    // Coming back to the window is when another tool (JabRef, a text editor, a sync client) has most likely saved to library.bib meanwhile.
    const check = () => {
      if (document.visibilityState === "visible")
        void library.reloadIfChanged();
    };
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    // A shared library changes while it's being looked at too: a colleague's save arrives through the sync client.
    const timer = window.setInterval(check, EXTERNAL_CHECK_MS);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [library]);

  return { library, ...snapshot };
}
