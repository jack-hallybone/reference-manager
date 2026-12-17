import { useId, useState, type FormEvent, type ReactNode } from "react";
import { Check } from "lucide-react";
import {
  addableFields,
  checkFieldName,
  type EditableField,
} from "../lib/bibcore";
import { fieldLabel } from "../lib/fieldLabel";
import { AuthorFieldHelp, YearFieldHelp } from "./AuthorFieldHelp";

/** Fields whose value is a list of people, previewed as it will be read (see AuthorFieldHelp). */
const NAME_FIELDS = new Set(["author", "editor"]);

// The rows the detail panel and Add a reference both show a record's fields in, in orderFields's order, each with its name in a column beside its value, as Zotero's Info pane sets them out.

/** One field: a select for the entry type, a growing box for prose, a plain box for the rest. The name is the row's own <label>, so the error and the author's format sit beside it and describe the box rather than joining its name. */
export function FieldRow({
  field,
  id,
  value,
  error = null,
  notice = null,
  saved = false,
  disabled = false,
  onChange,
  onCommit,
  actions,
}: {
  field: EditableField;
  id: string;
  value: string;
  error?: string | null;
  /** Something to know about the field that isn't an error, such as an edit made elsewhere while this one was being typed. */
  notice?: string | null;
  /** A save just landed for this field: a tick shows by its name for a moment. */
  saved?: boolean;
  disabled?: boolean;
  onChange: (value: string) => void;
  /** Where an edit saves as it's made (the detail panel): a select on change, a box on blur, each with the element the focus is moving to. */
  onCommit?: (value: string, next: EventTarget | null) => void;
  /** Buttons beside the box, such as a link's Open or the DOI's Refresh. */
  actions?: ReactNode;
}) {
  // From useId, not from `id`: a field may be named anything [a-z][a-z0-9_-]*, and one named "author-help" would otherwise take the id of Author's help.
  const uid = useId();
  const errorId = `${uid}error`;
  const noticeId = `${uid}notice`;
  const helpId = `${uid}help`;
  const describedBy =
    [error && errorId, notice && noticeId, hasHelp(field.name) && helpId]
      .filter(Boolean)
      .join(" ") || undefined;
  const shared = {
    id,
    value,
    disabled,
    "aria-invalid": error ? ("true" as const) : ("false" as const),
    "aria-describedby": describedBy,
  };

  const control = field.options ? (
    <select
      {...shared}
      onChange={(e) => {
        onChange(e.target.value);
        onCommit?.(e.target.value, e.target);
      }}
    >
      {/* Offered only while there's no type yet, so a chosen one can't be unset by accident. */}
      {!value && <option value="">Choose…</option>}
      {/* A type from another tool that isn't in the list still shows, instead of a blank box. */}
      {value && !field.options.some(([v]) => v === value) && (
        <option value={value}>{value}</option>
      )}
      {field.options.map(([optionValue, label]) => (
        <option key={optionValue} value={optionValue}>
          {label}
        </option>
      ))}
    </select>
  ) : field.long ? (
    <textarea
      {...shared}
      className="textarea-auto"
      maxLength={field.max}
      // A list pasted one person per line keeps them apart, as semicolons, since a line break can't be saved.
      onChange={(e) =>
        onChange(
          NAME_FIELDS.has(field.name)
            ? e.target.value.replace(/\s*\n\s*/g, "; ")
            : e.target.value,
        )
      }
      onBlur={(e) => onCommit?.(e.target.value, e.relatedTarget)}
      // The box wraps a long value for reading; a line break in it is refused anyway (checkField), so Enter adds none.
      onKeyDown={(e) => {
        if (e.key === "Enter") e.preventDefault();
      }}
    />
  ) : (
    <input
      {...shared}
      type="text"
      maxLength={field.max}
      onChange={(e) => onChange(e.target.value)}
      onBlur={(e) => onCommit?.(e.target.value, e.relatedTarget)}
      // Enter saves too, keeping the focus in the box.
      onKeyDown={(e) => {
        if (e.key === "Enter" && onCommit) {
          e.preventDefault();
          onCommit(e.currentTarget.value, e.currentTarget);
        }
      }}
    />
  );

  return (
    <div className="rm-field-row">
      <label htmlFor={id} className="field-label">
        {fieldLabel(field.name)}
        {saved && (
          <Check
            size={12}
            className="text-success"
            aria-hidden="true"
            style={{ verticalAlign: "-0.15em", marginInlineStart: "0.35em" }}
          />
        )}
      </label>
      {actions ? (
        <div className="rm-field-control">
          {control}
          {actions}
        </div>
      ) : (
        control
      )}
      {error && (
        <span id={errorId} className="text-xs text-danger">
          {error}
        </span>
      )}
      {notice && (
        <span id={noticeId} className="text-xs text-warning" role="status">
          {notice}
        </span>
      )}
      {NAME_FIELDS.has(field.name) && (
        <AuthorFieldHelp id={helpId} value={value} />
      )}
      {field.name === "year" && <YearFieldHelp id={helpId} value={value} />}
    </div>
  );
}

function hasHelp(name: string): boolean {
  return NAME_FIELDS.has(name) || name === "year";
}

/** "Add a field": any field this project may write, with the known ones it doesn't show yet suggested. A valid name becomes a new, empty row. */
export function AddFieldRow({
  id,
  shownNames,
  onAdd,
}: {
  id: string;
  /** Every field already shown, including any shown in a section of its own, so none is offered twice. */
  shownNames: string[];
  onAdd: (name: string) => void;
}) {
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  // From useId, as FieldRow's are.
  const uid = useId();
  const errorId = `${uid}error`;

  function submit(e: FormEvent) {
    e.preventDefault();
    const problem = checkFieldName(name, shownNames);
    if (problem) {
      setError(problem);
      return;
    }
    onAdd(name.trim().toLowerCase());
    setName("");
    setError(null);
  }

  return (
    <form className="rm-field-row" onSubmit={submit}>
      <label htmlFor={id} className="field-label">
        Add a field
      </label>
      <div className="row xs">
        <input
          id={id}
          type="text"
          list={`${uid}suggestions`}
          placeholder="e.g. Publisher"
          value={name}
          aria-invalid={error ? "true" : "false"}
          aria-describedby={error ? errorId : undefined}
          onChange={(e) => {
            setName(e.target.value);
            setError(null);
          }}
        />
        {/* Named as their rows will be; a name is read case-insensitively, as BibTeX reads it (checkFieldName). */}
        <datalist id={`${uid}suggestions`}>
          {addableFields(shownNames).map((suggestion) => (
            <option key={suggestion} value={fieldLabel(suggestion)} />
          ))}
        </datalist>
        <button type="submit" className="compact">
          Add
        </button>
      </div>
      {error && (
        <span id={errorId} className="text-xs text-danger">
          {error}
        </span>
      )}
    </form>
  );
}
