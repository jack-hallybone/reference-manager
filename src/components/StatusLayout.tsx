import type { ReactNode } from "react";

/** A screen with no references to list (a library loading, unreadable, gone, or waiting for access): the sidebar keeps the library button, so another library is always a click away. */
export function StatusLayout({
  libraryMenu,
  children,
}: {
  libraryMenu?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="rm-app">
      <div className="rm-body">
        <nav className="rm-sidebar panel raised" aria-label="Library">
          {libraryMenu && <div className="rm-pane-header">{libraryMenu}</div>}
        </nav>
        <div className="rm-status">{children}</div>
      </div>
    </div>
  );
}
