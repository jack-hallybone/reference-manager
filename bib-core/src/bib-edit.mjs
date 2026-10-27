// The write transforms, each (oldText, ...) -> { newText, ... } with no IO, re-parsing its own output and refusing text it cannot read back. An edit touches ONLY the entry it names — every other byte is copied verbatim — since other tools write this file too, and a diff showing only the real change keeps it theirs as much as ours.

import { readSegment, splitTopLevelSegments } from "./bibtex-syntax.mjs";
import {
  BibParseError,
  findEntry,
  indexEntries,
  indexEntry,
  isDuplicate,
  parseBib,
} from "./bib-parse.mjs";
import {
  citekeyAsWritten,
  citekeyForMessage,
  citekeyUnreadable,
  dedupeCitekey,
  normalizeDoi,
  sanitizeCitekey,
} from "./identity.mjs";
import {
  isWritableFieldName,
  renderEntry,
  renderFieldValue,
  safeType,
} from "./bib-render.mjs";
import { localTimestamp } from "./timestamp.mjs";

/** The "add one entry" transform, setting creationdate unless the record carries one; `changed: false` with a reason means the paper is already held. */
export function computeAppend(oldText, meta, { now } = {}) {
  const {
    newText,
    changed,
    results: [{ reason, citekey }],
  } = computeAppendAll(oldText, [meta], { now });
  return { newText, changed, reason, citekey };
}

/** computeAppend for several records in one write, each checked against the library and against the records added before it, so a list holding one paper twice adds it once; `results` says, in order, what became of each. */
export function computeAppendAll(oldText, metas, { now } = {}) {
  const { entries } = parseBib(oldText); // throws if old file is corrupt
  const index = indexEntries(entries);
  const creationdate = localTimestamp(now);
  let appended = "";

  const results = metas.map((meta) => {
    const dup = isDuplicate(meta, index);
    if (dup.duplicate) {
      return { changed: false, reason: dup.reason, citekey: meta.citekey };
    }

    // Sanitize BEFORE checking uniqueness: "smith2024" and "smith2024!!!" look distinct until they collapse to one key on the way to disk.
    const citekey = dedupeCitekey(sanitizeCitekey(meta.citekey), index);
    // Assert the WRITTEN identity, under the same function dedupeCitekey just satisfied; the entry count below cannot see a collision, only a missing entry.
    if (index.citekeys.has(citekeyAsWritten(citekey))) {
      throw new BibParseError(
        `Citekey uniqueness could not be preserved for ${citekey}`,
      );
    }
    const entry = renderEntry({
      ...meta,
      doi: normalizeDoi(meta.doi),
      citekey,
      creationdate: meta.creationdate ?? creationdate,
    });
    // Indexed as it reads back, so the next record is checked against it exactly as against an entry already on disk.
    indexEntry(index, parseBib(entry).entries[0]);
    appended += entry;
    return { changed: true, reason: null, citekey };
  });

  const added = results.filter((result) => result.changed).length;
  if (added === 0) return { newText: oldText, changed: false, results };
  const sep = oldText.length && !oldText.endsWith("\n") ? "\n" : "";
  const newText = oldText + sep + appended;

  // Post-condition: the result must itself parse, and must contain exactly as many more entries as were added, or the write is refused.
  const after = parseBib(newText);
  if (after.entries.length !== entries.length + added) {
    throw new BibParseError(
      `Post-write validation failed: expected ${entries.length + added} entries, got ${after.entries.length}`,
    );
  }
  return { newText, changed: true, results };
}

/** Sets, replaces or removes fields on one entry (`patch.fields`: value or null to remove; `patch.type` replaces the type); values cross the same write boundary as an import, and modificationdate is stamped unless the patch names it. */
export function updateEntry(oldText, citekey, patch, { now } = {}) {
  const { entries } = parseBib(oldText);
  const entry = liveEntry(entries, citekey);

  const fields = { ...(patch.fields ?? {}) };
  if (!("modificationdate" in fields)) fields.modificationdate = localTimestamp(now);
  for (const name of Object.keys(fields)) {
    if (!isWritableFieldName(name)) {
      throw new BibEditError(`${String(name).slice(0, 40)} is not a field this tool can write.`);
    }
  }
  if ("doi" in fields && fields.doi != null) {
    const doi = normalizeDoi(fields.doi);
    const held = entries.find(
      (e) => e !== entry && normalizeDoi(e.doi) === doi,
    );
    if (held) {
      throw new BibEditError(
        `DOI ${doi} is already held by ${citekeyForMessage(held.citekey)}.`,
      );
    }
  }

  const rendered = rebuildEntry(entry, {
    type: patch.type,
    fields,
  });
  const newText = spliceEntry(oldText, entry, rendered);
  const after = assertSameCount(newText, entries.length);
  if (!findEntry(after.entries, entry.citekey)) {
    throw new BibEditError("Post-write validation failed: the entry is gone.");
  }
  return { newText, changed: rendered !== entry.raw, citekey: entry.citekey };
}

