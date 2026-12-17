import test from "node:test";
import assert from "node:assert/strict";
import { parseJson, SafeInputError } from "../../src/bibcore/safe-json.mjs";

const BOUNDS = { maxBytes: 1000, maxDepth: 8, maxKeys: 100 };

test("parseJson parses ordinary JSON within its bounds", () => {
  const parsed = parseJson('{"a":1,"b":[1,2,3]}', BOUNDS);
  assert.equal(parsed.a, 1);
  assert.deepEqual(parsed.b, [1, 2, 3]);
  // Every object node is reparented to a null prototype (the reviver's own defense-in-depth), so this can never be a plain-object deepEqual.
  assert.equal(Object.getPrototypeOf(parsed), null);
});

test("parseJson requires maxBytes, maxDepth and maxKeys to be given explicitly", () => {
  // No defaults: an omitted bound must fail loudly, not silently mean "unbounded".
  assert.throws(
    () => parseJson("{}", { maxBytes: 1000, maxDepth: 8 }),
    TypeError,
  );
  assert.throws(
    () => parseJson("{}", { maxBytes: 1000, maxDepth: 8, maxKeys: 0 }),
    TypeError,
  );
  assert.throws(
    () => parseJson("{}", { maxBytes: 1000, maxDepth: 8, maxKeys: -1 }),
    TypeError,
  );
});

test("parseJson refuses non-string input, empty text, and invalid JSON", () => {
  assert.throws(() => parseJson(42, BOUNDS), SafeInputError);
  assert.throws(() => parseJson("   ", BOUNDS), SafeInputError);
  assert.throws(() => parseJson("{not json", BOUNDS), SafeInputError);
});

test("parseJson refuses a scalar top level — only an object or array is accepted", () => {
  assert.throws(() => parseJson("42", BOUNDS), SafeInputError);
  assert.throws(() => parseJson('"just a string"', BOUNDS), SafeInputError);
});

test("parseJson enforces the byte cap before parsing", () => {
  const big = `{"a":"${"x".repeat(2000)}"}`;
  assert.throws(() => parseJson(big, BOUNDS), SafeInputError);
});

test("parseJson enforces the byte cap on multi-byte UTF-8 text even under the char-length cap", () => {
  // Length is checked first as a cheap pre-filter, but the real gate is encoded bytes.
  const tight = { maxBytes: 10, maxDepth: 8, maxKeys: 100 };
  const text = '{"a":"' + "€".repeat(3) + '"}'; // 3 chars but 9 bytes just for the euros
  assert.throws(() => parseJson(text, tight), SafeInputError);
});

test("parseJson counts nesting depth only outside strings, so bracket-like text in a value is not nesting", () => {
  const notNested = JSON.stringify({ title: "[[[not actually nested]]]" });
  assert.doesNotThrow(() => parseJson(notNested, BOUNDS));
});

test("parseJson refuses a document nested deeper than maxDepth", () => {
  let value = "0";
  for (let i = 0; i < 20; i++) value = `[${value}]`;
  assert.throws(() => parseJson(value, BOUNDS), SafeInputError);
});

test("parseJson refuses a document with more entries than maxKeys", () => {
  const many = { maxBytes: 100_000, maxDepth: 8, maxKeys: 5 };
  const obj = Object.fromEntries(
    Array.from({ length: 50 }, (_, i) => [`k${i}`, i]),
  );
  assert.throws(() => parseJson(JSON.stringify(obj), many), SafeInputError);
});

test("parseJson drops __proto__/constructor/prototype keys rather than reviving them", () => {
  const parsed = parseJson('{"__proto__":{"polluted":true},"safe":1}', BOUNDS);
  assert.equal(parsed.safe, 1);
  assert.equal(Object.prototype.polluted, undefined); // never leaked onto the real prototype
  assert.equal({}.polluted, undefined);
});

test("parseJson drops a forbidden key at any nesting depth, not just the top level", () => {
  const parsed = parseJson(
    '{"a":{"b":{"__proto__":{"polluted":true},"constructor":{"polluted":true}}}}',
    BOUNDS,
  );
  assert.equal(Object.prototype.polluted, undefined);
  assert.equal({}.polluted, undefined);
  assert.deepEqual(Object.keys(parsed.a.b), []);
});

test("parseJson's error message names the subject via `what`", () => {
  assert.throws(
    () =>
      parseJson("not json", {
        what: "This page's embedded citation data",
        ...BOUNDS,
      }),
    (err) => {
      assert.ok(err instanceof SafeInputError);
      assert.match(err.message, /This page's embedded citation data/);
      return true;
    },
  );
});
