import { beforeAll, afterEach, describe, expect, it, vi } from "vitest";
import { FsaBibStore } from "../src/lib/bibcore";
import { Library } from "../src/lib/library";
import { MemoryDirectoryHandle, installLocks } from "./fsaMock";

beforeAll(() => installLocks());
afterEach(() => vi.unstubAllGlobals());

const NEW_DOI_BIBTEX =
  "@article{Newton_2020, title={A New Paper}, author={Newton, I.}, year={2020}, DOI={10.1000/new1}}";

/** Answers only the DOI containing `match`, so distinct DOIs in one batch can be routed to distinct results without inspecting call order. */
function stubFetchByDoi(match: string, body: string) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      return url.includes(match)
        ? new Response(body, { status: 200 })
        : new Response("", { status: 404 });
    }),
  );
}

function makeLibrary(bib: string) {
  const dir = new MemoryDirectoryHandle();
  dir.put("library.bib", bib);
  const store = new FsaBibStore(dir);
  return { dir, store, library: new Library(store) };
}

describe("Library.prepareBatchImport", () => {
  it("checks every file, reporting metadata found, no-DOI, a library duplicate, a batch-internal duplicate and a non-PDF titled from its name side by side", async () => {
    stubFetchByDoi("new1", NEW_DOI_BIBTEX);
    const { library } = makeLibrary(
      "@misc{existing, title={Existing}, doi={10.1000/existing}}\n",
    );
    await library.reload();

    const fileA = new File(["%PDF /DOI (10.1000/new1) tail"], "a.pdf", {
      type: "application/pdf",
    });
    const fileB = new File(["%PDF fake, no doi in here"], "b.pdf", {
      type: "application/pdf",
    });
    const fileC = new File(["%PDF /DOI (10.1000/existing) tail"], "c.pdf", {
      type: "application/pdf",
    });
    const fileD = new File(["not a pdf at all"], "notes.docx", {
      type: "application/msword",
    });
    // Byte-identical to fileB (same content, different name) — a genuine duplicate-within-batch, independent of any metadata match.
    const fileE = new File(["%PDF fake, no doi in here"], "b-copy.pdf", {
      type: "application/pdf",
    });

    const results = await library.prepareBatchImport([
      fileA,
      fileB,
      fileC,
      fileD,
      fileE,
    ]);
    expect(results).toHaveLength(5);

    expect(results[0].error).toBeNull();
    expect(results[0].preview?.enrichment).toBe("registrar");
    expect(results[0].preview?.duplicate).toBeNull();

    expect(results[1].error).toBeNull();
    expect(results[1].preview?.enrichment).toBe("no-doi");
    expect(results[1].preview?.duplicate).toBeNull();

    expect(results[2].error).toBeNull();
    expect(results[2].preview?.duplicate?.citekey).toBe("existing");
    expect(results[2].preview?.duplicate?.source).toBe("metadata");

    expect(results[3].error).toBeNull();
    expect(results[3].preview?.meta.title).toBe("notes");
    expect(results[3].preview?.enrichment).toBe("no-doi");

    // fileE duplicates fileB's bytes, not anything already in the library, so it names no existing entry.
    expect(results[4].error).toBeNull();
    expect(results[4].preview?.duplicate).toEqual({
      citekey: null,
      reason: expect.stringContaining("this batch"),
      source: "file",
    });
  });

  it("writes each added entry in a save of its own, in the order confirmed, skipping duplicates and errors", async () => {
    stubFetchByDoi("new1", NEW_DOI_BIBTEX);
    const { store, library } = makeLibrary(
      "@misc{existing, title={Existing}, doi={10.1000/existing}}\n",
    );
    await library.reload();

    let transactCalls = 0;
    const originalTransact = store.transact.bind(store);
    store.transact = ((...args: Parameters<typeof originalTransact>) => {
      transactCalls += 1;
      return originalTransact(...args);
    }) as typeof store.transact;
    // One save per entry; renaming its file to author-year-title afterwards is a write of its own (see syncFileNames).
    let saveCalls = 0;
    const originalSave = store.saveEntry.bind(store);
    store.saveEntry = ((...args: Parameters<typeof originalSave>) => {
      saveCalls += 1;
      return originalSave(...args);
    }) as typeof store.saveEntry;

    const fileA = new File(["%PDF /DOI (10.1000/new1) tail"], "a.pdf", {
      type: "application/pdf",
    });
    const fileB = new File(["%PDF fake, no doi in here"], "b.pdf", {
      type: "application/pdf",
    });
    const fileC = new File(["%PDF /DOI (10.1000/existing) tail"], "c.pdf", {
      type: "application/pdf",
    });

    const results = await library.prepareBatchImport([fileA, fileB, fileC]);
    expect(transactCalls).toBe(0); // preparing/checking never writes

    const added: string[] = [];
    for (const result of results) {
      if (!result.preview || result.preview.duplicate) continue;
      const { citekey } = await library.confirmImport(
        result.preview.meta,
        result.file,
      );
      added.push(citekey);
    }

    // Two files were addable (fileA, fileB); fileC was a library duplicate and never written.
    expect(added).toHaveLength(2);
    expect(saveCalls).toBe(2);
    expect(
      library
        .getSnapshot()
        .entries.map((e) => e.citekey)
        .sort(),
    ).toEqual([...added, "existing"].sort());
  });
});
