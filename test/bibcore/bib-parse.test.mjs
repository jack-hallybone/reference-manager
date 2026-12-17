import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  parseBib,
  MAX_BIB_TEXT_LEN,
  MAX_BIB_ENTRIES,
  MAX_BIB_FIELDS,
} from "../../src/bibcore/bib-parse.mjs";

describe("parseBib / MAX_BIB_TEXT_LEN", () => {
  it("refuses a file over the whole-file length cap before parsing any of it", () => {
    // Parsing refuses this file's first entry on sight, since it uses '(', so only a cap checked before parsing begins gives this error. The 200 ms bar this replaces passed even with the check moved after the parse, which takes about 40 to 75 ms.
    const text = "@misc(k, title = {T})\n" + "x".repeat(MAX_BIB_TEXT_LEN);
    assert.throws(
      () => parseBib(text),
      /too large to parse/,
      "the length cap was not checked before parsing began",
    );
  });

  it("accepts a file of exactly MAX_BIB_TEXT_LEN characters", () => {
    // No real entries needed: this proves the check's own boundary ('>' not '>='), not the parser's throughput.
    const text = "x".repeat(MAX_BIB_TEXT_LEN);
    const { entries } = parseBib(text);
    assert.equal(entries.length, 0);
  });
});

describe("parseBib / MAX_BIB_ENTRIES", () => {
  it("refuses more than MAX_BIB_ENTRIES entries, e.g. a 20,001-entry import", () => {
    const text = Array.from(
      { length: MAX_BIB_ENTRIES + 1 },
      (_, i) => `@misc{k${i},title={T}}`,
    ).join("\n");
    assert.throws(() => parseBib(text), /more than 20000 entries/);
  });

  it("accepts exactly MAX_BIB_ENTRIES entries", () => {
    const text = Array.from(
      { length: MAX_BIB_ENTRIES },
      (_, i) => `@misc{k${i},title={T}}`,
    ).join("\n");
    const { entries } = parseBib(text);
    assert.equal(entries.length, MAX_BIB_ENTRIES);
  });

  it("counts @string/@preamble/@comment blocks too, not just identity-bearing entries", () => {
    // Each still costs the brace-matching the count exists to bound, though none reaches the `entries` array.
    const text = Array.from(
      { length: MAX_BIB_ENTRIES + 1 },
      (_, i) => `@string{s${i} = "x"}`,
    ).join("\n");
    assert.throws(() => parseBib(text), /more than 20000 entries/);
  });
});

describe("parseBib / MAX_BIB_FIELDS", () => {
  it("refuses an entry built from more than MAX_BIB_FIELDS tiny fields — the shape a byte or entry cap alone would miss", () => {
    // One entry, well under MAX_BIB_TEXT_LEN in bytes, so only the field-count cap catches this.
    const fields = Array.from(
      { length: MAX_BIB_FIELDS + 1 },
      (_, i) => `f${i}={}`,
    ).join(",");
    const text = `@misc{k,${fields}}`;
    assert.ok(text.length < MAX_BIB_TEXT_LEN);
    assert.throws(
      () => parseBib(text),
      /more than 2000000 fields across its entries/,
    );
  });

  it("accepts a realistic entry with many named fields, well under the cap", () => {
    const fields = Array.from({ length: 1000 }, (_, i) => `f${i}={v${i}}`).join(
      ",",
    );
    const { entries } = parseBib(`@misc{k,${fields}}`);
    assert.equal(entries[0].fields.length, 1000);
  });

  it("totals fields ACROSS entries, not just within one", () => {
    // Just over the cap in total, though every one of the ~10,000 entries is small and ordinary-shaped.
    const perEntry = 201;
    const entryCount = Math.floor(MAX_BIB_FIELDS / perEntry) + 1;
    const fields = Array.from({ length: perEntry }, (_, i) => `f${i}={}`).join(
      ",",
    );
    const text = Array.from(
      { length: entryCount },
      (_, i) => `@misc{k${i},${fields}}`,
    ).join("\n");
    assert.throws(
      () => parseBib(text),
      /more than 2000000 fields across its entries/,
    );
  });
});

