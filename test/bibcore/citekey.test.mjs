import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { suggestedFileBaseName } from "../../src/bibcore/citekey.mjs";

describe("suggestedFileBaseName", () => {
  it("builds ShortAuthor-Year-Title, folding accents and collapsing punctuation/whitespace", () => {
    assert.equal(
      suggestedFileBaseName(
        {
          author: "Einstein, Albert",
          year: "1905",
          title: "Zur Elektrodynamik bewegter Körper",
        },
        "einstein1905",
      ),
      "Einstein-1905-Zur-Elektrodynamik-bewegter-Korper",
    );
  });

  it("keys off the first author of an 'A and B' list", () => {
    assert.equal(
      suggestedFileBaseName(
        { author: "Doe, Jane and Roe, Richard", year: "2020", title: "Widgets" },
        "doe2020widgets",
      ),
      "Doe-2020-Widgets",
    );
  });

  it("truncates a long title rather than exceeding a filesystem name limit", () => {
    const title = "A ".repeat(80) + "Study";
    const name = suggestedFileBaseName(
      { author: "Smith", year: "2020", title },
      "smith2020study",
    );
    assert.ok(name.length < 80);
    assert.ok(!name.endsWith("-"));
  });

  it("falls back to the citekey when author, year or title is missing", () => {
    assert.equal(
      suggestedFileBaseName({ year: "2020", title: "Widgets" }, "anon2020widgets"),
      "anon2020widgets",
    );
    assert.equal(
      suggestedFileBaseName({ author: "Smith", title: "Widgets" }, "smith2020widgets"),
      "smith2020widgets",
    );
    assert.equal(
      suggestedFileBaseName({ author: "Smith", year: "2020" }, "smith2020widgets"),
      "smith2020widgets",
    );
  });

  it("falls back to the citekey when the sanitized fragments would be empty", () => {
    // A "title" of only punctuation sanitizes to nothing.
    assert.equal(
      suggestedFileBaseName(
        { author: "Smith", year: "2020", title: "***" },
        "smith2020ref",
      ),
      "smith2020ref",
    );
  });

  it("never emits a character outside bib-render's FILE_NAME charset", () => {
    const name = suggestedFileBaseName(
      { author: "O'Brien, Seán", year: "1999", title: "Café & Bar: 50% Off!" },
      "obrien1999cafe",
    );
    assert.match(name, /^[A-Za-z0-9_-]+$/);
  });
});
