import { useEffect, useState } from "react";
import { ExternalLink, FileUp, Upload } from "lucide-react";
import type { Library, ImportPreview, BibImportRow } from "../lib/library";
import type { EntryMeta } from "../lib/bibcore";
import { describeError } from "../lib/errors";
import { pickLocalFile } from "../lib/pickLocalFile";
import { Modal } from "./Modal";
import { DialogActions, PreviewEditor } from "./PreviewEditor";
import { BatchImportView } from "./BatchImportView";
import { BibImportView } from "./BibImportView";
import type { ReceivedClip } from "../lib/clip";

/** The libraries an import can go into, and how to open one that isn't on screen. */
export interface ImportTargets {
  libraries: { id: string; name: string }[];
  /** The library on screen, which `library` is. */
  activeId: string;
  /** Opens another library for this import, asking the browser for access to its folder if needed; rejects with the reason it can't. */
  open: (id: string) => Promise<Library>;
}

interface ImportDialogProps {
  library: Library;
  /** Offers a choice of library when there is more than one; the one on screen is chosen at first. */
  targets?: ImportTargets;
  /** Set when opened by dropping files onto the list: the file tab starts on them at once, or the BibTeX tab on a single .bib. */
  initialFiles: File[] | null;
  /** Set when the bookmarklet sent a page's reference: the dialog previews that instead of offering its tabs. */
  clip?: ReceivedClip | null;
  onClose: () => void;
  /** citekeys of what was added, to select; `message` overrides the default "Added @X." wording (the batch view's own summary line); `warning` is what the save could not do. */
  onImported: (
    citekeys: string[],
    message?: string,
    warning?: string | null,
  ) => void;
  /** A duplicate's "View existing entry" action. */
  onViewExisting: (citekey: string) => void;
  /** What was added to another library than the one on screen, by name, in place of onImported. */
  onImportedElsewhere?: (
    libraryName: string,
    citekeys: string[],
    message?: string,
    warning?: string | null,
  ) => void;
}

const TABS = {
  file: "By file",
  doi: "By DOI",
  bibtex: "BibTeX",
  manual: "Manual",
};

type Tab = keyof typeof TABS;

export function ImportDialog({
  library: activeLibrary,
  targets,
  initialFiles,
  clip,
  onClose,
  onImported: onImportedHere,
  onViewExisting: onViewExistingHere,
  onImportedElsewhere,
}: ImportDialogProps) {
  const [target, setTarget] = useState<{ id: string; library: Library }>(
    () => ({ id: targets?.activeId ?? "", library: activeLibrary }),
  );
  const [opening, setOpening] = useState(false);
  const [targetError, setTargetError] = useState<string | null>(null);
  const library = target.library;
  const elsewhere = targets && target.id !== targets.activeId;
  const targetName =
    targets?.libraries.find((l) => l.id === target.id)?.name ?? "";
  const onImported = elsewhere
    ? (citekeys: string[], message?: string, warning?: string | null) =>
        onImportedElsewhere?.(targetName, citekeys, message, warning)
    : onImportedHere;
  // A duplicate in another library can't be shown from here.
  const onViewExisting = elsewhere ? undefined : onViewExistingHere;

  async function chooseTarget(id: string) {
    if (!targets || id === target.id) return;
    setTargetError(null);
    if (id === targets.activeId) {
      setTarget({ id, library: activeLibrary });
      return;
    }
    setOpening(true);
    try {
      setTarget({ id, library: await targets.open(id) });
    } catch (error) {
      setTargetError(describeError(error));
    } finally {
      setOpening(false);
    }
  }

  const targetPicker = targets && targets.libraries.length > 1 && (
    <div className="stack xxs">
      <label className="row xs nowrap text-sm">
        <span className="field-label">Add to</span>
        <select
          className="grow"
          aria-label="Add to library"
          value={target.id}
          disabled={opening}
          onChange={(e) => void chooseTarget(e.target.value)}
        >
          {targets.libraries.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name}
            </option>
          ))}
        </select>
      </label>
      {targetError && (
        <p className="text-sm text-danger" role="alert">
          {targetError}
        </p>
      )}
    </div>
  );
  // Another app's export, dropped to copy its references in: attached as a file, it would make one reference of a whole library.
  const droppedBib =
    initialFiles?.length === 1 && /\.bib$/i.test(initialFiles[0].name)
      ? initialFiles[0]
      : null;
  const [tab, setTab] = useState<Tab>(droppedBib ? "bibtex" : "file");

  if (clip) {
    return (
      <Modal onDismiss={onClose} labelledBy="rm-import-title" size="wide">
        <h2 id="rm-import-title" className="dialog-title">
          Add from {new URL(clip.clip.url).hostname}
        </h2>
        {targetPicker}
        <ClipImport
          key={target.id}
          library={library}
          clip={clip}
          onImported={onImported}
          onViewExisting={onViewExisting}
          onCancel={onClose}
        />
      </Modal>
    );
  }

  return (
    <Modal onDismiss={onClose} labelledBy="rm-import-title" size="wide">
      <h2 id="rm-import-title" className="dialog-title">
        Add a reference
      </h2>
      {targetPicker}
      <div className="rm-tabs" role="tablist" aria-label="Import method">
        {(Object.keys(TABS) as Tab[]).map((value) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={tab === value}
            onClick={() => setTab(value)}
          >
            {TABS[value]}
          </button>
        ))}
      </div>

      {tab === "file" && (
        <FileTab
          key={target.id}
          library={library}
          initialFiles={droppedBib ? null : initialFiles}
          onImported={onImported}
          onViewExisting={onViewExisting}
          onCancel={onClose}
        />
      )}
      {tab === "bibtex" && (
        <BibtexTab
          key={target.id}
          library={library}
          initialFile={droppedBib}
          onImported={onImported}
          onCancel={onClose}
        />
      )}
      {tab === "doi" && (
        <DoiTab
          key={target.id}
          library={library}
          onImported={onImported}
          onViewExisting={onViewExisting}
          onCancel={onClose}
        />
      )}
      {tab === "manual" && (
        <ManualTab
          key={target.id}
          library={library}
          onImported={onImported}
          onViewExisting={onViewExisting}
          onCancel={onClose}
        />
      )}
    </Modal>
  );
}

