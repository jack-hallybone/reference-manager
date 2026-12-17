import { useState, type ReactNode } from "react";
import { Paperclip, X } from "lucide-react";
import type { ImportDuplicate, ImportPreview, Library } from "../lib/library";
import type { EntryMeta } from "../lib/bibcore";
import { describeError } from "../lib/errors";
import { pickLocalFile } from "../lib/pickLocalFile";
import { EditFieldsForm } from "./EditFieldsForm";

export function DialogActions({
  busy,
  confirmLabel,
  onConfirm,
  onCancel,
  disabled,
}: {
  busy: boolean;
  confirmLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
  disabled: boolean;
}) {
  return (
    <div className="dialog-actions">
      <button type="button" disabled={busy} onClick={onCancel}>
        Cancel
      </button>
      <button
        type="button"
        className="primary"
        disabled={busy || disabled}
        onClick={onConfirm}
      >
        {busy ? "Saving…" : confirmLabel}
      </button>
    </div>
  );
}

/** The shared "edit the preview, then confirm" body: once there is an ImportPreview, editing and confirming it is the same UI regardless of where it came from. */
export function PreviewEditor({
  library,
  initial,
  file,
  onConfirm,
  onCancel,
  onViewExisting,
  attachable = false,
  fileHint,
  onAttachToExisting,
}: {
  library: Library;
  initial: ImportPreview;
  file: File | null;
  onConfirm: (meta: EntryMeta, file: File | null) => Promise<void>;
  onCancel: () => void;
  /** A duplicate warning's "View existing entry"; left out where there's nowhere to go (IntegrityDialog). */
  onViewExisting?: (citekey: string) => void;
  /** A File field under the form, for an import that brings no file of its own (By DOI, Manual): one attached there is saved with the entry. */
  attachable?: boolean;
  /** Shown with the File field: By DOI's link to the article, where its PDF can be downloaded. */
  fileHint?: ReactNode;
  /** Where the reference is already in the library but this brings its file (the bookmarklet on the PDF of a reference added by DOI): adds the file to that reference instead. */
  onAttachToExisting?: (citekey: string, file: File) => Promise<void>;
}) {
  const [pending, setPending] = useState<{
    meta: EntryMeta | null;
    errors: string[];
  }>({
    meta: initial.meta,
    errors: [],
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attachment, setAttachment] = useState<Attachment | null>(null);

  // Re-checked on every edit, since fixing a wrong DOI or title clears it, except for identical bytes, which no edit changes.
  const duplicate =
    initial.duplicate?.source === "file"
      ? initial.duplicate
      : pending.meta
        ? library.duplicateOf(pending.meta)
        : initial.duplicate;
  // Until its check is done, an attached file may yet be a copy of one already in the library.
  const attachmentBlocks =
    attachment !== null &&
    (attachment.checking ||
      attachment.duplicate !== null ||
      attachment.error !== null);

  /** Picks a file to attach, then compares its bytes with each file in files/, as By file does for a dropped one. */
  async function attach() {
    const picked = await pickLocalFile();
    if (!picked) return;
    setAttachment({
      file: picked,
      checking: true,
      duplicate: null,
      error: null,
    });
    let found: Pick<Attachment, "duplicate" | "error">;
    try {
      found = {
        duplicate: await library.findIdenticalFile(picked),
        error: null,
      };
    } catch (e) {
      found = {
        duplicate: null,
        error: `Could not compare it with the library's files: ${describeError(e)}`,
      };
    }
    // Unless it was removed, and maybe another attached, while it was being checked.
    setAttachment((current) =>
      current?.file === picked
        ? { file: picked, checking: false, ...found }
        : current,
    );
  }

  const attachTarget =
    onAttachToExisting &&
    file &&
    duplicate?.source === "metadata" &&
    duplicate.citekey &&
    !attachment
      ? duplicate.citekey
      : null;

  async function attachToExisting() {
    if (!attachTarget || !file || !onAttachToExisting) return;
    setBusy(true);
    setError(null);
    try {
      await onAttachToExisting(attachTarget, file);
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusy(false);
    }
  }

  async function confirm() {
    if (!pending.meta || duplicate || attachmentBlocks) return;
    setBusy(true);
    setError(null);
    try {
      await onConfirm(pending.meta, attachment?.file ?? file);
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack">
      <div className="stack dialog-scroll">
        {initial.enrichment === "lookup-failed" && (
          <p className="panel warning text-sm">
            A DOI was found but its metadata could not be fetched.
          </p>
        )}
        {initial.enrichment === "page" && (
          <p className="panel text-sm text-muted">
            No DOI on this page, so these details are the page’s own. Check them
            before adding.
          </p>
        )}
        {file && !attachable && (
          <p className="text-sm">
            PDF: <span className="text-muted">{file.name}</span>{" "}
            <span className="text-xs text-muted">
              {formatFileSize(file.size)}
            </span>
          </p>
        )}
        {initial.enrichment === "no-doi" && (
          <p className="panel text-sm text-muted">
            No DOI found; using the file name as a title.
          </p>
        )}
        {duplicate && (
          <DuplicateWarning
            duplicate={duplicate}
            onViewExisting={onViewExisting}
            attach={
              attachTarget
                ? { busy, onClick: () => void attachToExisting() }
                : undefined
            }
          />
        )}
        <EditFieldsForm
          base={initial.meta}
          deriveCitekey={true}
          onChange={setPending}
        />
        {(error ?? pending.errors[0]) && (
          <p className="text-sm text-danger">{error ?? pending.errors[0]}</p>
        )}
      </div>
      {/* Below the scrolling form, not at its end, so it stays in view however many fields there are. */}
      {attachable && (
        <div className="stack xxs">
          <span className="field-label">File</span>
          {attachment ? (
            <div className="row xs nowrap">
              <span
                className="grow truncate text-sm"
                title={attachment.file.name}
              >
                {attachment.file.name}
              </span>
              <span className="text-xs text-muted">
                {formatFileSize(attachment.file.size)}
              </span>
              <button
                type="button"
                className="compact"
                disabled={busy}
                onClick={() => setAttachment(null)}
              >
                <X size={14} aria-hidden="true" /> Remove
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="compact"
              disabled={busy}
              onClick={() => void attach()}
            >
              <Paperclip size={14} aria-hidden="true" /> Attach a file…
            </button>
          )}
          {attachment?.checking && (
            <p className="row text-sm text-muted">
              <span className="spinner" aria-hidden="true" /> Checking the file…
            </p>
          )}
          {attachment?.error && (
            <p className="text-sm text-danger">{attachment.error}</p>
          )}
          {attachment?.duplicate && (
            <DuplicateWarning
              duplicate={attachment.duplicate}
              onViewExisting={onViewExisting}
            />
          )}
          {fileHint}
        </div>
      )}
      <DialogActions
        busy={busy}
        confirmLabel="Add to library"
        disabled={
          !pending.meta ||
          pending.errors.length > 0 ||
          Boolean(duplicate) ||
          attachmentBlocks
        }
        onConfirm={() => void confirm()}
        onCancel={onCancel}
      />
    </div>
  );
}

/** A file attached in PreviewEditor's File field, and how comparing its bytes with each file in files/ went. */
interface Attachment {
  file: File;
  checking: boolean;
  duplicate: ImportDuplicate | null;
  /** The comparison failed, so whether it's a copy is unknown. */
  error: string | null;
}

/** Why Add is refused: the same panel for a duplicate the preview found and for a copy of a file already in the library attached to it. */
function DuplicateWarning({
  duplicate,
  onViewExisting,
  attach,
}: {
  duplicate: ImportDuplicate;
  onViewExisting?: (citekey: string) => void;
  /** Offered when this brings a file for the existing reference. */
  attach?: { busy: boolean; onClick: () => void };
}) {
  return (
    <div className="panel warning stack xxs">
      <p className="text-sm">
        {attach ? "Already in the library" : "Looks like a duplicate"}:{" "}
        {duplicate.reason}.
      </p>
      {attach && (
        <button
          type="button"
          className="primary compact"
          disabled={attach.busy}
          onClick={attach.onClick}
        >
          Add this PDF to @{duplicate.citekey}
        </button>
      )}
      {duplicate.citekey && onViewExisting && (
        <button
          type="button"
          className="ghost compact"
          onClick={() => onViewExisting(duplicate.citekey!)}
        >
          View existing entry
        </button>
      )}
    </div>
  );
}

/** A size as a file manager shows it: "820 bytes", "14 KB", "2.3 MB". */
function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} ${bytes === 1 ? "byte" : "bytes"}`;
  let size = bytes / 1024;
  let unit = "KB";
  for (const next of ["MB", "GB"]) {
    if (size < 1024) break;
    size /= 1024;
    unit = next;
  }
  return `${size < 10 ? size.toFixed(1) : Math.round(size)} ${unit}`;
}
