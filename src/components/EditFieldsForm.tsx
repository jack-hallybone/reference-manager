import { useMemo, useState } from "react";
import {
  applyEdits,
  checkField,
  editableFields,
  editableValue,
  type EntryMeta,
} from "../lib/bib-core";
import { orderFields } from "../lib/fieldOrder";
import { AddFieldRow, FieldRow } from "./FieldRows";

interface EditFieldsFormProps {
  base: EntryMeta;
  /** Existing entries keep their citekey; a not-yet-saved import derives one from the fields as they change (see bib-core's applyEdits). */
  deriveCitekey: boolean;
  onChange: (result: {
    meta: EntryMeta | null;
    edited: string[];
    errors: string[];
  }) => void;
}

/** A new entry's fields, reviewed before it's added (PreviewEditor: Add a reference, and a new entry for an unlinked file), in the detail panel's own rows (see FieldRows); each edit is held until the entry is confirmed rather than saved as it's made. */
export function EditFieldsForm({
  base,
  deriveCitekey,
  onChange,
}: EditFieldsFormProps) {
  const [added, setAdded] = useState<string[]>([]);
  const [values, setValues] = useState<Record<string, string>>(() =>
    initialValues(base, []),
  );

  const fields = useMemo(
    () => orderFields(editableFields(base, added)),
    [base, added],
  );

  function setValue(name: string, value: string) {
    const next = { ...values, [name]: value };
    setValues(next);
    onChange(applyEdits(base, next, { deriveCitekey }));
  }

  return (
    <div className="rm-field-grid">
      {fields.map((field) => (
        <FieldRow
          key={field.name}
          field={field}
          id={`rm-field-${field.name}`}
          value={values[field.name] ?? ""}
          error={checkField(field.name, values[field.name] ?? "")}
          onChange={(value) => setValue(field.name, value)}
        />
      ))}
      <AddFieldRow
        id="rm-new-field-name"
        shownNames={fields.map((f) => f.name)}
        onAdd={(name) => {
          setAdded((prev) => [...prev, name]);
          setValues((prev) => ({ ...prev, [name]: "" }));
        }}
      />
    </div>
  );
}

function initialValues(
  base: EntryMeta,
  extra: string[],
): Record<string, string> {
  // Null-prototype: base can carry a field literally named "__proto__" (see entryToMeta), which a plain object's inherited setter would silently drop instead of storing.
  const values: Record<string, string> = Object.create(null) as Record<
    string,
    string
  >;
  for (const field of editableFields(base, extra)) {
    values[field.name] = editableValue(base[field.name], field.name);
  }
  return values;
}
