import type { ReferenceEntry } from "../lib/entry";
import { referencesLabel } from "../lib/referenceActions";
import { Modal } from "./Modal";

/** The one confirmation for deleting references, from the detail panel or the list's menu alike; the files they link go too only on the button that says so. */
export function DeleteReferencesDialog({
  entries,
  busy,
  onCancel,
  onDelete,
}: {
  entries: ReferenceEntry[];
  busy: boolean;
  onCancel: () => void;
  onDelete: (deleteFiles: boolean) => void;
}) {
  const one = entries.length === 1 ? entries[0] : null;
  const hasFiles = entries.some((e) => e.file);
  return (
    <Modal onDismiss={onCancel} labelledBy="rm-delete-title">
      <h2 id="rm-delete-title" className="dialog-title">
        Delete {referencesLabel(entries)}?
      </h2>
      <p className="dialog-body">
        {one ? (
          <>
            This removes the entry from your library
            {one.file ? ", and its linked file if you choose to below, " : " "}
            permanently. This cannot be undone.
          </>
        ) : (
          "This removes them from your library permanently. This cannot be undone."
        )}
      </p>
      <div className="dialog-actions">
        {/* Deleting goes straight to disk, not to a bin, so the safe answer is the one a stray Enter gives. */}
        <button type="button" disabled={busy} autoFocus onClick={onCancel}>
          Cancel
        </button>
        <button
          type="button"
          className={hasFiles ? "danger-outline" : "danger"}
          disabled={busy}
          onClick={() => onDelete(false)}
        >
          {hasFiles ? `Delete ${one ? "entry" : "entries"} only` : "Delete"}
        </button>
        {hasFiles && (
          <button
            type="button"
            className="danger"
            disabled={busy}
            onClick={() => onDelete(true)}
          >
            {one
              ? `Delete entry and ${one.files.length > 1 ? "files" : "file"}`
              : "Delete entries and files"}
          </button>
        )}
      </div>
    </Modal>
  );
}