/** No file yet shows the picker, one file the preview editor, several the batch view. */
function FileTab({
  library,
  initialFiles,
  onImported,
  onViewExisting,
  onCancel,
}: {
  library: Library;
  initialFiles: File[] | null;
  onImported: (
    citekeys: string[],
    message?: string,
    warning?: string | null,
  ) => void;
  onViewExisting?: (citekey: string) => void;
  onCancel: () => void;
}) {
  const [files, setFiles] = useState<File[]>(() => initialFiles ?? []);

  if (files.length > 1) {
    return (
      <BatchImportView
        library={library}
        files={files}
        onImported={onImported}
        onCancel={onCancel}
      />
    );
  }

  if (files.length === 1) {
    return (
      <SingleFileImport
        library={library}
        file={files[0]}
        onImported={onImported}
        onViewExisting={onViewExisting}
        onChooseAgain={setFiles}
        onCancel={onCancel}
      />
    );
  }

  return (
    <div className="stack">
      <FilePicker onChoose={setFiles} />
      <DialogActions
        busy={false}
        confirmLabel="Add to library"
        disabled
        onConfirm={() => {}}
        onCancel={onCancel}
      />
    </div>
  );
}

/** A drop zone that is also the file picker: PDFs dropped on it, or chosen through it. */
function FilePicker({ onChoose }: { onChoose: (files: File[]) => void }) {
  const [over, setOver] = useState(false);
  return (
    <label
      className={`rm-drop-zone${over ? " rm-drop-target" : ""}`}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        const dropped = Array.from(e.dataTransfer.files);
        setOver(false);
        if (!dropped.length) return;
        e.preventDefault();
        onChoose(dropped);
      }}
    >
      <Upload size={20} aria-hidden="true" />
      <span>
        Drop PDFs here, or{" "}
        <span className="rm-drop-zone-link">choose files…</span>
      </span>
      <span className="text-xs text-muted">
        The DOI is read from each PDF to fill in its details.
      </span>
      <input
        type="file"
        multiple
        hidden
        onChange={(e) => {
          const selected = Array.from(e.target.files ?? []);
          if (selected.length) onChoose(selected);
        }}
      />
    </label>
  );
}

