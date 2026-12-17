import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  checkTag,
  parseKeywords,
  renameTagPrefix,
  tagWithin,
} from "../../src/bibcore/keywords.mjs";

describe("parseKeywords", () => {
  it("splits on comma or semicolon, trims, and dedupes case-insensitively while keeping first-seen casing", () => {
    assert.deepEqual(
      parseKeywords(" PhD ; phd, methods/fMRI ,methods/fMRI"),
      ["PhD", "methods/fMRI"],
    );
  });
});

describe("checkTag", () => {
  it("rejects a structural character and an over-length tag; accepts a valid hierarchical one", () => {
    assert.match(checkTag("a,b"), /may not contain/);
    assert.match(checkTag("a".repeat(201)), /longer than/);
    assert.equal(checkTag("phd/chapter2"), null);
  });
});

describe("tagWithin / renameTagPrefix", () => {
  it("matches a hierarchy segment boundary, not a bare string prefix", () => {
    assert.equal(tagWithin("a/b", "a"), true);
    assert.equal(tagWithin("ab", "a"), false); // "ab" is not "a" or below it
    assert.equal(renameTagPrefix("a/b", "a", "x"), "x/b");
    assert.equal(renameTagPrefix("ab", "a", "x"), "ab"); // untouched
  });
});
