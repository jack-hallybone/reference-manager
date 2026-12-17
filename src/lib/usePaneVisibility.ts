import { useCallback, useState } from "react";

const STORAGE_KEY = "rm-hidden-panes";

interface Hidden {
  sidebar: boolean;
  detail: boolean;
}

/** Whether the tag sidebar and the detail panel are hidden, remembered in localStorage across visits and libraries. Only a view preference: a storage failure just forgets it. */
export function usePaneVisibility() {
  const [hidden, setHidden] = useState<Hidden>(read);

  const update = useCallback((pane: keyof Hidden) => {
    setHidden((current) => {
      const next = { ...current, [pane]: !current[pane] };
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Private mode or a full quota: the pane still hides for this visit.
      }
      return next;
    });
  }, []);

  return {
    sidebarHidden: hidden.sidebar,
    detailHidden: hidden.detail,
    toggleSidebar: useCallback(() => update("sidebar"), [update]),
    toggleDetail: useCallback(() => update("detail"), [update]),
  };
}

function read(): Hidden {
  try {
    const parsed = JSON.parse(
      localStorage.getItem(STORAGE_KEY) ?? "{}",
    ) as Partial<Hidden> | null;
    return {
      sidebar: parsed?.sidebar === true,
      detail: parsed?.detail === true,
    };
  } catch {
    return { sidebar: false, detail: false };
  }
}