describe("parseBib / line breaks", () => {
  it("reads a lone \\r as a line break, so a classic-Mac file's '% Encoding' header comments out only itself", () => {
    const text =
      "% Encoding: UTF-8\r\r@article{a, title={A}}\r\r% @misc{b, title={B}}\r@misc{c, title={C}}\r";
    const { entries } = parseBib(text);
    assert.deepEqual(
      entries.map((e) => [e.citekey, e.commented]),
      [
        ["a", false],
        ["b", true],
        ["c", false],
      ],
    );
  });

  it("refuses an entry token alone on a line ended by a lone \\r, as it does one ended by \\n", () => {
    for (const eol of ["\n", "\r\n", "\r"]) {
      assert.throws(
        () => parseBib(`@misc{a, title={A}}${eol}@article${eol}@misc{b}`),
        /Truncated BibTeX entry/,
        JSON.stringify(eol),
      );
    }
  });

  it("parses a file with no \\n in time linear in its length", () => {
    // A classic-Mac or one-line file: searching back from each entry for the previous "\n" re-read everything before it, about ten seconds for this one.
    const text = Array.from(
      { length: MAX_BIB_ENTRIES },
      (_, i) => `@misc{k${i}, title={T}}`,
    ).join(`\r${" ".repeat(100)}`);
    const t0 = Date.now();
    assert.equal(parseBib(text).entries.length, MAX_BIB_ENTRIES);
    assert.ok(
      Date.now() - t0 < 2000,
      "parse time grew with the square of the file's length",
    );
  });
});

describe("parseBib / % comments", () => {
  it("marks every entry on a % line as commented, and none on the next", () => {
    const { entries } = parseBib(
      "% @misc{a, title={A}} @misc{b, title={B}}\n@misc{c, title={C}}",
    );
    assert.deepEqual(
      entries.map((e) => [e.citekey, e.commented]),
      [
        ["a", true],
        ["b", true],
        ["c", false],
      ],
    );
  });

  it("reads a line's leading blanks once, however many entries share the line", () => {
    // Read again for each entry on the line: about four seconds for this one.
    const text =
      " ".repeat(1_000_000) +
      Array.from({ length: 8000 }, (_, i) => `@misc{k${i}, title={T}}`).join(
        " ",
      );
    const t0 = Date.now();
    assert.equal(parseBib(text).entries.length, 8000);
    assert.ok(
      Date.now() - t0 < 2000,
      "parse time grew with the blanks times the entries",
    );
  });
});

describe("parseBib / a shared DOI", () => {
  it("names both entries, so the person knows which to fix", () => {
    assert.throws(
      () =>
        parseBib(
          "@article{smith2020, doi={10.1000/xyz}}\n@misc{x, title={X}}\n@article{smith2020a, doi={https://doi.org/10.1000/XYZ}}",
        ),
      /^BibParseError: Duplicate DOI in library\.bib: smith2020 and smith2020a have the same one$/,
    );
  });
});

describe("parseBib / repeated texts", () => {
  it("answers a text it parsed recently with the same frozen result, and parses a changed one afresh", () => {
    const text = "@misc{a, title={A}}\n@misc{b, title={B}}\n";
    const first = parseBib(text);
    // An equal string built separately, as a file read back from disk is.
    const again = parseBib(["@misc{a, title={A}}", "@misc{b, title={B}}", ""].join("\n"));
    assert.equal(again, first);
    assert.ok(Object.isFrozen(first.entries));
    assert.ok(Object.isFrozen(first.entries[0]));
    assert.ok(Object.isFrozen(first.entries[0].fields[0]));
    assert.throws(() => {
      "use strict";
      first.entries[0].fields[0].value = "changed";
    }, TypeError);
    const changed = parseBib(text.replace("{B}", "{C}"));
    assert.notEqual(changed, first);
    assert.equal(changed.entries[1].title, "C");
  });

  it("still refuses a broken text every time it is read", () => {
    const broken = "@misc{a, title={A}\n";
    assert.throws(() => parseBib(broken), /Unbalanced/);
    assert.throws(() => parseBib(broken), /Unbalanced/);
  });
});
