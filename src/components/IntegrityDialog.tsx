import { useState } from "react";
import type { Library, ImportPreview } from "../lib/library";
import type { IntegrityIssue, BlockingIssue } from "../lib/integrity";
import type { ReferenceEntry } from "../lib/entry";
import { describeError } from "../lib/errors";
import { safeFileReference } from "../lib/bibcore";
import { pickLocalFile } from "../lib/pickLocalFile";
import { Modal } from "./Modal";
import { PreviewEditor } from "./PreviewEditor";
import type { MessageTone } from "./MessageList";

interface IntegrityDialogProps {
  library: Library;
  issues: IntegrityIssue[];
  blocking: BlockingIssue[];
  entries: ReferenceEntry[];
  onClose: () => void;
  onMessage: (text: string, tone: MessageTone) => void;
}

export function IntegrityDialog({
  library,
  issues,
  blocking,
  entries,
  onClose,
  onMessage,
}: IntegrityDialogProps) {
  const [creatingFor, setCreatingFor] = useState<string | null>(null);
  const [creatingPreview, setCreatingPreview] = useState<ImportPreview | null>(
    null,
  );

  function cancelCreate() {
    setCreatingFor(null);
    setCreatingPreview(null);
  }

  if (creatingFor && creatingPreview) {
    return (
      <Modal onDismiss={cancelCreate} labelledBy="rm-integrity-create-title">
        <h2 id="rm-integrity-create-title" className="dialog-title">
          New entry for {creatingFor}
        </h2>
        <PreviewEditor
          library={library}
          initial={creatingPreview}
          file={null}
          onCancel={cancelCreate}
          onConfirm={async (meta) => {
            await library.confirmLinkNewEntry(meta, creatingFor);
            onMessage(`Created an entry for ${creatingFor}.`, "success");
            cancelCreate();
          }}
        />
      </Modal>
    );
  }

  const fileless = entries.filter((e) => !e.file);
  const missing = issues.filter((i) => i.kind === "missing-file");
  const unlinked = issues.filter((i) => i.kind === "unlinked-file");

  async function startCreate(fileName: string) {
    try {
      const preview = await library.prepareEntryForFile(fileName);
      setCreatingFor(fileName);
      setCreatingPreview(preview);
    } catch (error) {
      onMessage(describeError(error), "danger");
    }
  }

  async function guarded(action: () => Promise<void>, failureText: string) {
    try {
      await action();
    } catch (error) {
      onMessage(`${failureText}: ${describeError(error)}`, "danger");
    }
  }

  return (
    <Modal onDismiss={onClose} labelledBy="rm-integrity-title" size="wide">
      <h2 id="rm-integrity-title" className="dialog-title">
        Library integrity
      </h2>
      <div className="stack dialog-scroll">
        {blocking.length === 0 &&
          missing.length === 0 &&
          unlinked.length === 0 && (
            <p className="text-muted text-sm">No issues found.</p>
          )}

        {blocking.map((issue, i) => (
          <div key={i} className="panel danger">
            <p className="banner-title">
              {issue.kind === "conflict-copy"
                ? "Sync conflict copy present"
                : "An earlier save did not finish"}
            </p>
            <p className="text-sm">{issue.detail}</p>
            <p className="text-sm text-muted">
              {issue.kind === "conflict-copy"
                ? "Merge or move that file outside this app, then reopen the library."
                : "Rename library.bib.before-save to library.bib to restore it, or delete it to start fresh, then reopen."}
            </p>
          </div>
        ))}

        {missing.map((issue, i) => (
          // One row per missing file, so an entry can have several, and its file list can name one twice.
          <div
            key={`${issue.kind}-${issue.citekey}-${issue.file}-${i}`}
            className="row"
          >
            <span className="grow text-sm">
              <strong>@{issue.citekey}</strong> is missing its file (
              {issue.file}).
            </span>
            <button
              type="button"
              className="compact"
              onClick={() =>
                void pickLocalFile().then((file) => {
                  if (!file) return;
                  void guarded(
                    () => library.locateMissingFile(issue.file, file),
                    "Could not locate file",
                  );
                })
              }
            >
              Locate…
            </button>
            <button
              type="button"
              className="ghost compact"
              onClick={() => {
                const path = safeFileReference(issue.file);
                if (!issue.citekey || !path) return;
                void guarded(
                  () => library.removeEntryFile(issue.citekey!, path),
                  "Could not clear reference",
                );
              }}
            >
              Clear reference
            </button>
          </div>
        ))}

        {unlinked.map((issue) => (
          <UnlinkedFileRow
            key={`${issue.kind}-${issue.file}`}
            fileName={issue.file}
            fileless={fileless}
            onCreate={() => void startCreate(issue.file)}
            onLink={(citekey) =>
              void guarded(
                () => library.linkExistingFile(citekey, issue.file),
                "Could not link file",
              )
            }
            onDelete={() =>
              void guarded(
                () => library.deleteUnlinkedFile(issue.file),
                "Could not delete file",
              )
            }
          />
        ))}
      </div>
      <div className="dialog-actions">
        <button type="button" className="primary" onClick={onClose}>
          Close
        </button>
      </div>
    </Modal>
  );
}

function UnlinkedFileRow({
  fileName,
  fileless,
  onCreate,
  onLink,
  onDelete,
}: {
  fileName: string;
  fileless: ReferenceEntry[];
  onCreate: () => void;
  onLink: (citekey: string) => void;
  onDelete: () => void;
}) {
  const [linkTarget, setLinkTarget] = useState("");
  // Deleting goes straight to disk, not to a bin, so it asks first.
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  return (
    <div className="stack xxs">
      <span className="text-sm">
        <strong>{fileName}</strong> is not referenced by any entry.
      </span>
      {confirmingDelete ? (
        <div className="row xs">
          <span className="text-sm">
            Delete it permanently? This cannot be undone.
          </span>
          <button
            type="button"
            className="compact"
            autoFocus
            onClick={() => setConfirmingDelete(false)}
          >
            Cancel
          </button>
          <button type="button" className="danger compact" onClick={onDelete}>
            Delete file
          </button>
        </div>
      ) : (
        <div className="row xs">
          <button type="button" className="compact" onClick={onCreate}>
            Create entry…
          </button>
          {fileless.length > 0 && (
            <>
              <select
                value={linkTarget}
                onChange={(e) => setLinkTarget(e.target.value)}
                aria-label="Link to entry"
              >
                <option value="">Link to entry…</option>
                {fileless.map((entry) => (
                  <option key={entry.citekey} value={entry.citekey}>
                    @{entry.citekey}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="ghost compact"
                disabled={!linkTarget}
                onClick={() => {
                  onLink(linkTarget);
                  setLinkTarget("");
                }}
              >
                Link
              </button>
            </>
          )}
          <button
            type="button"
            className="danger-outline compact"
            onClick={() => setConfirmingDelete(true)}
          >
            Delete file…
          </button>
        </div>
      )}
    </div>
  );
}
