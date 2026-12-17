import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { localTimestamp, readTimestamps, safeTimestamp } from "../../src/bibcore/timestamp.mjs";

describe("localTimestamp", () => {
  it("zero-pads every field for a date early in the month with single-digit parts", () => {
    assert.equal(
      localTimestamp(new Date(2026, 0, 2, 3, 4, 5)),
      "2026-01-02T03:04:05",
    );
  });
});

describe("safeTimestamp", () => {
  it("trims a zone offset or Z suffix, and refuses a malformed or missing value", () => {
    assert.equal(safeTimestamp("2026-01-02T03:04:05Z"), "2026-01-02T03:04:05");
    assert.equal(safeTimestamp("2026-01-02T03:04:05+02:00"), "2026-01-02T03:04:05");
    assert.equal(safeTimestamp("not a timestamp"), null);
    assert.equal(safeTimestamp(null), null);
  });
});

describe("readTimestamps", () => {
  it("prefers JabRef's field name and falls back to Better BibTeX's", () => {
    const both = readTimestamps((name) =>
      name === "creationdate"
        ? "2026-01-01T00:00:00"
        : name === "date-added"
          ? "2020-01-01T00:00:00"
          : null,
    );
    assert.equal(both.added, "2026-01-01T00:00:00");

    const fallbackOnly = readTimestamps((name) =>
      name === "date-modified" ? "2020-02-02T00:00:00" : null,
    );
    assert.equal(fallbackOnly.updated, "2020-02-02T00:00:00");
  });
});