/** Remove one entry and the line break that followed it. */
export function removeEntry(oldText, citekey) {
  const { entries } = parseBib(oldText);
  const entry = liveEntry(entries, citekey);
  let end = entry.end;
  if (oldText.startsWith("\r\n", end)) end += 2;
  else if (oldText[end] === "\n") end += 1;
  const newText = oldText.slice(0, entry.start) + oldText.slice(end);
  assertSameCount(newText, entries.length - 1);
  return { newText, changed: true, citekey: entry.citekey };
}

/** Changes an entry's citekey; the new key must already be in the written form, since a key is also a file name and normalising it here would rename to something other than what was asked for. */
export function renameEntry(oldText, citekey, newKey, { now } = {}) {
  const { entries } = parseBib(oldText);
  const entry = liveEntry(entries, citekey);
  if (typeof newKey !== "string" || newKey !== sanitizeCitekey(newKey)) {
    throw new BibEditError(
      "A citekey may contain only letters, digits, '-' and '_', up to 100 characters.",
    );
  }
  if (citekeyUnreadable(newKey)) {
    throw new BibEditError(`${citekeyForMessage(newKey)} cannot be used as a citekey.`);
  }
  const taken = entries.find(
    (e) => e !== entry && e.citekey.toLowerCase() === newKey.toLowerCase(),
  );
  if (taken) {
    throw new BibEditError(`${newKey} is already the key of another entry.`);
  }
  const rendered = rebuildEntry(entry, {
    citekey: newKey,
    fields: { modificationdate: localTimestamp(now) },
  });
  const newText = spliceEntry(oldText, entry, rendered);
  const after = assertSameCount(newText, entries.length);
  if (!after.entries.some((e) => e.citekey === newKey)) {
    throw new BibEditError("Post-write validation failed: the renamed entry is gone.");
  }
  return { newText, changed: newKey !== entry.citekey, citekey: newKey };
}

export class BibEditError extends Error {
  constructor(msg) {
    super(msg);
    this.name = "BibEditError";
  }
}

/** The entry an edit may act on: present, and not commented out. */
function liveEntry(entries, citekey) {
  const entry = findEntry(entries, citekey);
  if (!entry) {
    throw new BibEditError(`No entry ${citekeyForMessage(citekey)} in library.bib.`);
  }
  if (entry.commented) {
    throw new BibEditError(
      `${citekeyForMessage(citekey)} is commented out; uncomment or delete it first.`,
    );
  }
  return entry;
}

function spliceEntry(text, entry, rendered) {
  return text.slice(0, entry.start) + rendered + text.slice(entry.end);
}

function assertSameCount(newText, expected) {
  const after = parseBib(newText);
  if (after.entries.length !== expected) {
    throw new BibParseError(
      `Post-write validation failed: expected ${expected} entries, got ${after.entries.length}`,
    );
  }
  return after;
}

/** The entry's source with the named changes applied and everything else byte-identical: the head, each untouched segment's own whitespace, the trailing whitespace before the closing brace. */
function rebuildEntry(entry, { type, citekey, fields }) {
  const braceOpen = entry.raw.indexOf("{");
  const head =
    type === undefined ? entry.raw.slice(0, braceOpen + 1) : `@${safeType(type)}{`;
  const body = entry.raw.slice(braceOpen + 1, -1);
  const trailer = body.slice(body.trimEnd().length);
  const segments = splitTopLevelSegments(body.trimEnd());
  const keySegment =
    citekey === undefined ? segments[0] : segments[0].replace(entry.citekey, citekey);

  const pending = new Map(Object.entries(fields));
  const kept = [];
  let indent = "\n  ";
  for (const segment of segments.slice(1)) {
    const field = readSegment(segment);
    const name = field?.name.toLowerCase();
    const leading = segment.slice(0, segment.length - segment.trimStart().length);
    if (leading.includes("\n")) indent = leading;
    if (!field || !pending.has(name)) {
      kept.push(segment);
      continue;
    }
    const value = pending.get(name);
    pending.delete(name);
    const rendered = value == null ? null : renderFieldValue(name, value);
    if (rendered) kept.push(`${leading}${field.name} = ${rendered}`);
  }
  for (const [name, value] of pending) {
    const rendered = value == null ? null : renderFieldValue(name, value);
    if (rendered) kept.push(`${indent}${name} = ${rendered}`);
  }
  return `${head}${[keySegment, ...kept].join(",")}${trailer}}`;
}
