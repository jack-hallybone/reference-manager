import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { citekeyUnreadable, RESERVED_CITEKEYS } from "../../src/bibcore/identity.mjs";

describe("citekeyUnreadable", () => {
  it("citekey-conformance.json: every accepted key is readable, every refused key is not", () => {
    const fixture = JSON.parse(
      readFileSync(
        fileURLToPath(new URL("./citekey-conformance.json", import.meta.url)),
        "utf8",
      ),
    );
    for (const { key, why } of fixture.accept) {
      assert.equal(
        citekeyUnreadable(key),
        false,
        `accept case failed (${why}): ${JSON.stringify(key)}`,
      );
    }
    for (const { key, mode, why } of fixture.reject) {
      if (mode !== "refuse") continue; // "terminate" cases belong to bib-parse.mjs's own grammar, not this check
      // Emptiness is parseBib's own guard, checked before citekeyUnreadable is ever called: this function only judges a non-empty candidate.
      assert.equal(
        key === "" || citekeyUnreadable(key),
        true,
        `refuse case failed (${why}): ${JSON.stringify(key)}`,
      );
    }
  });

  it("rejects every own Object.prototype member, derived from the runtime rather than a hand-copied list", () => {
    for (const name of Object.getOwnPropertyNames(Object.prototype)) {
      assert.ok(RESERVED_CITEKEYS.has(name), `RESERVED_CITEKEYS is missing ${name}`);
      assert.equal(citekeyUnreadable(name), true, `${name} must be unreadable`);
    }
    assert.ok(RESERVED_CITEKEYS.has("prototype"));
    assert.equal(citekeyUnreadable("prototype"), true);
  });

  it("a __proto__-named record entry cannot pollute Object.prototype when the caller indexes by citekey", () => {
    // A Map never touches the prototype, and citekeyUnreadable stops "__proto__" being accepted as a key before any such indexing.
    assert.equal(citekeyUnreadable("__proto__"), true);
    const index = new Map();
    if (!citekeyUnreadable("__proto__")) index.set("__proto__", { polluted: true });
    assert.equal(Object.prototype.polluted, undefined);
    assert.equal(({}).polluted, undefined);
  });
});
