import { describe, expect, it } from "vitest";
import { computeAppend, parseBib } from "../src/lib/bib-core";
import {
  compareEntries,
  shortAuthor,
  sortAuthor,
  sortKeyText,
  toReferenceEntry,
} from "../src/lib/entry";

describe("toReferenceEntry", () => {
  it("decodes LaTeX in prose fields for display, and leaves identifiers alone", () => {
    // Regression: entryField() returns the raw TeX-escaped value, and showing it undecoded rendered "K{\"o}rper" instead of "Körper".
    const { entries } = parseBib(
      '@article{k, author={Einstein, Albert}, title={Zur K{\\"o}rper \\& more}, ' +
        "year={1905}, doi={10.1002/ANDP.19053221004}, keywords={a \\& b}}",
    );
    const entry = toReferenceEntry(entries[0]);
    expect(entry.title).toBe("Zur Körper & more");
    expect(entry.doi).toBe("10.1002/andp.19053221004"); // identifier: unchanged casing/escaping rules
    expect(entry.tags).toEqual(["a & b"]);
  });

  it("reads back the ~ and ^ it writes in prose, as \\textasciitilde{} and \\textasciicircum{}", () => {
    // Regression: decodeLatex dropped both, so the detail panel showed the value without them and saving any edit to it deleted them from library.bib.
    const title = "Scaling as N^2 for ~1000 nodes";
    const { newText } = computeAppend("", {
      citekey: "k",
      type: "misc",
      title,
    });
    expect(toReferenceEntry(parseBib(newText).entries[0]).title).toBe(title);
  });

  it("excludes a field the entry does not carry", () => {
    const { entries } = parseBib("@misc{k, title={T}}");
    const entry = toReferenceEntry(entries[0]);
    expect(entry.author).toBeNull();
    expect(entry.doi).toBeNull();
    expect(entry.tags).toEqual([]);
  });

  it("parses a single-file entry's file field as its (only, primary) file", () => {
    const { entries } = parseBib("@misc{k, title={T}, file={files/k.pdf}}");
    const entry = toReferenceEntry(entries[0]);
    expect(entry.file).toBe("files/k.pdf");
    expect(entry.files).toEqual([
      { path: "files/k.pdf", type: "PDF", description: "" },
    ]);
  });

  it("parses a multi-file entry's JabRef-style file list, first as primary", () => {
    const { entries } = parseBib(
      "@misc{k, title={T}, file={Paper:files/k.pdf:PDF;:files/k-data.csv:CSV}}",
    );
    const entry = toReferenceEntry(entries[0]);
    expect(entry.file).toBe("files/k.pdf");
    expect(entry.files).toEqual([
      { path: "files/k.pdf", type: "PDF", description: "Paper" },
      { path: "files/k-data.csv", type: "CSV", description: "" },
    ]);
  });
});

describe("sortAuthor and compareEntries", () => {
  it("sorts by first author's surname regardless of an 'and' list", () => {
    const smith = toReferenceEntry(
      parseBib("@misc{a, author={Smith, Jane and Doe, John}, title={T}}")
        .entries[0],
    );
    expect(sortAuthor(smith)).toBe("smith");
  });

  it("falls back to citekey when the sort key ties", () => {
    const a = toReferenceEntry(
      parseBib("@misc{b, author={Same, A}, title={T}}").entries[0],
    );
    const b = toReferenceEntry(
      parseBib("@misc{a, author={Same, A}, title={T}}").entries[0],
    );
    expect(compareEntries(a, b, "author")).toBeGreaterThan(0); // "b" citekey sorts after "a"
  });
});

describe("sortKeyText", () => {
  it("gives the list's type-to-jump each column's sort text, a date as its digits and a name without its accents", () => {
    const entry = toReferenceEntry(
      parseBib(
        "@misc{k, author={Ó Súilleabháin, Tomás}, title={Étude}, year={1984}, " +
          "creationdate={2026-10-04T18:20:00}, modificationdate={2026-10-06T11:11:00}}",
      ).entries[0],
    );
    expect(sortKeyText(entry, "author")).toBe("o suilleabhain");
    expect(sortKeyText(entry, "title")).toBe("etude");
    expect(sortKeyText(entry, "year")).toBe("1984");
    expect(sortKeyText(entry, "added")).toBe("20261004182000");
    expect(sortKeyText(entry, "updated")).toBe("20261006111100");
  });
});

describe("shortAuthor", () => {
  function entryFor(bib: string) {
    return toReferenceEntry(parseBib(bib).entries[0]);
  }

  it("gives one name, 'A and B' for two, and 'A et al.' for three or more (or a trailing 'others')", () => {
    expect(shortAuthor(entryFor("@misc{a, author={Doe, Jane}}"))).toBe("Doe");
    expect(
      shortAuthor(entryFor("@misc{a, author={Doe, Jane and Roe, Richard}}")),
    ).toBe("Doe and Roe");
    expect(
      shortAuthor(
        entryFor(
          "@misc{a, author={Doe, Jane and Roe, Richard and Poe, Peter}}",
        ),
      ),
    ).toBe("Doe et al.");
    expect(
      shortAuthor(entryFor("@misc{a, author={Doe, Jane and others}}")),
    ).toBe("Doe et al.");
  });

  it("is '' with no author field, shown by the caller as \"No author\"", () => {
    expect(shortAuthor(entryFor("@misc{a, title={T}}"))).toBe("");
  });

  it("splits and decodes from the RAW field, so a braced corporate author isn't split on its own 'and'", () => {
    // Regression: decoding entry.author first (already stripped of braces by toReferenceEntry) would split this into "Barnes" and "Noble".
    expect(shortAuthor(entryFor("@misc{a, author={{Barnes and Noble}}}"))).toBe(
      "Barnes and Noble",
    );
  });

  it("decodes accented TeX names for display", () => {
    expect(
      shortAuthor(
        entryFor(
          '@misc{a, author={{\\"O}zt{\\"u}rk, Ay{\\c{s}}e and Schr{\\"o}dinger, Erwin}}',
        ),
      ),
    ).toBe("Öztürk and Schrödinger");
  });
});
