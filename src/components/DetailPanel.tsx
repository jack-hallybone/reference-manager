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
import {
  expectedFileNames,
  hasExpectedName,
  type FileRenameResult,
  type Library,
} from "../lib/library";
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
  makeCitekey,
  type EditableField,
  type EntryMeta,
} from "../lib/bibcore";
import { describeError } from "../lib/errors";
import { orderFields } from "../lib/fieldOrder";
import { fieldLabel } from "../lib/fieldLabel";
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

  const primaryFile = entry.file;

  /** Why `doi` can't be saved on this entry, or null: one another entry already has would stop the whole library opening. */
  function checkDoi(doi: string): string | null {
    const holder = library
      .getSnapshot()
      .entries.find((e) => e.citekey !== entry.citekey && e.doi === doi);
    return holder ? `@${holder.citekey} already has this DOI.` : null;
  }

  return (
    <aside
      className="rm-detail panel raised"
      aria-label={`Details for ${entry.citekey}`}
    >
      <div className="rm-pane-header">
        <ReferenceActions
          entries={[entry]}
          onMessage={onMessage}
          onOpen={primaryFile ? () => onOpenFile(primaryFile) : undefined}
        />
      </div>
      <div className="rm-detail-body stack">
        {/* One grid, so every row's name sits in the same column: the bibliographic fields, then the DOI, Add a field, and the citation key and web address, which have controls of their own. */}
        <div className="rm-field-grid">
          <InlineFields
            // Remounts for another entry; for a change to this one (a save here, or library.bib edited elsewhere) it keeps what's being typed and takes the file's value for every other field.
            key={`fields:${entry.citekey}`}
            entry={entry}
            library={library}
            busy={busy}
            setBusy={setBusy}
            savedField={savedField}
            onSaved={markSaved}
            onMessage={onMessage}
            added={added}
            focusAfterSaveRef={focusAfterSave}
            checkDoi={checkDoi}
            onDoiSaved={() =>
              void runShared(
                refreshReferenceFromDoi(library, entry.citekey, onMessage),
              )
            }
          />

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
              suggested={makeCitekey(entry)}
              busy={busy}
              onRename={(next) =>
                run(async () => {
                  const renamed = await library.rename(entry.citekey, next);
                  onRenamed(entry.citekey, renamed);
                }, "Could not rename")
              }
            />
          </div>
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

// Keywords have the Tags editor; a field row for them would bypass its validation.
const HANDLED_ELSEWHERE = ["keywords"];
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
  checkDoi,
  onDoiSaved,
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
  /** Why a DOI can't be saved here (another entry has it), or null. */
  checkDoi: (doi: string) => string | null;
  /** A new DOI was saved: refresh the entry's other fields from it. */
  onDoiSaved: () => void;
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
  /** Fields typed in and not yet saved; they keep their text when the entry changes underneath them. */
  const [dirty, setDirty] = useState<ReadonlySet<string>>(() => new Set());
  const markDirty = (name: string, on: boolean) =>
    setDirty((d) => {
      if (d.has(name) === on) return d;
      const next = new Set(d);
      if (on) next.add(name);
      else next.delete(name);
      return next;
    });
  /** A field being typed in whose saved value changed elsewhere meanwhile, with that value, so the person knows saving theirs replaces it. */
  const [changedElsewhere, setChangedElsewhere] = useState<
    Record<string, string>
  >({});
  const [shownRaw, setShownRaw] = useState(entry.raw.raw);
  const [shownBase, setShownBase] = useState(base);

  // The entry's text changed (a save here, or another tool or person through a synced folder): take the file's value for every field not being typed in, and flag one that is but changed too.
  if (entry.raw.raw !== shownRaw) {
    const next = initialFieldValues(base, fields);
    const before = initialFieldValues(shownBase, fields);
    const elsewhere: Record<string, string> = { ...changedElsewhere };
    for (const name of dirty) {
      if (name in values) next[name] = values[name];
      if (
        next[name] !== undefined &&
        before[name] !== editableValue(base[name], name)
      )
        elsewhere[name] = editableValue(base[name], name);
    }
    setShownRaw(entry.raw.raw);
    setShownBase(base);
    setValues(next);
    setChangedElsewhere(elsewhere);
  }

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
      markDirty(name, false);
      setChangedElsewhere(({ [name]: _gone, ...rest }) => rest);
      setErrors((e) => ({ ...e, [name]: null }));
      return;
    }
    const result = applyEdits(base, { [name]: raw }, { deriveCitekey: false });
    if (result.errors.length) {
      setErrors((e) => ({ ...e, [name]: result.errors[0] }));
      return;
    }
    const newDoi = name === "doi" ? (result.meta?.doi ?? null) : null;
    const doiProblem = newDoi && checkDoi(newDoi);
    if (doiProblem) {
      setErrors((e) => ({ ...e, [name]: doiProblem }));
      return;
    }
    setErrors((e) => ({ ...e, [name]: null }));
    if (!result.meta || result.edited.length === 0) return;
    focusAfterSaveRef.current = refocusId;
    // No longer a draft: the reload this save ends with shows the value as the file now holds it.
    markDirty(name, false);
    setChangedElsewhere(({ [name]: _gone, ...rest }) => rest);
    setBusy(true);
    try {
      const files = await library.applyEditedFields(
        entry.citekey,
        result.meta,
        result.edited,
      );
      onSaved(entry.citekey, name);
      reportRenamed(files, onMessage);
      if (newDoi) onDoiSaved();
    } catch (error) {
      // Still a draft: keep the text, so the person can try again.
      markDirty(name, true);
      setValues((v) => ({ ...v, [name]: raw }));
      onMessage(`Could not save ${name}: ${describeError(error)}`, "danger");
    } finally {
      setBusy(false);
    }
  }

  /** Open for a field holding a link (the DOI through doi.org), and Refresh for the DOI; from the saved value, not the box, so Open goes where the file says. */
  function fieldActions(name: string) {
    const href =
      name === "doi"
        ? entry.doi && `https://doi.org/${entry.doi}`
        : webLink(base[name]);
    if (!href && name !== "doi") return undefined;
    return (
      <>
        {href && (
          <a
            className="button-look icon-center rm-field-action"
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            title={`Open ${href}`}
            aria-label={`Open ${fieldLabel(name)}`}
          >
            <ExternalLink size={14} aria-hidden="true" />
          </a>
        )}
        {name === "doi" && entry.doi && (
          <button
            type="button"
            id="rm-detail--doi-refresh"
            className="icon-center rm-field-action"
            disabled={busy}
            title="Refresh the other fields from the DOI"
            aria-label="Refresh from DOI"
            onClick={onDoiSaved}
          >
            <RefreshCw size={14} aria-hidden="true" />
          </button>
        )}
      </>
    );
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
          notice={
            field.name in changedElsewhere
              ? `Changed elsewhere to “${changedElsewhere[field.name] || "(empty)"}” while you were typing. Yours replaces it when you leave the box.`
              : null
          }
          saved={
            savedField?.citekey === entry.citekey &&
            savedField.name === field.name
          }
          disabled={busy}
          onChange={(value) => {
            markDirty(field.name, true);
            setValues((v) => ({ ...v, [field.name]: value }));
          }}
          onCommit={(value, next) =>
            void commit(field.name, value, fieldIdOf(next))
          }
          actions={fieldActions(field.name)}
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
    if (busy || !tag || checkTag(tag)) return;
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
              <X size={12} />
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
          // Read-only, not disabled, while a tag saves: a disabled box loses the focus, so the next tag would need a click back into it.
          readOnly={busy}
          aria-busy={busy}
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

  const wanted = expectedFileNames(entry);
  const misnamed = (path: string, i: number) => {
    const name = fileNameOf(path);
    return name !== null && !hasExpectedName(name, wanted[i]);
  };

  async function renameToMatch() {
    setBusy(true);
    try {
      reportRenamed(await library.syncFileNames(entry.citekey), onMessage);
    } finally {
      setBusy(false);
    }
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
                {misnamed(f.path, i) && (
                  <button
                    type="button"
                    className="icon-button ghost xs"
                    aria-label={`Rename ${name} to ${wanted[i]}`}
                    title={`Rename to ${wanted[i]}`}
                    disabled={busy}
                    onClick={() => void renameToMatch()}
                  >
                    <RefreshCw size={14} />
                  </button>
                )}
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
  suggested,
  busy,
  onRename,
}: {
  citekey: string;
  /** The key the entry's author, year and title make now. Never applied by itself, since documents cite the current key: offered when it differs. */
  suggested: string;
  busy: boolean;
  onRename: (next: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(citekey);
  if (!open) {
    // The key, shown whole, with a Rename button beside it as a link field's Open sits beside its box.
    return (
      <div className="rm-field-control">
        <span
          className="text-sm text-mono grow"
          style={{ overflowWrap: "anywhere" }}
        >
          @{citekey}
        </span>
        {suggested && suggested !== citekey && (
          <button
            type="button"
            className="icon-center rm-field-action"
            disabled={busy}
            title={`Update to @${suggested} to match the author, year and title. Documents that cite @${citekey} will need updating.`}
            aria-label={`Update the citation key to ${suggested}`}
            onClick={() => onRename(suggested)}
          >
            <RefreshCw size={14} aria-hidden="true" />
          </button>
        )}
        <button
          type="button"
          className="icon-center rm-field-action"
          disabled={busy}
          title="Rename the citation key"
          aria-label="Rename…"
          onClick={() => setOpen(true)}
        >
          <Pencil size={14} aria-hidden="true" />
        </button>
      </div>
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

/** A value that is a web address, for an Open button beside its field; null for anything else, so a hand-written javascript: or file: value is never linked. */
function webLink(value: string | null | undefined): string | null {
  if (!value || !/^https?:\/\//i.test(value)) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:"
      ? url.href
      : null;
  } catch {
    return null;
  }
}

/** Says what renaming an entry's files did, if anything. */
function reportRenamed(
  result: FileRenameResult | null,
  onMessage: (text: string, tone: MessageTone) => void,
) {
  if (!result) return;
  if (result.renamed.length === 1)
    onMessage(`Renamed the file to ${result.renamed[0].to}.`, "success");
  else if (result.renamed.length > 1)
    onMessage(`Renamed ${result.renamed.length} files to match.`, "success");
  if (result.warning) onMessage(result.warning, "warning");
}
