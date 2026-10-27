import { useEffect, useRef, useState, type RefObject } from "react";
import {
  ExternalLink,
  GripVertical,
  Paperclip,
  Pencil,
  RefreshCw,
  Trash2,
  X,
} from "lucide-react";
import type { Library } from "../lib/library";
import type { ReferenceEntry } from "../lib/entry";
import {
  applyEdits,
  checkTag,
  decodeLatex,
  decodeTexEscapes,
  editableFields,
  editableValue,
  fileNameOf,
  isProseField,
  type EditableField,
  type EntryMeta,
} from "../lib/bib-core";
import { describeError } from "../lib/errors";
import { orderFields } from "../lib/fieldOrder";
import {
  pickAndAttachFile,
  refreshReferenceFromDoi,
} from "../lib/referenceActions";
import { AddFieldRow, FieldRow } from "./FieldRows";
import type { MessageTone } from "./MessageList";
import { ReferenceActions } from "./ReferenceActions";

interface DetailPanelProps {
  /** The selected entries: one shows its full detail, several show the tags they share. */
  entries: ReferenceEntry[];
  library: Library;
  knownTags: string[];
  onOpenFile: (path: string) => void;
  onMessage: (text: string, tone: MessageTone) => void;
  /** Delete asks to delete the shown entries; the caller confirms it with DeleteReferencesDialog, as it does for the list's menu. */
  onDelete: () => void;
  /** A rename gives the entry a new key, so whatever holds the selection must follow it. */
  onRenamed: (from: string, to: string) => void;
}

export function DetailPanel({
  entries,
  library,
  knownTags,
  onOpenFile,
  onMessage,
  onDelete,
  onRenamed,
}: DetailPanelProps) {
  if (entries.length === 0) {
    return (
      <aside className="rm-detail rm-detail-empty panel raised text-muted">
        <p className="text-sm">Select a reference to see its details.</p>
      </aside>
    );
  }
  if (entries.length > 1) {
    return (
      <MultiEntryPanel
        entries={entries}
        library={library}
        knownTags={knownTags}
        onMessage={onMessage}
        onDelete={onDelete}
      />
    );
  }
  return (
    <SingleEntryPanel
      entry={entries[0]}
      library={library}
      knownTags={knownTags}
      onOpenFile={onOpenFile}
      onMessage={onMessage}
      onDelete={onDelete}
      onRenamed={onRenamed}
    />
  );
}

/** Tags every one of `entries` carries — the intersection, in the first entry's own tag order. */
function sharedTags(entries: readonly ReferenceEntry[]): string[] {
  const [first, ...rest] = entries;
  if (!first) return [];
  return first.tags.filter((tag) => rest.every((e) => e.tags.includes(tag)));
}