/** Today's single-file flow: sniff/enrich/dedupe one file, then PreviewEditor as usual. */
function SingleFileImport({
  library,
  file,
  onImported,
  onViewExisting,
  onChooseAgain,
  onCancel,
}: {
  library: Library;
  file: File;
  onImported: (
    citekeys: string[],
    message?: string,
    warning?: string | null,
  ) => void;
  onViewExisting?: (citekey: string) => void;
  /** After a file that can't be imported, so another can be picked without closing the dialog. */
  onChooseAgain: (files: File[]) => void;
  onCancel: () => void;
}) {
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    // Reading `file` is the async I/O an effect is for, not derived state echoed back.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLoading(true);
    setError(null);
    library
      .prepareFileImport(file)
      .then((p) => {
        if (!cancelled) setPreview(p);
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(describeError(e));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file]);

  if (preview) {
    return (
      <PreviewEditor
        library={library}
        initial={preview}
        file={file}
        onCancel={onCancel}
        onViewExisting={onViewExisting}
        onAttachToExisting={async (citekey, file) => {
          await library.attachFile(citekey, file);
          onImported([citekey], `Added the PDF to @${citekey}.`);
        }}
        onConfirm={async (meta, pickedFile) => {
          const result = await library.confirmImport(meta, pickedFile);
          onImported([result.citekey], undefined, result.warning);
        }}
      />
    );
  }

  return (
    <div className="stack">
      {loading && (
        <p className="row text-sm text-muted">
          <span className="spinner" aria-hidden="true" /> Reading the file…
        </p>
      )}
      {error && <p className="text-sm text-danger">{error}</p>}
      {error && <FilePicker onChoose={onChooseAgain} />}
      <DialogActions
        busy={false}
        confirmLabel="Add to library"
        disabled
        onConfirm={() => {}}
        onCancel={onCancel}
      />
    </div>
  );
}

/** A page's reference, sent by the bookmarklet: looked up and checked, then PreviewEditor as usual, with the PDF it brought attached, or a way to attach one and why it didn't come. */
function ClipImport({
  library,
  clip,
  onImported,
  onViewExisting,
  onCancel,
}: {
  library: Library;
  clip: ReceivedClip;
  onImported: (
    citekeys: string[],
    message?: string,
    warning?: string | null,
  ) => void;
  onViewExisting?: (citekey: string) => void;
  onCancel: () => void;
}) {
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    library
      .prepareClipImport(clip.clip, clip.pdf)
      .then((p) => {
        if (!cancelled) setPreview(p);
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(describeError(e));
      });
    return () => {
      cancelled = true;
    };
  }, [library, clip]);

  if (preview) {
    return (
      <PreviewEditor
        library={library}
        initial={preview}
        file={clip.pdf}
        attachable={!clip.pdf}
        fileHint={
          clip.clip.pdfNote && (
            <span className="text-sm text-muted">{clip.clip.pdfNote}</span>
          )
        }
        onCancel={onCancel}
        onViewExisting={onViewExisting}
        onAttachToExisting={async (citekey, file) => {
          await library.attachFile(citekey, file);
          onImported([citekey], `Added the PDF to @${citekey}.`);
        }}
        onConfirm={async (meta, pickedFile) => {
          const result = await library.confirmImport(meta, pickedFile);
          onImported([result.citekey], undefined, result.warning);
        }}
      />
    );
  }

  return (
    <div className="stack">
      {error ? (
        <p className="text-sm text-danger">{error}</p>
      ) : (
        <p className="row text-sm text-muted">
          <span className="spinner" aria-hidden="true" /> Looking up the
          reference…
        </p>
      )}
      <DialogActions
        busy={false}
        confirmLabel="Add to library"
        disabled
        onConfirm={() => {}}
        onCancel={onCancel}
      />
    </div>
  );
}

function DoiTab({
  library,
  onImported,
  onViewExisting,
  onCancel,
}: {
  library: Library;
  onImported: (
    citekeys: string[],
    message?: string,
    warning?: string | null,
  ) => void;
  onViewExisting?: (citekey: string) => void;
  onCancel: () => void;
}) {
  const [doi, setDoi] = useState("");
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function lookup() {
    setLoading(true);
    setError(null);
    try {
      setPreview(await library.prepareDoiImport(doi));
    } catch (e) {
      setError(describeError(e));
    } finally {
      setLoading(false);
    }
  }

  if (preview) {
    return (
      <PreviewEditor
        library={library}
        initial={preview}
        file={null}
        attachable
        fileHint={preview.meta.doi && <ArticleLink doi={preview.meta.doi} />}
        onCancel={onCancel}
        onViewExisting={onViewExisting}
        onConfirm={async (meta, attached) => {
          const result = await library.confirmImport(meta, attached);
          onImported([result.citekey], undefined, result.warning);
        }}
      />
    );
  }

  return (
    <div className="stack">
      <label className="field">
        <span className="field-label">DOI</span>
        <input
          type="text"
          placeholder="10.1000/xyz123"
          value={doi}
          onChange={(e) => setDoi(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") void lookup();
          }}
        />
      </label>
      {error && <p className="text-sm text-danger">{error}</p>}
      <DialogActions
        busy={loading}
        confirmLabel="Look up"
        disabled={!doi.trim()}
        onConfirm={() => void lookup()}
        onCancel={onCancel}
      />
    </div>
  );
}

