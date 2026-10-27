import { useState } from "react";
import { describeError } from "../lib/errors";
import { Modal } from "./Modal";
import { DialogActions } from "./PreviewEditor";

/** Runs a dialog's confirm action, keeping the dialog open with the reason if it fails. */
function useConfirm(action: () => Promise<void>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(describeError(err));
      setBusy(false);
    }
  }
  return { busy, error, confirm };
}

/** Names a library: a new one, its folder already chosen, or the active one, to rename it. */
export function LibraryNameDialog({
  title,
  folderName,
  initialName,
  confirmLabel,
  onConfirm,
  onCancel,
}: {
  title: string;
  folderName: string;
  initialName: string;
  confirmLabel: string;
  onConfirm: (name: string) => Promise<void>;
  onCancel: () => void;
}) {
  const [name, setName] = useState(initialName);
  const { busy, error, confirm } = useConfirm(() => onConfirm(name.trim()));
  const ready = name.trim() !== "" && !busy;
  return (
    <Modal onDismiss={onCancel} labelledBy="rm-library-name-title">
      <h2 id="rm-library-name-title" className="dialog-title">
        {title}
      </h2>
      <p className="dialog-body">
        Folder: <strong>{folderName}</strong>
      </p>
      <label className="field">
        <span className="field-label">Name</span>
        <input
          type="text"
          value={name}
          maxLength={80}
          autoFocus
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && ready) void confirm();
          }}
        />
      </label>
      {error && <p className="text-sm text-danger">{error}</p>}
      <DialogActions
        busy={busy}
        confirmLabel={confirmLabel}
        disabled={!name.trim()}
        onConfirm={() => void confirm()}
        onCancel={onCancel}
      />
    </Modal>
  );
}

export function RemoveLibraryDialog({
  name,
  onConfirm,
  onCancel,
}: {
  name: string;
  onConfirm: () => Promise<void>;
  onCancel: () => void;
}) {
  const { busy, error, confirm } = useConfirm(onConfirm);
  return (
    <Modal onDismiss={onCancel} labelledBy="rm-library-remove-title">
      <h2 id="rm-library-remove-title" className="dialog-title">
        Remove “{name}”?
      </h2>
      <p className="dialog-body">
        It comes off this list only. Its folder and everything in it stay as
        they are, and you can add it again at any time.
      </p>
      {error && <p className="text-sm text-danger">{error}</p>}
      <DialogActions
        busy={busy}
        confirmLabel="Remove"
        disabled={false}
        onConfirm={() => void confirm()}
        onCancel={onCancel}
      />
    </Modal>
  );
}
