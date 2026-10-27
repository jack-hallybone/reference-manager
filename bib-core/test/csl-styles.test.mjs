import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import {
  CITATION_STYLES,
  CSL_LOCALES,
  STYLE_DETAILS,
} from "../src/csl-styles.mjs";

const CSL_DIR = new URL("../csl/", import.meta.url);

describe("csl-styles", () => {
  it("pins every file in csl/ by the SHA-256 of its bytes, and lists nothing else", () => {
    // Only the Word add-in checks these, on each file it fetches: a file changed here without its pin would otherwise pass until it is next copied there.
    const pins = new Map([
      ...CITATION_STYLES.map(({ id }) => [
        `${id}.csl`,
        STYLE_DETAILS[id].sha256,
      ]),
      ...Object.values(CSL_LOCALES).map(({ file, sha256 }) => [file, sha256]),
    ]);
    assert.deepEqual([...pins.keys()].sort(), readdirSync(CSL_DIR).sort());
    for (const [file, sha256] of pins) {
      const bytes = readFileSync(new URL(file, CSL_DIR));
      assert.equal(
        createHash("sha256").update(bytes).digest("hex"),
        sha256,
        file,
      );
    }
  });

  it("gives every style its details, and a locale csl/ holds", () => {
    assert.deepEqual(
      Object.keys(STYLE_DETAILS).sort(),
      CITATION_STYLES.map(({ id }) => id).sort(),
    );
    for (const { id, locale } of CITATION_STYLES) {
      assert.ok(
        Object.hasOwn(CSL_LOCALES, locale),
        `${id} renders in ${locale}`,
      );
    }
  });
});
