import { test } from "node:test";
import assert from "node:assert/strict";
import {
  yearFromInput,
  namesFromInput,
  nameListFromInput,
  nameListForEditing,
} from "../../src/bibcore/field-input.mjs";

test("yearFromInput finds the year in the common date forms", () => {
  for (const [input, year] of [
    ["2021", "2021"],
    [" 2021 ", "2021"],
    ["2021-03-04", "2021"],
    ["2021-03", "2021"],
    ["4 March 2021", "2021"],
    ["March 4, 2021", "2021"],
    ["Mar 2021", "2021"],
    ["03/04/2021", "2021"],
    ["20210304", "2021"],
    ["Thu, 04 Mar 2021 10:00:00 GMT", "2021"],
    ["1999", "1999"],
  ]) {
    assert.equal(yearFromInput(input), year, input);
  }
});

test("yearFromInput is null without a year in range", () => {
  for (const input of ["", "  ", "March", "21", "03/04/21", "1234", "3021", "12021"]) {
    assert.equal(yearFromInput(input), null, input);
  }
});

test("namesFromInput reads BibTeX, semicolon, line and & lists", () => {
  assert.deepEqual(namesFromInput("Smith, John and Doe, Jane"), ["Smith, John", "Doe, Jane"]);
  assert.deepEqual(namesFromInput("Smith, John; Doe, Jane"), ["Smith, John", "Doe, Jane"]);
  assert.deepEqual(namesFromInput("Smith, John\nDoe, Jane\n"), ["Smith, John", "Doe, Jane"]);
  assert.deepEqual(namesFromInput("Smith, J. & Doe, J."), ["Smith, J.", "Doe, J."]);
  assert.deepEqual(namesFromInput("{Barnes and Noble} and Doe, Jane"), ["{Barnes and Noble}", "Doe, Jane"]);
});

test("namesFromInput tells commas between people from commas inside a name", () => {
  assert.deepEqual(namesFromInput("Smith, John"), ["Smith, John"]);
  assert.deepEqual(namesFromInput("Smith, J. A."), ["Smith, J. A."]);
  assert.deepEqual(namesFromInput("John Smith"), ["John Smith"]);
  assert.deepEqual(namesFromInput("John Smith, Jane Doe, Kim Lee"), ["John Smith", "Jane Doe", "Kim Lee"]);
  assert.deepEqual(namesFromInput("Smith, John, Doe, Jane"), ["Smith, John", "Doe, Jane"]);
  assert.deepEqual(namesFromInput("van der Berg, Anna"), ["van der Berg, Anna"]);
});

test("namesFromInput expands Vancouver initials and et al.", () => {
  assert.deepEqual(namesFromInput("Smith JA, Doe J"), ["Smith, J. A.", "Doe, J."]);
  assert.deepEqual(namesFromInput("Smith JA"), ["Smith, J. A."]);
  assert.deepEqual(namesFromInput("Smith JA, Doe J, et al."), ["Smith, J. A.", "Doe, J.", "others"]);
  assert.deepEqual(namesFromInput("Smith, John and others"), ["Smith, John", "others"]);
});

test("nameListFromInput and nameListForEditing round-trip a stored list", () => {
  const stored = "Smith, John and Doe, Jane and Lee, Kim";
  const shown = nameListForEditing(stored);
  assert.equal(shown, "Smith, John; Doe, Jane; Lee, Kim");
  assert.equal(nameListFromInput(shown), stored);
  assert.equal(nameListFromInput(""), "");
});

test("applyEdits stores the year from a pasted date and a semicolon author list as BibTeX", async () => {
  const { applyEdits, editableValue } = await import("../../src/bibcore/meta-edit.mjs");
  const base = { citekey: "k", type: "misc", author: "Smith, John and Doe, Jane", year: "2020" };
  assert.equal(editableValue(base.author, "author"), "Smith, John; Doe, Jane");
  const same = applyEdits(base, { author: "Smith, John; Doe, Jane" }, { deriveCitekey: false });
  assert.deepEqual(same.edited, []);
  const result = applyEdits(
    base,
    { year: "4 March 2021", author: "John Smith, Jane Doe, Kim Lee" },
    { deriveCitekey: false },
  );
  assert.deepEqual(result.errors, []);
  assert.equal(result.meta.year, "2021");
  assert.equal(result.meta.author, "John Smith and Jane Doe and Kim Lee");
});
