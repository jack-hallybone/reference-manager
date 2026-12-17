import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { bibtexToMeta, fetchBibtexByDoi } from "../../src/bibcore/registrar.mjs";
import { renderEntry } from "../../src/bibcore/bib-render.mjs";

describe("bibtexToMeta entity decoding", () => {
  it("decodes named, decimal and hex HTML entities in a prose field", () => {
    const meta = bibtexToMeta(
      "@article{k, abstract = {Caf&#233; &amp; R&#xe9;sum&#xE9;}}",
    );
    assert.equal(meta.abstract, "Café & Résumé");
  });

  it("leaves an out-of-range numeric entity as literal text instead of throwing", () => {
    // Regression: String.fromCodePoint throws RangeError above 0x10FFFF.
    const meta = bibtexToMeta(
      "@article{k, abstract = {Sales &#99999999; Marketing}}",
    );
    assert.equal(meta.abstract, "Sales &#99999999; Marketing");
  });
});

describe("bibtexToMeta identifier fields", () => {
  it("reads a free-text identifier as its characters, sent raw, TeX-escaped or as an entity, so it is written escaped once", () => {
    for (const number of ["3 & 4", "3 \\& 4", "3 &amp; 4"]) {
      const meta = bibtexToMeta(
        `@article{k, title={T}, number={${number}}, pages={1--9}}`,
      );
      assert.equal(meta.number, "3 & 4", number);
      assert.equal(meta.pages, "1--9");
      assert.match(
        renderEntry({ ...meta, citekey: "k" }),
        /number = \{3 \\& 4\}/,
        number,
      );
    }
  });

  it("drops a formatted identifier carrying a TeX-special character rather than keep what the writer would refuse", () => {
    const meta = bibtexToMeta(
      "@book{k, title={T}, isbn={978-0-19 & 1}, year={2020%}, issn={1234-5678}}",
    );
    assert.equal(meta.isbn, null);
    assert.equal(meta.year, null);
    assert.equal(meta.issn, "1234-5678");
  });
});

describe("fetchBibtexByDoi", () => {
  const endpoints = [(doi) => `https://example.invalid/${doi}`];

  it("never reaches the network for a DOI identity.mjs would refuse", async () => {
    let called = false;
    const fetchImpl = async () => {
      called = true;
      return null;
    };
    const result = await fetchBibtexByDoi("not a doi", fetchImpl, {
      endpoints,
    });
    assert.equal(result, null);
    assert.equal(called, false);
  });

  it("refuses a body over the 256 KiB cap when Content-Length declares it", async () => {
    const fetchImpl = async () => ({
      ok: true,
      headers: { get: (h) => (h === "content-length" ? "9999999" : null) },
      text: async () => {
        throw new Error("must not read the body once Content-Length refuses it");
      },
    });
    const result = await fetchBibtexByDoi("10.1000/xyz123", fetchImpl, {
      endpoints,
    });
    assert.equal(result, null);
  });

  it("refuses a body over the cap measured by reading it, and accepts one under it", async () => {
    const over = async () => ({
      ok: true,
      headers: { get: () => null },
      text: async () => "x".repeat(300_000),
    });
    assert.equal(
      await fetchBibtexByDoi("10.1000/xyz123", over, { endpoints }),
      null,
    );

    const under = async () => ({
      ok: true,
      headers: { get: () => null },
      text: async () => "  @article{k, title={T}}\n",
    });
    assert.equal(
      await fetchBibtexByDoi("10.1000/xyz123", under, { endpoints }),
      "@article{k, title={T}}",
    );
  });

  it("times out rather than hanging on an endpoint that never answers", async () => {
    const hangs = () => new Promise(() => {});
    const start = Date.now();
    const result = await fetchBibtexByDoi("10.1000/xyz123", hangs, {
      endpoints,
      timeoutMs: 50,
    });
    assert.equal(result, null);
    assert.ok(Date.now() - start < 2000);
  });
});
