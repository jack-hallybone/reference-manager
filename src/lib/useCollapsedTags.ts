import { useCallback, useState } from "react";

/** The tags whose nested tags are hidden in the sidebar, kept in localStorage under `storageKey` so a library opens as it was left. Only a view preference: a storage failure just forgets it. */
export function useCollapsedTags(storageKey?: string) {
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() =>
    read(storageKey),
  );

  const toggle = useCallback(
    (path: string, open?: boolean) => {
      setCollapsed((current) => {
        const isOpen = !current.has(path);
        const nextOpen = open ?? !isOpen;
        if (nextOpen === isOpen) return current;
        const next = new Set(current);
        if (nextOpen) next.delete(path);
        else next.add(path);
        write(storageKey, next);
        return next;
      });
    },
    [storageKey],
  );

  return { collapsed, toggle };
}

function read(key?: string): ReadonlySet<string> {
  if (!key) return new Set();
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    return new Set(
      Array.isArray(parsed)
        ? parsed.filter((p): p is string => typeof p === "string")
        : [],
    );
  } catch {
    return new Set();
  }
}

function write(key: string | undefined, paths: ReadonlySet<string>) {
  if (!key) return;
  try {
    localStorage.setItem(key, JSON.stringify([...paths]));
  } catch {
    // Private mode or a full quota: the tree still collapses for this visit.
  }
}
