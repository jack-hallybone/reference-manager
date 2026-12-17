import { useEffect, useState } from "react";
import type { Library, ImportPreview, EnrichmentSource } from "../lib/library";
import { describeError } from "../lib/errors";
import { DialogActions } from "./PreviewEditor";

type RowState =
  | { kind: "checking" }
  | { kind: "ready"; preview: ImportPreview }
  | { kind: "duplicate"; preview: ImportPreview }
  | { kind: "error"; message: string }
  | {
      kind: "added";
      citekey: string;
      filename: string | null;
      warning: string | null;
    }
  | { kind: "failed"; message: string };

interface Row {
  file: File;
  state: RowState;
}

/** Several files at once: each is checked up front, then one action adds every one that's ready. There's no per-file editor, since the detail panel edits an entry once it's added. */
export function BatchImportView({
  library,
  files,
  onImported,
  onCancel,
}: {
  library: Library;
  files: File[];
  onImported: (
    citekeys: string[],
    message?: string,
    warning?: string | null,
  ) => void;
  onCancel: () => void;
}) {
  const [rows, setRows] = useState<Row[]>(() =>
    files.map((file) => ({ file, state: { kind: "checking" } })),
  );
  const [phase, setPhase] = useState<
    "checking" | "reviewing" | "importing" | "done"
  >("checking");
  const [summary, setSummary] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const [addedCitekeys, setAddedCitekeys] = useState<string[]>([]);

  useEffect(() => {
    let cancelled = false;
    library
      .prepareBatchImport(files)
      .then((prepared) => {
        if (cancelled) return;
        setRows(
          prepared.map(({ file, preview, error }): Row => {
            if (error || !preview) {
              return {
                file,
                state: {
                  kind: "error",
                  message: error ?? "Could not prepare this file.",
                },
              };
            }
            return {
              file,
              state: preview.duplicate
                ? { kind: "duplicate", preview }
                : { kind: "ready", preview },
            };
          }),
        );
        setPhase("reviewing");
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        const message = describeError(e);
        setRows(
          files.map((file) => ({ file, state: { kind: "error", message } })),
        );
        setPhase("reviewing");
      });
    return () => {
      cancelled = true;
    };
    // Runs once against the files this view was opened with; a changed `files` prop would need a new view, not a re-check.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const addable = rows.filter((r) => r.state.kind === "ready");

  async function addAll() {
    setPhase("importing");
    const added: string[] = [];
    let skipped = 0;
    let failed = 0;
    let withoutFile = 0;
    const warnings = new Set<string>();
    const next = [...rows];
    for (let i = 0; i < next.length; i++) {
      const state = next[i].state;
      if (state.kind === "duplicate") {
        skipped += 1;
        continue;
      }
      if (state.kind !== "ready") {
        if (state.kind === "error") failed += 1;
        continue;
      }
      try {
        // One write per file: each confirmImport is its own transaction, so one bad file can't roll back the ones already added.
        const result = await library.confirmImport(
          state.preview.meta,
          next[i].file,
        );
        next[i] = { ...next[i], state: { kind: "added", ...result } };
        added.push(result.citekey);
        // Every row here has a file, so no filename back means the entry was saved without it.
        if (!result.filename) withoutFile += 1;
        if (result.warning) warnings.add(result.warning);
      } catch (e) {
        next[i] = {
          ...next[i],
          state: { kind: "failed", message: describeError(e) },
        };
        failed += 1;
      }
      setRows([...next]);
    }
    const parts = [
      `Added ${added.length} reference${added.length === 1 ? "" : "s"}`,
    ];
    if (withoutFile)
      parts.push(
        `${withoutFile} without ${withoutFile === 1 ? "its" : "their"} file`,
      );
    if (skipped)
      parts.push(`skipped ${skipped} duplicate${skipped === 1 ? "" : "s"}`);
    if (failed) parts.push(`${failed} failed`);
    setSummary(`${parts.join("; ")}.`);
    setWarning([...warnings].join(" ") || null);
    setAddedCitekeys(added);
    setPhase("done");
  }

  return (
    <div className="stack">
      <div className="stack xs dialog-scroll">
        {rows.map((row, i) => (
          <BatchRow key={i} file={row.file} state={row.state} />
        ))}
      </div>
      {summary && <p className="text-sm">{summary}</p>}
      {phase === "done" ? (
        <div className="dialog-actions">
          <button
            type="button"
            className="primary"
            onClick={() =>
              onImported(addedCitekeys, summary ?? undefined, warning)
            }
          >
            Close
          </button>
        </div>
      ) : (
        <DialogActions
          busy={phase === "importing"}
          confirmLabel={
            phase === "checking"
              ? "Checking…"
              : `Add ${addable.length} reference${addable.length === 1 ? "" : "s"}`
          }
          disabled={phase === "checking" || addable.length === 0}
          onConfirm={() => void addAll()}
          onCancel={onCancel}
        />
      )}
    </div>
  );
}

function BatchRow({ file, state }: { file: File; state: RowState }) {
  return (
    <div className="stack xxs rm-batch-row">
      <div className="row nowrap">
        <span className="grow truncate text-sm" title={file.name}>
          {file.name}
        </span>
        <RowStatus state={state} />
      </div>
      {(state.kind === "ready" || state.kind === "duplicate") && (
        <span className="text-xs text-muted truncate">
          {state.preview.meta.title ?? "(untitled)"}
        </span>
      )}
    </div>
  );
}

function RowStatus({ state }: { state: RowState }) {
  switch (state.kind) {
    case "checking":
      return (
        <span className="row xs text-xs text-muted">
          <span className="spinner" aria-hidden="true" /> Checking…
        </span>
      );
    case "ready":
      return (
        <span className="text-xs text-muted">
          {enrichmentLabel(state.preview.enrichment)}
        </span>
      );
    case "duplicate":
      return (
        <span className="badge warning" title={state.preview.duplicate?.reason}>
          Duplicate
        </span>
      );
    case "error":
      return <span className="text-xs text-danger">{state.message}</span>;
    case "added":
      return state.filename ? (
        <span className="badge success">Added</span>
      ) : (
        <span className="badge warning" title={state.warning ?? undefined}>
          Added without its file
        </span>
      );
    case "failed":
      return <span className="text-xs text-danger">{state.message}</span>;
  }
}

function enrichmentLabel(source: EnrichmentSource): string {
  switch (source) {
    case "registrar":
      return "Metadata found";
    case "lookup-failed":
      return "DOI found, lookup failed";
    case "no-doi":
      return "No DOI; using file name";
    case "manual":
      return "Manual";
    case "page":
      return "From the page";
  }
}
