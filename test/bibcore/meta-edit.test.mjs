import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  applyEdits,
  checkField,
  checkFieldName,
  editableValue,
} from "../../src/bibcore/meta-edit.mjs";
import { MAX_FIELD_VALUE_LEN } from "../../src/bibcore/bib-render.mjs";
import { updateEntry } from "../../src/bibcore/bib-edit.mjs";
import { entryField, parseBib } from "../../src/bibcore/bib-parse.mjs";

describe("checkField", () => {
  it("rejects an invisible/control character and a structural one", () => {
    assert.match(checkField("note", "a\u0000b"), /invisible or control/);
    assert.match(checkField("note", "a{b}"), /may not contain/);
  });

  it("accepts the joining marks a word is spelled with in prose, and nowhere else", () => {
    assert.equal(checkField("title", "می\u200cخواهم"), null);
    assert.equal(checkField("note", "\u2764\ufe0f"), null);
    assert.match(checkField("title", "a\u202eb"), /invisible or control/);
    assert.match(checkField("volume", "1\u200c2"), /invisible or control/);
    assert.match(checkField("doi", "10.1000/a\u200cb"), /invisible or control/);
  });

  it("enforces a length cap shared exactly with bib-render's write cap", () => {
    assert.equal(
      checkField("title", "x".repeat(MAX_FIELD_VALUE_LEN)),
      null,
    );
    assert.match(
      checkField("title", "x".repeat(MAX_FIELD_VALUE_LEN + 1)),
      /longer than/,
    );
  });

  it("accepts a realistic CERN-scale author list", () => {
    // ATLAS/CMS-style collaborations can credit 5,000+ named authors; a plain "Lastname, F." list at that scale is still well under MAX_FIELD_VALUE_LEN.
    const cernScale = Array.from(
      { length: 5200 },
      (_, i) => `Lastname${i}, F.`,
    ).join(" and ");
    assert.equal(checkField("author", cernScale), null);
  });

  it("enforces the year field's range, takes a date with a year in it, and allows it empty", () => {
    assert.match(checkField("year", "1499"), /between 1500 and 2099/);
    assert.match(checkField("year", "2100"), /between 1500 and 2099/);
    assert.match(checkField("year", "abcd"), /date with one in it/);
    assert.equal(checkField("year", ""), null);
    assert.equal(checkField("year", "2024"), null);
    assert.equal(checkField("year", "4 March 2024"), null);
  });

  it("refuses a TeX-special character in a formatted identifier, but lets one through in a free-text identifier to be escaped", () => {
    assert.match(
      checkField("isbn", "978-0-19 & 1"),
      /may not contain # \$ % & _ \^ or ~/,
    );
    assert.match(checkField("day", "1~"), /may not contain # \$ % & _ \^ or ~/);
    assert.equal(checkField("pages", "3 & 4"), null);
    assert.equal(checkField("eprint", "hep-th_9901001"), null);
  });

  it("keeps EDTF's ~ and % in a typed date, which biber parses, and names only the characters a date refuses", () => {
    for (const [name, value] of [
      ["date", "2004~"],
      ["urldate", "2004-06%"],
    ]) {
      const { meta, errors } = applyEdits(
        { citekey: "k", type: "misc" },
        { [name]: value },
        { deriveCitekey: false },
      );
      assert.deepEqual(errors, [], value);
      const { newText } = updateEntry("@misc{k, title={T}}\n", "k", {
        fields: { [name]: meta[name] },
      });
      assert.ok(newText.includes(`${name} = {${value}}`), newText);
    }
    assert.match(
      checkField("date", "2004_06"),
      /may not contain # \$ & _ or \^, which/,
    );
  });

  it("refuses TeX's ^^ in a value written as given, which the write boundary would drop, but not in prose, where it is escaped", () => {
    assert.match(
      checkField("eprint", "^^5cinput"),
      /may not contain \^\^, which TeX reads as a character code/,
    );
    assert.equal(checkField("title", "x^^2 growth"), null);
  });

  it("refuses a field this editor does not manage, or one with an invalid name shape", () => {
    assert.match(checkField("file", "x"), /not a field this editor can write/);
    assert.match(
      checkField("Bad Name", "x"),
      /not a field this editor can write/,
    );
  });
});

describe("checkFieldName", () => {
  it("refuses type, a managed field, and an invalid shape; accepts a normal custom name", () => {
    assert.match(checkFieldName("type", []), /cannot be added/);
    assert.match(checkFieldName("file", []), /managed automatically/);
    assert.match(checkFieldName("Not Valid!", []), /use lowercase letters/);
    assert.equal(checkFieldName("custom_field", []), null);
  });
});

describe("applyEdits", () => {
  it("rejects the whole batch, applying nothing, when any one field is invalid", () => {
    const base = { citekey: "k", type: "misc", title: "Old", year: "2020" };
    const result = applyEdits(
      base,
      { title: "New Title", year: "20999" },
      { deriveCitekey: false },
    );
    assert.equal(result.meta, null);
    assert.deepEqual(result.edited, []);
    assert.equal(result.errors.length, 1);
  });

  it("takes an @ as text, so a note holding an email address saves as typed and reads back the same", () => {
    const note = "Corresponding author: j.doe@uni.example";
    const { meta, errors } = applyEdits(
      { citekey: "k", type: "misc", title: "T" },
      { note },
      { deriveCitekey: false },
    );
    assert.deepEqual(errors, []);
    const { newText } = updateEntry("@misc{k, title={T}}\n", "k", {
      fields: { note: meta.note },
    });
    const [entry] = parseBib(newText).entries;
    assert.equal(entryField(entry, "note"), note);
  });

  it("reports only the fields whose value actually changed", () => {
    const base = { citekey: "k", type: "misc", title: "Same", year: "2020" };
    const result = applyEdits(
      base,
      { title: "Same", year: "2021" },
      { deriveCitekey: false },
    );
    assert.deepEqual(result.edited, ["year"]);
    assert.equal(result.meta.title, "Same");
    assert.equal(result.meta.year, "2021");
  });
});

describe("editableValue", () => {
  it("shows a prose field's joining marks as the write keeps them, and an identifier's as blanks", () => {
    const fa = "می\u200cخواهم";
    assert.equal(editableValue(fa, "title"), fa);
    assert.equal(editableValue(fa, "volume"), "می خواهم");
    assert.equal(editableValue(fa), "می خواهم");
    assert.equal(
      applyEdits({ type: "article", citekey: "k", title: "x" }, { title: fa })
        .meta.title,
      fa,
    );
  });
});
