import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  BibEditError,
  computeAppendAll,
  removeEntries,
  removeEntry,
  renameEntry,
  updateEntries,
  updateEntry,
} from "../../src/bibcore/bib-edit.mjs";
import { parseBib } from "../../src/bibcore/bib-parse.mjs";

// Deliberately odd formatting, so a byte-for-byte read-back fails if an edit ever re-renders more than the field it was asked to change.
const LIB = `@article{smith2024,
  title   =   {Original Title},
  note = {double  space kept},
  year = {2024}
}

@misc{doe2023, title={Other}, doi={10.1/doe}}
`;

describe("updateEntry", () => {
  it("rewrites only the named field, copying every other field's source segment verbatim", () => {
    const { newText, changed } = updateEntry(LIB, "smith2024", {
      fields: { year: "2025" },
    });
    assert.equal(changed, true);
    assert.match(newText, /title {3}= {3}\{Original Title\}/);
    assert.match(newText, /note = \{double {2}space kept\}/);
    assert.match(newText, /year = \{2025\}/);
    // The neighbour entry is untouched, including its own compact style.
    assert.ok(newText.includes("@misc{doe2023, title={Other}, doi={10.1/doe}}"));
  });

  it("refuses a field this tool may never write, and a DOI already held by another entry", () => {
    assert.throws(
      () => updateEntry(LIB, "smith2024", { fields: { crossref: "x" } }),
      BibEditError,
    );
    assert.throws(
      () => updateEntry(LIB, "smith2024", { fields: { doi: "10.1/doe" } }),
      BibEditError,
    );
  });
});

describe("updateEntries", () => {
  const NOW = new Date(2026, 0, 2, 3, 4, 5);
  const MANY = `${LIB}
@book{roe2020,
title = {Third}}
`;

  it("gives the text one updateEntry after another would, in a single pass", () => {
    const edits = [
      { citekey: "roe2020", patch: { fields: { year: "2020" } } },
      { citekey: "smith2024", patch: { fields: { note: null } } },
      { citekey: "doe2023", patch: { type: "book" } },
    ];
    let expected = MANY;
    for (const { citekey, patch } of edits)
      expected = updateEntry(expected, citekey, patch, { now: NOW }).newText;
    const { newText, changed, citekey } = updateEntries(MANY, edits, {
      now: NOW,
    });
    assert.equal(newText, expected);
    assert.equal(changed, true);
    assert.equal(citekey, "roe2020");
  });

  it("refuses them all when any one is refused, or an entry is named twice", () => {
    assert.throws(
      () =>
        updateEntries(LIB, [
          { citekey: "smith2024", patch: { fields: { year: "2025" } } },
          { citekey: "nobody", patch: { fields: { year: "2025" } } },
        ]),
      BibEditError,
    );
    assert.throws(
      () =>
        updateEntries(LIB, [
          { citekey: "smith2024", patch: { fields: { year: "2025" } } },
          { citekey: "doe2023", patch: { fields: { crossref: "x" } } },
        ]),
      BibEditError,
    );
    assert.throws(
      () =>
        updateEntries(LIB, [
          { citekey: "smith2024", patch: { fields: { year: "2025" } } },
          { citekey: "SMITH2024", patch: { fields: { year: "2026" } } },
        ]),
      /named twice/,
    );
  });
});

describe("removeEntries", () => {
  it("gives the text one removeEntry after another would", () => {
    const many = `${LIB}\r\n@book{roe2020, title={Third}}\r\n@misc{last, title={L}}`;
    const expected = removeEntry(
      removeEntry(many, "roe2020").newText,
      "smith2024",
    ).newText;
    const { newText, changed } = removeEntries(many, ["roe2020", "smith2024"]);
    assert.equal(newText, expected);
    assert.equal(changed, true);
    assert.equal(parseBib(newText).entries.length, 2);
  });

  it("refuses them all when any one is missing or commented out", () => {
    assert.throws(
      () => removeEntries(LIB, ["smith2024", "nobody"]),
      BibEditError,
    );
    assert.throws(
      () => removeEntries(`${LIB}% @misc{x, title={t}}\n`, ["doe2023", "x"]),
      BibEditError,
    );
  });
});

describe("removeEntry", () => {
  it("removes exactly the target entry and its own trailing newline, leaving the rest byte-identical", () => {
    const { newText, changed } = removeEntry(LIB, "smith2024");
    assert.equal(changed, true);
    // The blank line between the entries was the survivor's own leading formatting, not smith2024's, so it must survive too.
    assert.equal(newText, "\n@misc{doe2023, title={Other}, doi={10.1/doe}}\n");
  });

  it("refuses a citekey that is missing, or is a commented-out entry", () => {
    assert.throws(() => removeEntry(LIB, "nobody"), BibEditError);
    // The '%' precedes the '@' on its own line, so the entry parses but is not live.
    assert.throws(
      () => removeEntry("% @misc{x, title={t}}\n", "x"),
      BibEditError,
    );
  });
});

describe("renameEntry", () => {
  it("changes only the citekey, copying every field's source segment verbatim", () => {
    const { newText, changed, citekey } = renameEntry(
      LIB,
      "smith2024",
      "jones2024",
    );
    assert.equal(changed, true);
    assert.equal(citekey, "jones2024");
    assert.match(newText, /^@article\{jones2024,/);
    assert.match(newText, /title {3}= {3}\{Original Title\}/);
    assert.match(newText, /note = \{double {2}space kept\}/);
  });

  it("refuses a new key that collides with another entry, or is not already sanitized", () => {
    assert.throws(
      () => renameEntry(LIB, "smith2024", "doe2023"),
      BibEditError,
    );
    assert.throws(
      () => renameEntry(LIB, "smith2024", "has space"),
      BibEditError,
    );
  });
});

describe("computeAppendAll", () => {
  const now = new Date(2026, 9, 5, 9, 3, 7);

  it("adds several records in one write, each checked against the library and against the records before it", () => {
    const paper = { type: "article", title: "New", author: "Smith, Ann", year: "2024" };
    const { newText, changed, results } = computeAppendAll(
      LIB,
      [
        { type: "misc", citekey: "again", title: "Other", doi: "10.1/DOE" },
        { ...paper, citekey: "smith2024" },
        { ...paper, citekey: "copy" },
        { type: "book", citekey: "Mill:1859", title: "On Liberty", creationdate: "1859-01-01T00:00:00" },
      ],
      { now },
    );
    assert.equal(changed, true);
    assert.deepEqual(results, [
      { changed: false, reason: "DOI 10.1/doe already present", citekey: "again" },
      { changed: true, reason: null, citekey: "smith2024-a" },
      {
        changed: false,
        reason: "matching title, author and year already present as smith2024-a",
        citekey: "copy",
      },
      { changed: true, reason: null, citekey: "Mill1859" },
    ]);
    // What was there is untouched; the two new entries follow, stamped unless they say when they were added.
    assert.ok(newText.startsWith(LIB));
    const added = parseBib(newText).entries.slice(2);
    assert.deepEqual(
      added.map((e) => [e.citekey, e.fields.find((f) => f.name === "creationdate")?.value]),
      [
        ["smith2024-a", "2026-10-05T09:03:07"],
        ["Mill1859", "1859-01-01T00:00:00"],
      ],
    );
  });

  it("changes nothing when every record is already held", () => {
    const result = computeAppendAll(LIB, [
      { type: "misc", citekey: "x", doi: "https://doi.org/10.1/doe" },
    ]);
    assert.equal(result.changed, false);
    assert.equal(result.newText, LIB);
  });
});
