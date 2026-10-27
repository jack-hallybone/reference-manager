import { describe, expect, it } from "vitest";
import { formatReferences } from "../src/lib/citationFormat";
import { CITATION_STYLES } from "../src/lib/citationStyles";

const ARTICLE = `@article{doe2020,
  author = {Doe, Jane and Roe, Richard},
  title = {A study of tests},
  journal = {Journal of Tests},
  volume = {4},
  number = {2},
  pages = {10--20},
  year = {2020}
}`;

const BOOK = `@book{knuth1984,
  author = {Knuth, Donald E.},
  title = {Literate programming},
  publisher = {Addison-Wesley},
  year = {1984}
}`;

// Each style's first use loads the citation engine or parses its style file, which jsdom does far more slowly than a browser: on a busy machine that passes vitest's 5-second default.
describe("formatReferences", { timeout: 30_000 }, () => {
  it("formats an article in APA, its journal and volume in italics, beside the same words as plain text", async () => {
    expect(await formatReferences(ARTICLE, "apa")).toEqual({
      html: "<p>Doe, J., &#38; Roe, R. (2020). A study of tests. <i>Journal of Tests</i>, <i>4</i>(2), 10–20.</p>",
      text: "Doe, J., & Roe, R. (2020). A study of tests. Journal of Tests, 4(2), 10–20.",
    });
  });

  it("numbers IEEE references in the order given, each label on its own reference's line", async () => {
    const { html, text } = await formatReferences(
      `${BOOK}\n\n${ARTICLE}\n`,
      "ieee",
    );
    expect(text).toBe(
      "[1] D. E. Knuth, Literate programming. Addison-Wesley, 1984.\n" +
        "[2] J. Doe and R. Roe, “A study of tests,” Journal of Tests, vol. 4, no. 2, pp. 10–20, 2020.",
    );
    expect(html).toBe(
      "<p>[1] D. E. Knuth, <i>Literate programming</i>. Addison-Wesley, 1984.</p>\n" +
        "<p>[2] J. Doe and R. Roe, “A study of tests,” <i>Journal of Tests</i>, vol. 4, no. 2, pp. 10–20, 2020.</p>",
    );
  });

  it("keeps a journal's name as written, and reads each entry in its own language, as the Word add-in does", async () => {
    const { text } = await formatReferences(
      `@article{einstein1905,
  author = {Einstein, Albert},
  title = {Zur Elektrodynamik bewegter K{\\"o}rper},
  journal = {Annalen der Physik},
  volume = {322},
  pages = {891--921},
  year = {1905},
  langid = {german}
}

@article{smith2021,
  author = {Smith, Ann},
  title = {A Title In Title Case},
  journal = {Some Journal},
  year = {2021}
}`,
      "apa",
    );
    expect(text).toBe(
      "Einstein, A. (1905). Zur Elektrodynamik bewegter Körper. Annalen der Physik, 322, 891–921.\n" +
        "Smith, A. (2021). A title in title case. Some Journal.",
    );
  });

  it("sets a style in its own locale, Harvard's British quotation marks included", async () => {
    const { text } = await formatReferences(ARTICLE, "harvard-cite-them-right");
    expect(text).toBe(
      "Doe, J. and Roe, R. (2020) ‘A study of tests’, Journal of Tests, 4(2), pp. 10–20.",
    );
  });

  it("copies a @misc as a document, not as the preprint Nature would call it", async () => {
    const { text } = await formatReferences(
      "@misc{web2021, author = {Doe, Jane}, title = {A thing on the web}, year = {2021}}",
      "nature",
    );
    expect(text).toBe("1. Doe, J. A thing on the web. (2021).");
  });

  it("reads the identifiers this app writes TeX-escaped as plain text, as the Word add-in does", async () => {
    const { text } = await formatReferences(
      "@article{x, author = {Doe, Jane}, title = {T}, journal = {J}, number = {3 \\& 4}, pages = {12--15}, year = {2020}}",
      "ieee",
    );
    expect(text).toContain("no. 3 & 4, pp. 12–15");
  });

  it("copies markup in a field as text, never as HTML", async () => {
    const { html, text } = await formatReferences(
      "@article{x, author = {Doe, Jane}, title = {Why <script>alert(1)</script> matters}, journal = {J}, year = {2020}}",
      "apa",
    );
    expect(html).not.toContain("<script");
    expect(text).toContain("Why <script>alert(1)</script> matters");
  });

  it("refuses rather than leave out an entry the style lists nowhere", async () => {
    await expect(
      formatReferences(
        `${ARTICLE}\n\n@letter{note, author = {Doe, Jane}, title = {A letter}, year = {2020}}`,
        "apa",
      ),
    ).rejects.toThrow("@note has no reference-list entry in this style.");
  });

  it.each(CITATION_STYLES.map((style) => style.id))(
    "has a style file for %s",
    async (style) => {
      expect((await formatReferences(ARTICLE, style)).text).toContain("Doe");
    },
  );
});
