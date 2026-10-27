import { useEffect, useMemo, useSyncExternalStore } from "react";
import { Library, type LibrarySnapshot } from "./library";
import type { FsaBibStore } from "./bib-core";

export interface UseLibraryResult extends LibrarySnapshot {
  library: Library;
}

/** One Library per store identity, kept alive for the component's lifetime and reloaded on mount and whenever the window comes back with library.bib changed; every mutation reloads itself. */
export function useLibrary(store: FsaBibStore): UseLibraryResult {
  const library = useMemo(() => new Library(store), [store]);
  const snapshot = useSyncExternalStore(library.subscribe, library.getSnapshot);

  useEffect(() => {
    void library.reload();
    // Coming back to the window is when another tool (the web importer, JabRef, a sync client) has most likely saved to library.bib meanwhile.
    const check = () => {
      if (document.visibilityState === "visible")
        void library.reloadIfChanged();
    };
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [library]);

  return { library, ...snapshot };
}