function MultiEntryPanel({
  entries,
  library,
  knownTags,
  onMessage,
  onDelete,
}: {
  entries: ReferenceEntry[];
  library: Library;
  knownTags: string[];
  onMessage: (text: string, tone: MessageTone) => void;
  onDelete: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const citekeys = entries.map((e) => e.citekey);
  const shared = sharedTags(entries);

  async function run(action: () => Promise<void>, failureText: string) {
    setBusy(true);
    try {
      await action();
    } catch (error) {
      onMessage(`${failureText}: ${describeError(error)}`, "danger");
    } finally {
      setBusy(false);
    }
  }

  return (
    <aside
      className="rm-detail panel raised"
      aria-label={`${entries.length} references selected`}
    >
      <div className="rm-pane-header">
        <ReferenceActions entries={entries} onMessage={onMessage} />
      </div>
      <div className="rm-detail-body stack">
        <p className="text-sm">{entries.length} references selected</p>
        <TagEditor
          tags={shared}
          busy={busy}
          knownTags={knownTags}
          onAdd={(tag) =>
            run(() => library.addTagToAll(citekeys, tag), "Could not add tag")
          }
          onRemove={(tag) =>
            run(
              () => library.removeTagFromAll(citekeys, tag),
              "Could not remove tag",
            )
          }
        />

        <hr />

        <DeleteButton busy={busy} onClick={onDelete} />
      </div>
    </aside>
  );
}

function SingleEntryPanel({
  entry,
  library,
  knownTags,
  onOpenFile,
  onMessage,
  onDelete,
  onRenamed,
}: {
  entry: ReferenceEntry;
  library: Library;
  knownTags: string[];
  onOpenFile: (path: string) => void;
  onMessage: (text: string, tone: MessageTone) => void;
  onDelete: () => void;
  onRenamed: (from: string, to: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  // The field a save just landed for (a brief confirmation flash); scoped by citekey so switching entries can't leave a stale checkmark on a same-named field.
  const [savedField, setSavedField] = useState<{
    citekey: string;
    name: string;
  } | null>(null);
  const savedTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  useEffect(() => () => clearTimeout(savedTimer.current), []);
  // Every save remounts InlineFields (see its key), which would drop the field a Tab had just moved to and any added field still empty, so both live here.
  const focusAfterSave = useRef<string | null>(null);
  const [addedFields, setAddedFields] = useState<{
    citekey: string;
    names: string[];
  }>({ citekey: entry.citekey, names: [] });
  const added = addedFields.citekey === entry.citekey ? addedFields.names : [];
  // Every field shown, in a row or in a section of its own, so Add a field never offers one twice: "keywords" reads as already shown, since Tags edits it.
  const shownNames = [
    ...editableFields(entryToMeta(entry), added).map((f) => f.name),
    ...HANDLED_ELSEWHERE,
  ];

  function markSaved(citekey: string, name: string) {
    setSavedField({ citekey, name });
    clearTimeout(savedTimer.current);
    savedTimer.current = setTimeout(() => setSavedField(null), 1500);
  }

  async function run(action: () => Promise<void>, failureText: string) {
    setBusy(true);
    try {
      await action();
    } catch (error) {
      onMessage(`${failureText}: ${describeError(error)}`, "danger");
    } finally {
      setBusy(false);
    }
  }

  /** run() for an action shared with the list's menu (see referenceActions), which reports its own outcome. */
  async function runShared(action: Promise<void>) {
    setBusy(true);
    try {
      await action;
    } finally {
      setBusy(false);
    }
  }

  /** The DOI as it would be written, or why it can't be: one another entry already has would stop the whole library opening. */
  function checkDoi(raw: string): DoiCheck {
    const result = applyEdits(
      entryToMeta(entry),
      { doi: raw },
      { deriveCitekey: false },
    );
    if (result.errors.length) return { error: result.errors[0] };
    const doi = result.meta?.doi;
    if (!doi) return { error: "Enter a DOI, such as 10.1000/xyz123." };
    const holder = library
      .getSnapshot()
      .entries.find((e) => e.citekey !== entry.citekey && e.doi === doi);
    if (holder) return { error: `@${holder.citekey} already has this DOI.` };
    return { doi, unchanged: result.edited.length === 0 };
  }

  return (
    <aside
      className="rm-detail panel raised"
      aria-label={`Details for ${entry.citekey}`}
    >
      <div className="rm-pane-header">
        <ReferenceActions entries={[entry]} onMessage={onMessage} />
      </div>
      <div className="rm-detail-body stack">
        {/* One grid, so every row's name sits in the same column: the bibliographic fields, then the DOI, Add a field, and the citation key and web address, which have controls of their own. */}
        <div className="rm-field-grid">
          <InlineFields
            // Remounts (fresh local state) whenever the selected entry's text changes, by this app or by another tool that leaves modificationdate alone, so a field never shows, and on blur writes back, a value the file no longer holds.
            key={`${entry.citekey}:${entry.raw.raw}`}
            entry={entry}
            library={library}
            busy={busy}
            setBusy={setBusy}
            savedField={savedField}
            onSaved={markSaved}
            onMessage={onMessage}
            added={added}
            focusAfterSaveRef={focusAfterSave}
          />

          <div className="rm-field-row">
            <span className="field-label">DOI</span>
            <DoiControl
              // Fresh local state whenever the saved DOI changes, here or in another tool.
              key={`${entry.citekey}:${entry.doi ?? ""}`}
              doi={entry.doi}
              busy={busy}
              checkDoi={checkDoi}
              onSave={(doi) =>
                run(async () => {
                  await library.applyEditedFields(
                    entry.citekey,
                    { ...entryToMeta(entry), doi },
                    ["doi"],
                  );
                  try {
                    const changed = await library.refreshFromDoi(entry.citekey);
                    onMessage(
                      `Saved the DOI and refreshed ${changed.length} field(s) from it.`,
                      "success",
                    );
                  } catch (error) {
                    onMessage(
                      `Saved the DOI, but could not refresh from it: ${describeError(error)}`,
                      "warning",
                    );
                  }
                }, "Could not save the DOI")
              }
              onRefresh={() =>
                void runShared(
                  refreshReferenceFromDoi(library, entry.citekey, onMessage),
                )
              }
            />
          </div>

          <AddFieldRow
            // Emptied whenever another entry is shown, as the rows above are.
            key={entry.citekey}
            id="rm-detail--new-field"
            shownNames={shownNames}
            onAdd={(name) => {
              focusAfterSave.current = `rm-detail-${name}`;
              setAddedFields({
                citekey: entry.citekey,
                names: [...added, name],
              });
            }}
          />

          <div className="rm-field-row">
            <span className="field-label">Citation key</span>
            <RenameControl
              // Closed, holding this entry's own key, whenever another entry is shown.
              key={entry.citekey}
              citekey={entry.citekey}
              busy={busy}
              onRename={(next) =>
                run(async () => {
                  const renamed = await library.rename(entry.citekey, next);
                  onRenamed(entry.citekey, renamed);
                }, "Could not rename")
              }
            />
          </div>

          {entry.url && (
            <div className="rm-field-row">
              <span className="field-label">URL</span>
              <a
                href={entry.url}
                target="_blank"
                rel="noreferrer"
                className="truncate"
                title={entry.url}
              >
                {entry.url}
              </a>
            </div>
          )}
        </div>

        <TagEditor
          // A tag half-typed for one entry is not added to the next.
          key={entry.citekey}
          tags={entry.tags}
          busy={busy}
          knownTags={knownTags}
          onAdd={(tag) =>
            run(() => library.addTag(entry.citekey, tag), "Could not add tag")
          }
          onRemove={(tag) =>
            run(
              () => library.removeTag(entry.citekey, tag),
              "Could not remove tag",
            )
          }
        />

        <FileSection
          entry={entry}
          library={library}
          busy={busy}
          setBusy={setBusy}
          onOpenFile={onOpenFile}
          onMessage={onMessage}
        />

        <hr />

        <DeleteButton busy={busy} onClick={onDelete} />
      </div>
    </aside>
  );
}

function initialFieldValues(
  base: EntryMeta,
  fields: EditableField[],
): Record<string, string> {
  // Null-prototype for the same reason entryToMeta is: a field named e.g. "__proto__" must round-trip, not vanish into the inherited setter.
  const values: Record<string, string> = Object.create(null) as Record<
    string,
    string
  >;
  for (const field of fields)
    values[field.name] = editableValue(base[field.name], field.name);
  return values;
}

// Each already has a place of its own in the panel (the DOI's row, with Refresh; keywords' Tags editor); a field row for it would duplicate that or, for keywords, bypass the Tags editor's own validation.
const HANDLED_ELSEWHERE = ["doi", "keywords"];
const HANDLED_ELSEWHERE_SET = new Set(HANDLED_ELSEWHERE);

/** The bibliographic fields, as rows of the panel's grid (see FieldRows), inline-editable and saved on blur (no edit mode, no Save button); always shows title/author/journal/year, even blank — see HANDLED_ELSEWHERE for what's left out. */
function InlineFields({
  entry,
  library,
  busy,
  setBusy,
  savedField,
  onSaved,
  onMessage,
  added,
  focusAfterSaveRef,
}: {
  entry: ReferenceEntry;
  library: Library;
  busy: boolean;
  setBusy: (busy: boolean) => void;
  savedField: { citekey: string; name: string } | null;
  onSaved: (citekey: string, name: string) => void;
  onMessage: (text: string, tone: MessageTone) => void;
  /** Fields added with "Add a field" and not yet saved. */
  added: string[];
  /** The id of the control to focus once the save in progress has remounted this form. */
  focusAfterSaveRef: RefObject<string | null>;
}) {
  const base = entryToMeta(entry);
  const fields = orderFields(
    editableFields(base, added).filter(
      (f) => !HANDLED_ELSEWHERE_SET.has(f.name),
    ),
  );
  const [values, setValues] = useState<Record<string, string>>(() =>
    initialFieldValues(base, fields),
  );
  const [errors, setErrors] = useState<Record<string, string | null>>({});

  // After every render, since a save's remount and a newly added field both leave a focus to put back once nothing is disabled.
  useEffect(() => {
    const id = focusAfterSaveRef.current;
    if (busy || !id) return;
    focusAfterSaveRef.current = null;
    document.getElementById(id)?.focus();
  });

  /** The control the focus is moving to, if it is one of this panel's own: a field's id is "rm-detail-" and its name; the other controls a field can Tab to take "rm-detail--", which no field name can produce. */
  function fieldIdOf(next: EventTarget | null): string | null {
    return next instanceof HTMLElement && next.id.startsWith("rm-detail-")
      ? next.id
      : null;
  }

  // The value comes with the commit, since a select's change lands before it has reached `values`.
  async function commit(name: string, raw: string, refocusId: string | null) {
    // Untouched: the box still holds what it was rendered with, so leaving it writes nothing and refuses nothing; compared with the stored value instead, one the box shows differently (a soft hyphen as a space, say) would be rewritten as shown.
    if (raw === editableValue(base[name], name)) {
      setErrors((e) => ({ ...e, [name]: null }));
      return;
    }
    const result = applyEdits(base, { [name]: raw }, { deriveCitekey: false });
    if (result.errors.length) {
      setErrors((e) => ({ ...e, [name]: result.errors[0] }));
      return;
    }
    setErrors((e) => ({ ...e, [name]: null }));
    if (!result.meta || result.edited.length === 0) return;
    focusAfterSaveRef.current = refocusId;
    setBusy(true);
    try {
      await library.applyEditedFields(
        entry.citekey,
        result.meta,
        result.edited,
      );
      onSaved(entry.citekey, name);
    } catch (error) {
      onMessage(`Could not save ${name}: ${describeError(error)}`, "danger");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {fields.map((field) => (
        <FieldRow
          key={field.name}
          field={field}
          id={`rm-detail-${field.name}`}
          value={values[field.name] ?? ""}
          error={errors[field.name]}
          saved={
            savedField?.citekey === entry.citekey &&
            savedField.name === field.name
          }
          disabled={busy}
          onChange={(value) =>
            setValues((v) => ({ ...v, [field.name]: value }))
          }
          onCommit={(value, next) =>
            void commit(field.name, value, fieldIdOf(next))
          }
        />
      ))}
    </>
  );
}

function TagEditor({
  tags,
  busy,
  knownTags,
  onAdd,
  onRemove,
}: {
  tags: string[];
  busy: boolean;
  knownTags: string[];
  onAdd: (tag: string) => void;
  onRemove: (tag: string) => void;
}) {
  const [draft, setDraft] = useState("");
  const problem = draft.trim() ? checkTag(draft.trim()) : null;
  const inputRef = useRef<HTMLInputElement>(null);
  const suggestions = knownTags.filter((tag) => !tags.includes(tag));

  function submit() {
    const tag = draft.trim();
    if (!tag || checkTag(tag)) return;
    onAdd(tag);
    setDraft("");
    // Chain-adding several tags shouldn't need a click back into the box between each one.
    inputRef.current?.focus();
  }

  return (
    <div className="stack xxs">
      <span className="field-label">Tags</span>
      <div className="row xs">
        {tags.map((tag) => (
          <span key={tag} className="badge rm-tag-chip">
            {tag}
            <button
              type="button"
              className="icon-button ghost xs"
              aria-label={`Remove tag ${tag}`}
              disabled={busy}
              onClick={() => onRemove(tag)}
            >
              <X size={10} />
            </button>
          </span>
        ))}
      </div>
      <div className="row xs nowrap">
        <input
          ref={inputRef}
          type="text"
          list="rm-tag-suggestions"
          placeholder="phd/chapter2"
          value={draft}
          disabled={busy}
          aria-invalid={problem ? "true" : "false"}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") submit();
          }}
        />
        <datalist id="rm-tag-suggestions">
          {suggestions.map((tag) => (
            <option key={tag} value={tag} />
          ))}
        </datalist>
        <button
          type="button"
          className="compact"
          disabled={busy || !draft.trim()}
          onClick={submit}
        >
          Add
        </button>
      </div>
      {problem && <span className="text-xs text-danger">{problem}</span>}
    </div>
  );
}

/** An entry's linked files, primary-first, draggable to reorder when there's more than one (most entries only ever have one). */
function FileSection({
  entry,
  library,
  busy,
  setBusy,
  onOpenFile,
  onMessage,
}: {
  entry: ReferenceEntry;
  library: Library;
  busy: boolean;
  setBusy: (busy: boolean) => void;
  onOpenFile: (path: string) => void;
  onMessage: (text: string, tone: MessageTone) => void;
}) {
  const [dragPath, setDragPath] = useState<string | null>(null);
  const [dragOverPath, setDragOverPath] = useState<string | null>(null);

  function dropOn(overPath: string) {
    const paths = entry.files.map((f) => f.path);
    const from = paths.indexOf(dragPath ?? "");
    const to = paths.indexOf(overPath);
    if (from === -1 || to === -1 || from === to) return;
    const next = [...paths];
    next.splice(from, 1);
    next.splice(to, 0, paths[from]);
    void library
      .reorderFiles(entry.citekey, next)
      .catch((error: unknown) =>
        onMessage(`Could not reorder files: ${describeError(error)}`, "danger"),
      );
  }

  return (
    <div className="stack xxs">
      <span className="field-label">Files</span>
      {entry.files.length > 0 && (
        <ul className="list" style={{ border: 0 }}>
          {entry.files.map((f, i) => {
            const name = fileNameOf(f.path) ?? f.path;
            const reorderable = entry.files.length > 1;
            return (
              <li
                key={f.path}
                draggable={reorderable}
                className={`list-item row xs nowrap${dragOverPath === f.path ? " rm-drop-target" : ""}`}
                onDragStart={() => setDragPath(f.path)}
                onDragOver={(e) => {
                  if (!dragPath) return;
                  e.preventDefault();
                  setDragOverPath(f.path);
                }}
                onDragLeave={() => setDragOverPath(null)}
                onDrop={(e) => {
                  e.preventDefault();
                  dropOn(f.path);
                  setDragPath(null);
                  setDragOverPath(null);
                }}
                onDragEnd={() => {
                  setDragPath(null);
                  setDragOverPath(null);
                }}
              >
                {reorderable && (
                  <GripVertical
                    size={14}
                    className="text-muted"
                    aria-hidden="true"
                  />
                )}
                <span className="grow truncate text-sm">
                  {name}
                  {i === 0 && reorderable && (
                    <span className="text-muted text-xs"> · primary</span>
                  )}
                </span>
                <button
                  type="button"
                  className="icon-button ghost xs"
                  aria-label={`Open ${name}`}
                  disabled={busy}
                  onClick={() => onOpenFile(f.path)}
                >
                  <ExternalLink size={14} />
                </button>
                <button
                  type="button"
                  className="icon-button ghost xs"
                  aria-label={`Remove ${name}`}
                  disabled={busy}
                  onClick={() =>
                    library
                      .removeEntryFile(entry.citekey, f.path)
                      .catch((error: unknown) =>
                        onMessage(
                          `Could not remove file: ${describeError(error)}`,
                          "danger",
                        ),
                      )
                  }
                >
                  <X size={14} />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <button
        type="button"
        className="compact"
        disabled={busy}
        onClick={() =>
          void pickAndAttachFile(library, entry.citekey, onMessage, setBusy)
        }
      >
        <Paperclip size={14} aria-hidden="true" /> Attach a file…
      </button>
    </div>
  );
}

function RenameControl({
  citekey,
  busy,
  onRename,
}: {
  citekey: string;
  busy: boolean;
  onRename: (next: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(citekey);
  if (!open) {
    // The key with the value column to itself, shown whole, and Rename… under it, as the DOI's buttons sit under the DOI.
    return (
      <>
        <span
          className="text-sm text-mono"
          style={{ overflowWrap: "anywhere" }}
        >
          @{citekey}
        </span>
        <div className="row xs">
          <button
            type="button"
            className="compact"
            disabled={busy}
            onClick={() => setOpen(true)}
          >
            <Pencil size={14} aria-hidden="true" /> Rename…
          </button>
        </div>
      </>
    );
  }
  // The box on a line of its own, its buttons under it: the value column beside the row's name is too narrow for all three.
  return (
    <div className="stack xs">
      <input
        type="text"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        aria-label="New citation key"
      />
      <div className="row xs">
        <button
          type="button"
          className="compact"
          disabled={busy || !value.trim() || value === citekey}
          onClick={() => {
            onRename(value.trim());
            setOpen(false);
          }}
        >
          Save
        </button>
        <button
          type="button"
          className="ghost compact"
          onClick={() => setOpen(false)}
        >
          Cancel
        </button>
      </div>
    </div>
  );
}

type DoiCheck = { doi: string; unchanged: boolean } | { error: string };

/** The entry's DOI, with Refresh, and Add or Change opening an inline editor like RenameControl's; a saved DOI also refreshes the entry from it. */
function DoiControl({
  doi,
  busy,
  checkDoi,
  onSave,
  onRefresh,
}: {
  doi: string | null;
  busy: boolean;
  checkDoi: (raw: string) => DoiCheck;
  onSave: (doi: string) => void;
  onRefresh: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(doi ?? "");
  const [error, setError] = useState<string | null>(null);

  function save() {
    const checked = checkDoi(value);
    if ("error" in checked) {
      setError(checked.error);
      return;
    }
    setOpen(false);
    if (!checked.unchanged) onSave(checked.doi);
  }

  if (!open) {
    return (
      <>
        {doi && (
          <a
            href={`https://doi.org/${doi}`}
            target="_blank"
            rel="noreferrer"
            className="text-sm truncate"
            title={doi}
          >
            {doi}
          </a>
        )}
        <div className="row xs">
          {doi && (
            // "Refresh" to the eye, so it fits beside Change… under the DOI it sits by; named in full for a screen reader, as the list's menu names it.
            <button
              type="button"
              id="rm-detail--doi-refresh"
              className="compact"
              disabled={busy}
              aria-label="Refresh from DOI"
              onClick={onRefresh}
            >
              <RefreshCw size={14} aria-hidden="true" /> Refresh
            </button>
          )}
          <button
            type="button"
            id="rm-detail--doi-edit"
            className="compact"
            disabled={busy}
            onClick={() => setOpen(true)}
          >
            <Pencil size={14} aria-hidden="true" />{" "}
            {doi ? "Change…" : "Add a DOI…"}
          </button>
        </div>
      </>
    );
  }
  // Laid out as RenameControl's editor is.
  return (
    <>
      <div className="stack xs">
        <input
          type="text"
          value={value}
          placeholder="10.1000/xyz123"
          aria-label="DOI"
          aria-invalid={error ? "true" : "false"}
          onChange={(e) => {
            setValue(e.target.value);
            setError(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              save();
            }
          }}
        />
        <div className="row xs">
          <button
            type="button"
            className="compact"
            disabled={busy || !value.trim()}
            onClick={save}
          >
            Save
          </button>
          <button
            type="button"
            className="ghost compact"
            onClick={() => {
              setOpen(false);
              setValue(doi ?? "");
              setError(null);
            }}
          >
            Cancel
          </button>
        </div>
      </div>
      {error && <span className="text-xs text-danger">{error}</span>}
    </>
  );
}

/** Opens the delete confirmation, which the panel's owner shows (see onDelete). */
function DeleteButton({
  busy,
  onClick,
}: {
  busy: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="danger-outline compact"
      disabled={busy}
      onClick={onClick}
    >
      <Trash2 size={14} aria-hidden="true" /> Delete
    </button>
  );
}

/** Raw (still TeX-escaped) field values, decoded like the registrar reader does; null-prototype since a field literally named `__proto__` must still round-trip, which a plain object's inherited setter would silently drop. */
function entryToMeta(entry: ReferenceEntry): EntryMeta {
  const meta: EntryMeta = Object.create(null) as EntryMeta;
  meta.citekey = entry.citekey;
  meta.type = entry.type;
  for (const field of entry.raw.fields) {
    if (field.kind === "bare") continue;
    // An identifier's escapes are undone before the leftover braces and backslashes go, or "\textasciitilde{}" would show as "textasciitilde".
    meta[field.name] = isProseField(field.name)
      ? decodeLatex(field.value)
      : decodeTexEscapes(field.value)
          .replace(/[{}\\]/g, "")
          .trim();
  }
  return meta;
}
