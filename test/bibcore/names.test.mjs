import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { cpuUsage } from "node:process";
import { familyName, shortAuthors, splitNames } from "../../src/bibcore/names.mjs";

describe("splitNames", () => {
  it("splits on a whitespace-delimited 'and' in any case, never inside a word or a braced group", () => {
    assert.deepEqual(
      splitNames("Anderson, Ann AND {Barnes and Noble} and\n Brandon Smith"),
      ["Anderson, Ann", "{Barnes and Noble}", "Brandon Smith"],
    );
  });

  it("returns nothing for a missing or blank value", () => {
    assert.deepEqual(splitNames(null), []);
    assert.deepEqual(splitNames("   "), []);
  });

  it("reads a long run of blanks in time linear in its length, and still splits on an 'and' after one", () => {
    // Trying the "and" match at every blank re-read the rest of the run each time: most of a second per field like this, and a reload reads every entry's.
    const run = " ".repeat(19980);
    // CPU time, not wall time: the ten calls take 27 to 50 ms of CPU alone, beside sixteen busy processes or on a quarter of a CPU, and the quadratic version over 5 s, while four verifies running together stretched their wall time to 1,095 ms.
    const start = cpuUsage();
    for (let i = 0; i < 10; i++) {
      assert.deepEqual(splitNames(`Doe, J${run}x`), ["Doe, J x"]);
    }
    const { user, system } = cpuUsage(start);
    assert.ok(
      (user + system) / 1000 < 1000,
      "split time grew with the square of the run's length",
    );
    assert.deepEqual(splitNames(`Doe, J${run}and Roe`), ["Doe, J", "Roe"]);
  });
});

describe("familyName", () => {
  it("reads 'von Last, First' and 'First von Last' alike", () => {
    assert.equal(familyName("van Beethoven, Ludwig"), "van Beethoven");
    assert.equal(familyName("Ludwig van Beethoven"), "van Beethoven");
    assert.equal(familyName("Doe, Jr., Jane"), "Doe");
    assert.equal(familyName("J. R. R. Tolkien"), "Tolkien");
  });

  it("keeps a braced group whole and leaves TeX encoding for the caller to decode", () => {
    assert.equal(familyName("{World Health Organization}"), "{World Health Organization}");
    assert.equal(familyName("Jean {de la Fontaine}"), "{de la Fontaine}");
    assert.equal(familyName('{\\"O}zt{\\"u}rk, Ay{\\c{s}}e'), '{\\"O}zt{\\"u}rk');
  });
});

describe("shortAuthors", () => {
  it("gives one name, 'A and B' for two, and 'A et al.' for three or more", () => {
    assert.equal(shortAuthors(["Doe"]), "Doe");
    assert.equal(shortAuthors(["Doe", "Roe"]), "Doe and Roe");
    assert.equal(shortAuthors(["Doe", "Roe", "Poe"]), "Doe et al.");
  });

  it("reads BibTeX's trailing 'others' as et al. and ignores blank names", () => {
    assert.equal(shortAuthors(["Doe", "others"]), "Doe et al.");
    assert.equal(shortAuthors(["Doe", "Roe", "Others"]), "Doe et al.");
    assert.equal(shortAuthors(["", " Doe ", null]), "Doe");
    assert.equal(shortAuthors([]), "");
  });
});
