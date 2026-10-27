import { useState } from "react";
import type { Library, BibImportRow } from "../lib/library";
import { describeError } from "../lib/errors";
import { DialogActions } from "./PreviewEditor";

/** A .bib's entries as checked: one action copies every new one into the library in a single write, as BatchImportView adds files, and the rows then say what became of each. */
export function BibImportView({
  library,
  rows: checked,
  onImported,
  onCancel,
}: {
  library: Library;
  rows: BibImportRow[];
  onImported: (
    citekeys: string[],
    message?: string,
    warning?: string | null,
  ) => void;
  onCancel: () => void;
}) {
  const [rows, setRows] = useState(checked);
  const [phase, setPhase] = useState<"reviewing" | "importing" | "done">(
    "reviewing",
  );
  const [error, setError] = useState<string | null>(null);
  const addable = rows.filter((row) => row.status === "new").length;

  async function addAll() {
    setPhase("importing");
    setError(null);
    try {
      setRows(await library.confirmBibImport(rows));
      setPhase("done");
    } catch (e) {
      setError(describeError(e));
      setPhase("reviewing");
    }
  }

  const outcome = phase === "done" ? summarise(rows) : null;

  return (
    <div className="stack">
      <div className="stack xs dialog-scroll">
        {rows.map((row, i) => (
          <EntryRow key={i} row={row} />
        ))}
      </div>
      {outcome && <p className="text-sm">{outcome.message}</p>}
      {error && <p className="text-sm text-danger">{error}</p>}
      {outcome ? (
        <div className="dialog-actions">
          <button
            type="button"
            className="primary"
            onClick={() =>
              onImported(outcome.added, outcome.message, outcome.warning)
            }
          >
            Close
          </button>
        </div>
      ) : (
        <DialogActions
          busy={phase === "importing"}
          confirmLabel={`Add ${addable} reference${addable === 1 ? "" : "s"}`}
          disabled={addable === 0}
          onConfirm={() => void addAll()}
          onCancel={onCancel}
        />
      )}
    </div>
  );
}

/** The batch view's summary line, and what a person has to do about it: cite a new key, attach a file again. */
function summarise(rows: BibImportRow[]): {
  added: string[];
  message: string;
  warning: string | null;
} {
  const added = rows.filter((row) => row.status === "added");
  const renamed = added.filter((row) => row.renamedTo).length;
  const withoutFile = added.filter((row) => row.linkedFiles).length;
  const skipped = rows.filter((row) => row.status === "duplicate").length;
  const unreadable = rows.filter((row) => row.status === "unreadable").length;
  const parts = [
    `Added ${added.length} reference${added.length === 1 ? "" : "s"}`,
  ];
  if (renamed) parts.push(`${renamed} under a new key`);
  if (withoutFile)
    parts.push(
      `${withoutFile} without ${withoutFile === 1 ? "its" : "their"} file`,
    );
  if (skipped)
    parts.push(`skipped ${skipped} duplicate${skipped === 1 ? "" : "s"}`);
  if (unreadable) parts.push(`${unreadable} couldn't be read`);
  const warnings = [
    renamed &&
      `${renamed === 1 ? "One reference was" : `${renamed} references were`} added under a new citation key, so a document citing the old one needs the new one.`,
    withoutFile &&
      "Files the other app kept can't be reached from the browser, so their links weren't copied: attach each file to its reference.",
  ].filter(Boolean);
  return {
    added: added.map((row) => row.renamedTo ?? row.citekey ?? ""),
    message: `${parts.join("; ")}.`,
    warning: warnings.join(" ") || null,
  };
}

function EntryRow({ row }: { row: BibImportRow }) {
  const name = row.citekey ? `@${row.citekey}` : `Line ${row.line}`;
  return (
    <div className="stack xxs rm-batch-row">
      <div className="row nowrap">
        <span className="grow truncate text-sm" title={name}>
          {name}
        </span>
        <RowStatus row={row} />
      </div>
      {row.status === "unreadable" ? (
        <span className="text-xs text-danger">
          {row.citekey ? `Line ${row.line}: ${row.reason}` : row.reason}
        </span>
      ) : (
        <span className="text-xs text-muted truncate">
          {row.renamedTo && `As @${row.renamedTo} · `}
          {row.title ?? "(untitled)"}
        </span>
      )}
    </div>
  );
}

function RowStatus({ row }: { row: BibImportRow }) {
  switch (row.status) {
    case "new":
      return <span className="text-xs text-muted">New</span>;
    case "added":
      return row.linkedFiles ? (
        <span className="badge warning">Added without its file</span>
      ) : (
        <span className="badge success">Added</span>
      );
    case "duplicate":
      return (
        <span className="badge warning" title={row.reason ?? undefined}>
          Duplicate
        </span>
      );
    case "unreadable":
      return <span className="text-xs text-danger">Can’t be read</span>;
  }
}