/** Where a reference added by DOI can be read, in a new tab, to download its PDF from and attach it. The app can't fetch the PDF itself: publishers' sites send no CORS headers, and an open-access lookup would add another third-party service to connect-src, left out by choice. */
function ArticleLink({ doi }: { doi: string }) {
  // Each segment encoded, the slashes kept: a DOI may hold "#", "?" or "%", which would otherwise end or change the path.
  const href = `https://doi.org/${doi.split("/").map(encodeURIComponent).join("/")}`;
  return (
    <p className="row xs text-sm">
      <a
        className="row xxs nowrap"
        href={href}
        target="_blank"
        rel="noopener noreferrer"
      >
        Open the article
        <ExternalLink size={14} aria-hidden="true" />
      </a>
      <span className="text-muted">
        Download its PDF there, then attach it here.
      </span>
    </p>
  );
}

/** Another app's library, as a .bib file it exported or BibTeX pasted in: its entries are checked, then BibImportView copies the new ones in. */
function BibtexTab({
  library,
  initialFile,
  onImported,
  onCancel,
}: {
  library: Library;
  initialFile: File | null;
  onImported: (
    citekeys: string[],
    message?: string,
    warning?: string | null,
  ) => void;
  onCancel: () => void;
}) {
  const [text, setText] = useState("");
  const [rows, setRows] = useState<BibImportRow[] | null>(null);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function check(source: File | string) {
    setReading(true);
    setError(null);
    try {
      const checked = await library.prepareBibImport(source);
      if (checked.length) setRows(checked);
      else setError("No BibTeX entries were found.");
    } catch (e) {
      setError(describeError(e));
    } finally {
      setReading(false);
    }
  }

  useEffect(() => {
    // Reading the dropped file is the async I/O an effect is for, not derived state echoed back.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (initialFile) void check(initialFile);
    // Once, for the file this tab was opened with.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (rows) {
    return (
      <BibImportView
        library={library}
        rows={rows}
        onImported={onImported}
        onCancel={onCancel}
      />
    );
  }

  return (
    <div className="stack">
      <p className="text-sm text-muted">
        Copies the references in another app’s .bib file, such as a Zotero,
        Mendeley or JabRef export, into this library.
      </p>
      <button
        type="button"
        className="compact"
        disabled={reading}
        onClick={() =>
          void pickLocalFile(".bib").then((file) => {
            if (file) void check(file);
          })
        }
      >
        <FileUp size={14} aria-hidden="true" /> Choose a .bib file…
      </button>
      <label className="field">
        <span className="field-label">Or paste BibTeX</span>
        <textarea
          className="text-mono"
          rows={8}
          spellCheck={false}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      </label>
      {reading && (
        <p className="row text-sm text-muted">
          <span className="spinner" aria-hidden="true" /> Reading the entries…
        </p>
      )}
      {error && <p className="text-sm text-danger">{error}</p>}
      <DialogActions
        busy={false}
        confirmLabel="Check entries"
        disabled={reading || !text.trim()}
        onConfirm={() => void check(text)}
        onCancel={onCancel}
      />
    </div>
  );
}

const MANUAL_START: EntryMeta = { citekey: "", type: "article" };

function ManualTab({
  library,
  onImported,
  onViewExisting,
  onCancel,
}: {
  library: Library;
  onImported: (
    citekeys: string[],
    message?: string,
    warning?: string | null,
  ) => void;
  onViewExisting?: (citekey: string) => void;
  onCancel: () => void;
}) {
  // Computed once at mount: PreviewEditor owns the editing state from here.
  const [preview] = useState(() => library.prepareManualImport(MANUAL_START));
  return (
    <PreviewEditor
      library={library}
      initial={preview}
      file={null}
      attachable
      onCancel={onCancel}
      onViewExisting={onViewExisting}
      onConfirm={async (meta, attached) => {
        const result = await library.confirmImport(meta, attached);
        onImported([result.citekey], undefined, result.warning);
      }}
    />
  );
}
