import type { ReactNode } from "react";
import { Download, FolderOpen } from "lucide-react";
import { PRODUCT_NAME } from "../lib/productName";
import { AppFooter } from "./AppFooter";

/** The folder screen, laid out as the PDF annotator's home: the name, one card with the one action, the install card while the browser offers one, and the credits. The first run (choose a folder) and a library whose access the browser asks for again (allow access) both use it, so the two read as the same step. */
export function HomeScreen({
  actionLabel,
  hint,
  onAction,
  error,
  top,
  onInstall,
}: {
  actionLabel: string;
  hint: ReactNode;
  onAction: () => void;
  error?: string | null;
  /** Above the card: the library switcher, where there's a library to switch from. */
  top?: ReactNode;
  /** The browser's install prompt, while it offers one. */
  onInstall?: () => void;
}) {
  return (
    <div className="rm-home">
      <section
        className="rm-home-card stack xl"
        aria-label={`${PRODUCT_NAME} home`}
      >
        <h1 className="rm-home-title">
          <img
            alt=""
            src={`${import.meta.env.BASE_URL}icons/icon-source.svg`}
          />
          {PRODUCT_NAME}
        </h1>
        {top && <div className="rm-home-top">{top}</div>}
        <div className="panel raised rm-home-action stack">
          {/* A library's folder is opened through the File System Access API, which Firefox, Safari and phones don't have: said here, rather than as the script error a click would show. */}
          {"showDirectoryPicker" in window ? (
            <>
              <button
                type="button"
                className="rm-home-open-button"
                onClick={onAction}
              >
                <FolderOpen size={20} aria-hidden="true" /> {actionLabel}
              </button>
              <p className="text-muted text-sm">{hint}</p>
            </>
          ) : (
            <p>This app needs Chrome or Edge on a computer.</p>
          )}
          {error && <p className="text-sm text-danger">{error}</p>}
        </div>
        {onInstall && (
          <aside className="panel raised rm-install-card">
            <div className="rm-install-copy">
              <h2>Install as app</h2>
              <p>
                Open your library in a window of its own, from your desktop or
                dock, and use it offline.
              </p>
            </div>
            <button
              type="button"
              className="rm-install-button"
              onClick={onInstall}
            >
              <Download size={20} aria-hidden="true" /> Install
            </button>
          </aside>
        )}
        <AppFooter />
      </section>
    </div>
  );
}
