import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  decodeTexEscapes,
  fileNameOf,
  formatFileList,
  parseFileList,
  plainFieldText,
  renderFieldValue,
  renderEntry,
  unreadableFileLinks,
  MAX_FIELD_VALUE_LEN,
} from "../../src/bibcore/bib-render.mjs";
import { parseBib } from "../../src/bibcore/bib-parse.mjs";

describe("plainFieldText", () => {
  it("strips braces and backslashes, blanks a control character, and collapses whitespace", () => {
    assert.equal(
      plainFieldText("a{b}\\c\u0000d   e"),
      // The NUL becomes a blanked run (one space), then whitespace collapses.
      "abc d e",
    );
  });
});

describe("joining marks", () => {
  // Persian's zero-width non-joiner, the joiner in a Devanagari conjunct, and an emoji's variation selector: each is part of how the text is spelled.
  const spelled = "می\u200cخواهم \u0915\u094d\u200d\u0937 \u2764\ufe0f";

  it("are kept in prose, where every other invisible character is still blanked", () => {
    assert.equal(plainFieldText(spelled, { prose: true }), spelled);
    assert.equal(plainFieldText("a\u202eb\u200bc", { prose: true }), "a b c");
    assert.equal(plainFieldText(spelled), "می خواهم \u0915\u094d \u0937 \u2764");
  });

  it("are written in a prose field, a name and a field of a person's own, never in an identifier", () => {
    assert.equal(renderFieldValue("title", "می\u200cخواهم"), "{می\u200cخواهم}");
    assert.equal(
      renderFieldValue("author", "میر\u200cحسینی, علی and Doe, Jane"),
      "{میر\u200cحسینی, علی and Doe, Jane}",
    );
    assert.equal(renderFieldValue("myfield", "\u2764\ufe0f"), "{\u2764\ufe0f}");
    assert.equal(renderFieldValue("title", "a\u202eb"), "{a b}");
    assert.equal(renderFieldValue("volume", "1\u200d2"), "{1 2}");
    assert.equal(renderFieldValue("eprint", "2101.\u200c00001"), null);
    assert.equal(renderFieldValue("doi", "10.1000/a\u200cb"), null);
    assert.match(
      renderEntry({ type: "misc", citekey: "k\u200cx", title: "t" }),
      /^@misc\{kx,/,
    );
  });
});

describe("renderFieldValue", () => {
  it("TeX-escapes special characters in a prose field and in a free-text identifier such as pages", () => {
    assert.equal(renderFieldValue("note", "5% & more"), "{5\\% \\& more}");
    // BibTeX and biber copy pages, volume and issue into the .bbl as TeX source, where a raw '_' or '&' stops the build.
    assert.equal(renderFieldValue("pages", "10_20"), "{10\\_20}");
    assert.equal(renderFieldValue("number", "3 & 4"), "{3 \\& 4}");
    assert.equal(renderFieldValue("title", "a_b"), "{a\\_b}");
  });

  it("refuses a TeX-special character in a formatted identifier rather than escape it, and writes eprint verbatim", () => {
    assert.equal(renderFieldValue("isbn", "978-0-19 & 1"), null);
    assert.equal(renderFieldValue("date", "2020-01&"), null);
    assert.equal(renderFieldValue("year", "2004~"), null);
    assert.equal(renderFieldValue("isbn", "978-0-19-852663-6"), "{978-0-19-852663-6}");
    // biber hands eprint to LaTeX verbatim, so an escape would become part of it.
    assert.equal(renderFieldValue("eprint", "hep-th_9901001"), "{hep-th_9901001}");
  });

  it("keeps a brace pair around a whole name in a name list, so an organisation stays one name, and strips every other brace", () => {
    assert.equal(
      renderFieldValue("author", "Doe, Jane and {Barnes & Noble and Sons}"),
      "{Doe, Jane and {Barnes \\& Noble and Sons}}",
    );
    assert.equal(
      renderFieldValue("editor", "{a}{b} and {c\\d} and {e}} and {f"),
      "{ab and cd and e and f}",
    );
    // Only in a name list: a title's braces still go.
    assert.equal(renderFieldValue("title", "A {DNA} study"), "{A DNA study}");
    const [entry] = parseBib(
      renderEntry({ type: "misc", citekey: "k", author: "{A and B} and C" }),
    ).entries;
    assert.equal(entry.author, "{A and B} and C");
  });

  it("refuses a forbidden field name and one with an invalid shape", () => {
    assert.equal(renderFieldValue("crossref", "x"), null);
    assert.equal(renderFieldValue("Not Valid!", "x"), null);
  });
});

describe("decodeTexEscapes", () => {
  it("undoes exactly what renderFieldValue escaped, leaving other LaTeX such as a range's -- alone", () => {
    const pages = "1--9 # $ % & _ ^ ~ 10";
    const written = renderFieldValue("pages", pages).slice(1, -1);
    assert.equal(
      written,
      "1--9 \\# \\$ \\% \\& \\_ \\textasciicircum{} \\textasciitilde{} 10",
    );
    assert.equal(decodeTexEscapes(written), pages);
  });
});

describe("renderFieldValue / url", () => {
  it("percent-encodes the braces and backslash a URL keeps raw in its query or fragment, so the value can't close its field", () => {
    const hostile = "https://example.org/?q=},keywords={pwned#a\\b";
    assert.equal(
      renderFieldValue("url", hostile),
      "{https://example.org/?q=%7D,keywords=%7Bpwned#a%5Cb}",
    );
    const { entries } = parseBib(
      renderEntry({ type: "misc", citekey: "k", title: "T", url: hostile }),
    );
    assert.deepEqual(
      entries[0].fields.map((f) => f.name),
      ["title", "url"],
    );
  });

  it("refuses a URL that percent-encoding would take past MAX_FIELD_VALUE_LEN", () => {
    const url = `https://example.org/?q=${"{".repeat(MAX_FIELD_VALUE_LEN / 2)}`;
    assert.equal(renderFieldValue("url", url), null);
  });
});

describe("renderFieldValue / doi, url and eprint", () => {
  it("drops one holding a brace, a backslash or TeX's ^^ notation, rather than write it or strip it into another identifier", () => {
    for (const [name, value] of [
      ["doi", "10.1234/x}, note = {Injected"],
      ["doi", String.raw`10.1234/x\input /etc/passwd\relax`],
      ["doi", "10.1234/^^5cinput^^7b/etc/passwd^^7d"],
      ["url", "https://example.org/p?x=^^5cinput"],
      ["eprint", "^^5cinput^^7b/etc/passwd^^7d"],
      ["eprint", String.raw`\input /etc/passwd`],
    ]) {
      assert.equal(renderFieldValue(name, value), null, `${name} ${value}`);
    }
    const { entries } = parseBib(
      renderEntry({
        type: "misc",
        citekey: "k",
        title: "T",
        doi: "10.1234/x}, note = {Injected",
      }),
    );
    assert.deepEqual(
      entries[0].fields.map((f) => f.name),
      ["title"],
    );
  });

  it("writes an ordinary one as it is", () => {
    assert.equal(
      renderFieldValue("doi", "https://doi.org/10.1016/S0140-6736(20)30183-5"),
      "{10.1016/s0140-6736(20)30183-5}",
    );
    assert.equal(
      renderFieldValue("url", "https://arxiv.org/abs/2101.00001v2"),
      "{https://arxiv.org/abs/2101.00001v2}",
    );
    assert.equal(
      renderFieldValue("eprint", "hep-th/9901001"),
      "{hep-th/9901001}",
    );
  });
});

describe("safeFileReference / fileNameOf", () => {
  it("accepts a bare or files/-prefixed name of any extension, but refuses a path escape or an over-length one", () => {
    assert.equal(fileNameOf("smith2024.pdf"), "smith2024.pdf");
    assert.equal(fileNameOf("files/smith2024.pdf"), "smith2024.pdf");
    // Any file type may be linked; bibcore enforces no PDF-only rule.
    assert.equal(fileNameOf("files/notes.docx"), "notes.docx");
    assert.equal(fileNameOf("files/no-extension"), "no-extension");
    assert.equal(fileNameOf("files/../../etc/passwd"), null);
    assert.equal(fileNameOf(`files/${"a".repeat(201)}.pdf`), null);
  });
});

describe("parseFileList / formatFileList", () => {
  it("round-trips a multi-file list whose description carries the list's own separators", () => {
    const files = [
      { path: "files/a.pdf", description: "intro: part;one", type: "" },
      { path: "files/b.csv", description: "", type: "" },
    ];
    const formatted = formatFileList(files);
    const parsed = parseFileList(formatted);
    assert.equal(parsed.length, 2);
    assert.equal(parsed[0].description, "intro: part;one");
    assert.equal(parsed[0].path, "files/a.pdf");
    assert.equal(parsed[1].path, "files/b.csv");
  });

  it("reads JabRef's escaped backslash as one, even ending a description, and writes it back as JabRef did", () => {
    // Unescaped a level at a time, "\\" read as two backslashes, doubled on every rewrite, and one ending a description escaped the ":" after it, linking files/PDF.
    const jabref = String.raw`Scan C\\D:files/a.pdf:PDF;Draft\\:files/b.pdf:PDF`;
    assert.deepEqual(parseFileList(jabref), [
      { description: "Scan C\\D", path: "files/a.pdf", type: "PDF" },
      { description: "Draft\\", path: "files/b.pdf", type: "PDF" },
    ]);
    assert.equal(formatFileList(parseFileList(jabref)), jabref);
  });

  it("keeps JabRef's fourth column, the file's source address, through a rewrite, even of the last file left", () => {
    const jabref = String.raw`:files/a.pdf:PDF:https\://arxiv.org/pdf/2101.00001;:files/b.pdf:PDF`;
    const files = parseFileList(jabref);
    assert.equal(files[0].sourceUrl, "https://arxiv.org/pdf/2101.00001");
    assert.equal(formatFileList(files), jabref);
    // A bare path has nowhere to keep it, so one file with a source address stays in list form.
    assert.equal(
      formatFileList(files.slice(0, 1)),
      String.raw`:files/a.pdf:PDF:https\://arxiv.org/pdf/2101.00001`,
    );
    assert.equal(formatFileList(files.slice(1)), "files/b.pdf");
    // Another tool's URL with its ":" left unescaped still reads whole, and is written back escaped.
    const [unescaped] = parseFileList(":files/a.pdf:PDF:https://x.org/a.pdf");
    assert.equal(unescaped.sourceUrl, "https://x.org/a.pdf");
    assert.equal(
      formatFileList([unescaped]),
      String.raw`:files/a.pdf:PDF:https\://x.org/a.pdf`,
    );
  });

  it("reads an unescaped Windows drive as part of its path, as JabRef does, so it is never a link to files/c", () => {
    const drive = String.raw`:c:\papers\smith2020.pdf:PDF`;
    assert.deepEqual(parseFileList(drive), []);
    assert.deepEqual(unreadableFileLinks(drive), [
      String.raw`c:\papers\smith2020.pdf`,
    ]);
    // Zotero's form: no description column at all.
    assert.deepEqual(unreadableFileLinks(String.raw`C:\Zotero\s.pdf`), [
      String.raw`C:\Zotero\s.pdf`,
    ]);
  });
});

describe("renderEntry / MAX_FIELD_VALUE_LEN", () => {
  it("writes a realistic CERN-scale author list in full, without truncating", () => {
    // ATLAS/CMS-style collaborations can credit 5,000+ named authors; a plain "Lastname, F." list at that scale is still well inside MAX_FIELD_VALUE_LEN.
    const cernScale = Array.from(
      { length: 5200 },
      (_, i) => `Lastname${i}, F.`,
    ).join(" and ");
    assert.ok(cernScale.length < MAX_FIELD_VALUE_LEN);
    const entry = renderEntry({
      type: "article",
      citekey: "k",
      author: cernScale,
    });
    const written = entry.match(/author = \{([^}]*)\}/)[1];
    assert.equal(written, cernScale);
  });

  it("still truncates a field engineered to be far beyond any real paper", () => {
    const long = "x".repeat(MAX_FIELD_VALUE_LEN + 500);
    const entry = renderEntry({ type: "misc", citekey: "k", title: long });
    const written = entry.match(/title = \{(x+)\}/)[1];
    assert.equal(written.length, MAX_FIELD_VALUE_LEN);
  });
});
