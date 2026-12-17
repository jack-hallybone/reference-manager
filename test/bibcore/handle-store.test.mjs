import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHandleStore, verifyPermission } from "../../src/bibcore/handle-store.mjs";

describe("createHandleStore", () => {
  it("throws synchronously when dbName is missing, before ever touching storage", () => {
    assert.throws(() => createHandleStore({}), { message: /dbName/ });
  });
});

describe("verifyPermission", () => {
  function handleWith(query, request) {
    let requested = false;
    return {
      queryPermission: async () => query,
      requestPermission: async () => {
        requested = true;
        return request;
      },
      wasRequested: () => requested,
    };
  }

  it("never prompts: granted returns true outright, and a mere prompt state without interactive refuses", async () => {
    const granted = handleWith("granted", "denied");
    assert.equal(await verifyPermission(granted, false), true);
    assert.equal(granted.wasRequested(), false);

    const notYetGranted = handleWith("prompt", "granted");
    assert.equal(await verifyPermission(notYetGranted, false), false);
    assert.equal(notYetGranted.wasRequested(), false);
  });

  it("prompts only when interactive, and reports the person's answer", async () => {
    assert.equal(
      await verifyPermission(handleWith("prompt", "granted"), true),
      true,
    );
    assert.equal(
      await verifyPermission(handleWith("prompt", "denied"), true),
      false,
    );
  });
});
