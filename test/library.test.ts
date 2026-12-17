import { beforeAll, describe, expect, it, vi } from "vitest";
import { FsaBibStore } from "../src/lib/bibcore";
import { Library } from "../src/lib/library";
import { MemoryDirectoryHandle, installLocks } from "./fsaMock";

beforeAll(() => installLocks());

const LIBRARY = `@article{einstein1905,
  author = {Einstein, Albert},
  title = {Zur Elektrodynamik bewegter K{\\"o}rper},
  year = {1905},
  doi = {10.1002/andp.19053221004},
  file = {files/einstein1905.pdf},
  keywords = {physics/relativity, classics},
  creationdate = {2020-01-01T00:00:00}
}

@misc{notag, title = {Something}, year = {2021}}
`;

function makeLibrary() {
  const dir = new MemoryDirectoryHandle();
  dir.put("library.bib", LIBRARY);
  const store = new FsaBibStore(dir);
  return { dir, store, library: new Library(store) };
}

describe("Library.reload", () => {
  it("parses entries, excludes commented ones, and derives tags", async () => {
    const { library } = makeLibrary();
    await library.reload();
    const snapshot = library.getSnapshot();
    expect(snapshot.status).toBe("ready");
    expect(snapshot.entries.map((e) => e.citekey).sort()).toEqual([
      "einstein1905",
      "notag",
    ]);
    const einstein = snapshot.entries.find(
      (e) => e.citekey === "einstein1905",
    )!;
    expect(einstein.tags).toEqual(["physics/relativity", "classics"]);
    expect(einstein.added).toBe("2020-01-01T00:00:00");
  });

  it("reports a missing file and an unlinked file, source of truth is the .bib", async () => {
    const { dir, library } = makeLibrary();
    // einstein1905's file is missing; a stray file in files/ has no entry.
    const files = (await dir.getDirectoryHandle("files", {
      create: true,
    })) as MemoryDirectoryHandle;
    files.put("orphan.pdf", "%PDF fake");

    await library.reload();
    const issues = library.getSnapshot().issues;
    expect(issues).toContainEqual({
      kind: "missing-file",
      citekey: "einstein1905",
      file: "einstein1905.pdf",
    });
    expect(issues).toContainEqual({
      kind: "unlinked-file",
      file: "orphan.pdf",
    });
  });

  it("reads a classic-Mac (CR-only) library.bib, where JabRef's '% Encoding' header comments out only itself", async () => {
    // Read as one line, every entry sat behind that header: none showed or could be edited, and each PDF was offered for deletion.
    const dir = new MemoryDirectoryHandle();
    dir.put(
      "library.bib",
      "% Encoding: UTF-8\r\r@article{smith2020,\r  title = {Paper},\r  file = {files/smith2020.pdf}\r}\r",
    );
    const files = (await dir.getDirectoryHandle("files", {
      create: true,
    })) as MemoryDirectoryHandle;
    files.put("smith2020.pdf", "%PDF fake");
    const library = new Library(new FsaBibStore(dir));
    await library.reload();
    expect(library.getSnapshot().entries.map((e) => e.citekey)).toEqual([
      "smith2020",
    ]);
    expect(library.getSnapshot().issues).toEqual([]);

    await library.addTag("smith2020", "x");
    expect(library.getSnapshot().entries[0].tags).toEqual(["x"]);
  });

  it("surfaces a structurally broken library as a status, not a throw", async () => {
    const dir = new MemoryDirectoryHandle();
    dir.put("library.bib", "@article{missing-close, title={oops}");
    const library = new Library(new FsaBibStore(dir));
    await library.reload();
    const snapshot = library.getSnapshot();
    expect(snapshot.status).toBe("error");
    expect(snapshot.error).toMatch(/Unbalanced braces/);
  });

  it("surfaces a library with far too many entries as a status, not a throw or a hang", async () => {
    // A library.bib produced elsewhere with one entry over bibcore's MAX_BIB_ENTRIES (20,000), every entry individually well-formed.
    const many = Array.from(
      { length: 20_001 },
      (_, i) => `@misc{k${i},title={T}}`,
    ).join("\n");
    const dir = new MemoryDirectoryHandle();
    dir.put("library.bib", many);
    const library = new Library(new FsaBibStore(dir));
    await library.reload();
    const snapshot = library.getSnapshot();
    expect(snapshot.status).toBe("error");
    expect(snapshot.error).toMatch(/more than 20000 entries/);
  });

  it("a folder deleted out from under an already-picked handle is 'missing', not 'error'", async () => {
    // Unlike a broken library.bib, no retry against this same handle can ever succeed, so the caller must offer a fresh pick instead of Retry.
    const { dir, library } = makeLibrary();
    await library.reload();
    expect(library.getSnapshot().status).toBe("ready");

    dir.markDeleted();
    await library.reload();
    const snapshot = library.getSnapshot();
    expect(snapshot.status).toBe("missing");
    expect(snapshot.error).toMatch(/could not be found/i);
  });

  it("surfaces an interrupted save as a blocking issue", async () => {
    const dir = new MemoryDirectoryHandle();
    dir.put("library.bib.before-save", LIBRARY); // library.bib itself absent
    const library = new Library(new FsaBibStore(dir));
    await library.reload();
    expect(library.getSnapshot().blocking).toContainEqual({
      kind: "interrupted-save",
      detail: "library.bib.before-save is beside library.bib",
    });
  });
});

describe("Library.reloadIfChanged", () => {
  const CLIPPED = `${LIBRARY}\n@misc{clipped, title = {Clipped}}\n`;

  it("re-reads library.bib only once another tool has changed it", async () => {
    const { dir, store, library } = makeLibrary();
    await library.reload();
    const before = library.getSnapshot();
    const reads = vi.spyOn(store, "readLibrary");

    await library.reloadIfChanged();
    expect(reads).not.toHaveBeenCalled();
    expect(library.getSnapshot()).toBe(before);

    dir.put("library.bib", CLIPPED);
    await library.reloadIfChanged();
    expect(reads).toHaveBeenCalledTimes(1);
    expect(library.getSnapshot().entries.map((e) => e.citekey)).toContain(
      "clipped",
    );
  });

  it("this app's own save doesn't count as a change", async () => {
    const { store, library } = makeLibrary();
    await library.reload();
    await library.addTag("notag", "x");
    const reads = vi.spyOn(store, "readLibrary");
    await library.reloadIfChanged();
    expect(reads).not.toHaveBeenCalled();
  });

  it("a broken library loads once it's fixed, and isn't re-read before", async () => {
    const dir = new MemoryDirectoryHandle();
    dir.put("library.bib", "@article{missing-close, title={oops}");
    const store = new FsaBibStore(dir);
    const library = new Library(store);
    await library.reload();
    expect(library.getSnapshot().status).toBe("error");
    const reads = vi.spyOn(store, "readLibrary");
    await library.reloadIfChanged();
    expect(reads).not.toHaveBeenCalled();

    dir.put("library.bib", LIBRARY);
    await library.reloadIfChanged();
    expect(library.getSnapshot().status).toBe("ready");
  });

  it("reloads finish in the order they started, so a slow read can't put back what a newer one replaced", async () => {
    const { dir, store, library } = makeLibrary();
    const read = store.readLibrary.bind(store);
    let readOld!: () => void;
    const oldRead = new Promise<void>((resolve) => (readOld = resolve));
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    vi.spyOn(store, "readLibrary").mockImplementationOnce(async () => {
      const text = await read();
      readOld();
      await held;
      return text;
    });

    const first = library.reload();
    await oldRead;
    dir.put("library.bib", CLIPPED);
    const second = library.reload();
    // Long enough for the second to finish, were it not waiting for the first.
    await Promise.race([second, new Promise((r) => setTimeout(r, 100))]);
    release();
    await Promise.all([first, second]);
    expect(library.getSnapshot().entries.map((e) => e.citekey)).toContain(
      "clipped",
    );
  });
});

describe("Library tag mutations", () => {
  it("adds and removes a tag", async () => {
    const { library } = makeLibrary();
    await library.reload();

    await library.addTag("notag", "phd/ch1");
    expect(
      library.getSnapshot().entries.find((e) => e.citekey === "notag")!.tags,
    ).toEqual(["phd/ch1"]);

    await library.removeTag("notag", "phd/ch1");
    expect(
      library.getSnapshot().entries.find((e) => e.citekey === "notag")!.tags,
    ).toEqual([]);
  });

  it("leaves a library.bib.bak it didn't write untouched", async () => {
    const { dir, library } = makeLibrary();
    dir.put("library.bib.bak", "kept by hand");
    await library.reload();
    await library.addTag("notag", "phd/ch1");
    expect(await dir.text("library.bib.bak")).toBe("kept by hand");
    expect(dir.files.has("library.bib.before-save")).toBe(false);
  });

  it("addTagToAll/removeTagFromAll apply to several entries in ONE transaction, skipping an entry that already matches", async () => {
    const { store, library } = makeLibrary();
    await library.reload();

    let transactCalls = 0;
    const originalTransact = store.transact.bind(store);
    store.transact = ((...args: Parameters<typeof originalTransact>) => {
      transactCalls += 1;
      return originalTransact(...args);
    }) as typeof store.transact;

    await library.addTagToAll(["einstein1905", "notag"], "shared");
    expect(transactCalls).toBe(1);
    const byKey = (k: string) =>
      library.getSnapshot().entries.find((e) => e.citekey === k)!;
    expect(byKey("einstein1905").tags).toContain("shared");
    expect(byKey("notag").tags).toEqual(["shared"]);

    // einstein1905 already carries "shared" from the call above: adding it again to both must still be one transaction, and must leave einstein1905's tags untouched (no-op for it).
    await library.addTagToAll(["einstein1905", "notag"], "second");
    expect(transactCalls).toBe(2);

    await library.removeTagFromAll(["einstein1905", "notag"], "shared");
    expect(transactCalls).toBe(3);
    expect(byKey("einstein1905").tags).not.toContain("shared");
    expect(byKey("notag").tags).not.toContain("shared");
  });

  it("addTagToAll reads each entry's CURRENT tags from the text, not the snapshot — another tool's edit since reload() survives", async () => {
    const { dir, library } = makeLibrary();
    await library.reload();
    dir.put(
      "library.bib",
      (await dir.text("library.bib"))!.replace(
        "classics}",
        "classics, fromjabref}",
      ),
    );

    await library.addTagToAll(["einstein1905", "notag"], "mine");

    const entry = library
      .getSnapshot()
      .entries.find((e) => e.citekey === "einstein1905")!;
    expect(entry.tags).toEqual([
      "physics/relativity",
      "classics",
      "fromjabref",
      "mine",
    ]);
  });

  it("builds on the file as it is now, so another tool's edit since reload() survives", async () => {
    const { dir, library } = makeLibrary();
    await library.reload();
    const editOnDisk = async (from: string, to: string) =>
      dir.put(
        "library.bib",
        (await dir.text("library.bib"))!.replace(from, to),
      );

    await editOnDisk("classics}", "classics, fromjabref}");
    await library.addTag("einstein1905", "mine");
    await editOnDisk(
      "{files/einstein1905.pdf}",
      "{:files/einstein1905.pdf:PDF;:files/fromjabref.csv:CSV}",
    );
    await library.removeEntryFile("einstein1905", "files/einstein1905.pdf");

    const entry = library
      .getSnapshot()
      .entries.find((e) => e.citekey === "einstein1905")!;
    expect(entry.tags).toEqual([
      "physics/relativity",
      "classics",
      "fromjabref",
      "mine",
    ]);
    expect(entry.files.map((f) => f.path)).toEqual(["files/fromjabref.csv"]);
  });
});

describe("Library file attachments", () => {
  // einstein1905 carries author, year and title, so attachFile names its second file "ShortAuthor-Year-Title" (see suggestedFileBaseName).
  const CSV_PATH =
    "files/Einstein-1905-Zur-Elektrodynamik-bewegter-Korper-2.csv";

  it("attachFile appends rather than replacing an entry's existing file", async () => {
    const { library } = makeLibrary();
    await library.reload();

    const csv = new File(["a,b"], "data.csv", { type: "text/csv" });
    await library.attachFile("einstein1905", csv);

    const entry = library
      .getSnapshot()
      .entries.find((e) => e.citekey === "einstein1905")!;
    expect(entry.files.map((f) => f.path)).toEqual([
      "files/einstein1905.pdf",
      CSV_PATH,
    ]);
    expect(entry.file).toBe("files/einstein1905.pdf"); // primary is unchanged
  });

  it("removeEntryFile drops one file, keeping the rest and their order", async () => {
    const { library } = makeLibrary();
    await library.reload();
    await library.attachFile("einstein1905", new File(["a,b"], "data.csv"));

    await library.removeEntryFile("einstein1905", "files/einstein1905.pdf");
    const entry = library
      .getSnapshot()
      .entries.find((e) => e.citekey === "einstein1905")!;
    expect(entry.files.map((f) => f.path)).toEqual([CSV_PATH]);
    expect(entry.file).toBe(CSV_PATH); // the remaining file is now primary
  });

  it("reorderFiles changes which file is primary", async () => {
    const { library } = makeLibrary();
    await library.reload();
    await library.attachFile("einstein1905", new File(["a,b"], "data.csv"));

    await library.reorderFiles("einstein1905", [
      CSV_PATH,
      "files/einstein1905.pdf",
    ]);
    const entry = library
      .getSnapshot()
      .entries.find((e) => e.citekey === "einstein1905")!;
    expect(entry.file).toBe(CSV_PATH);
    expect(entry.files.map((f) => f.path)).toEqual([
      CSV_PATH,
      "files/einstein1905.pdf",
    ]);
  });

  it("refuses to rewrite a file field that also links a path it can't read, and imports nothing", async () => {
    const bib =
      "@misc{z, title={Z}, file={:files/z.pdf:PDF;Supp:/home/me/Zotero/s.pdf:PDF}}\n";
    const dir = new MemoryDirectoryHandle();
    dir.put("library.bib", bib);
    const library = new Library(new FsaBibStore(dir));
    await library.reload();

    await expect(
      library.attachFile("z", new File(["a,b"], "data.csv")),
    ).rejects.toThrow("/home/me/Zotero/s.pdf");
    await expect(library.removeEntryFile("z", "files/z.pdf")).rejects.toThrow(
      /erase that link/,
    );
    expect(await dir.text("library.bib")).toBe(bib);
    expect(dir.dirs.get("files")?.files.size ?? 0).toBe(0);
  });

  it("rewrites a JabRef list's escaped backslashes as JabRef wrote them, neither doubled nor misread", async () => {
    const dir = new MemoryDirectoryHandle();
    dir.put(
      "library.bib",
      String.raw`@misc{z, title={Z}, file={Scan C\\D:files/z.pdf:PDF;Draft\\:files/z2.pdf:PDF}}` +
        "\n",
    );
    const library = new Library(new FsaBibStore(dir));
    await library.reload();

    await library.reorderFiles("z", ["files/z2.pdf", "files/z.pdf"]);
    expect(await dir.text("library.bib")).toContain(
      String.raw`file = {Draft\\:files/z2.pdf:PDF;Scan C\\D:files/z.pdf:PDF}`,
    );
  });

  it("keeps a JabRef file's source address, its fourth column, through a reorder and a removal", async () => {
    const source = String.raw`https\://arxiv.org/pdf/2101.00001`;
    const dir = new MemoryDirectoryHandle();
    dir.put(
      "library.bib",
      `@misc{z, title={Z}, file={:files/z.pdf:PDF:${source};:files/z2.pdf:PDF}}\n`,
    );
    const library = new Library(new FsaBibStore(dir));
    await library.reload();

    await library.reorderFiles("z", ["files/z2.pdf", "files/z.pdf"]);
    expect(await dir.text("library.bib")).toContain(
      `file = {:files/z2.pdf:PDF;:files/z.pdf:PDF:${source}}`,
    );
    await library.removeEntryFile("z", "files/z2.pdf");
    expect(await dir.text("library.bib")).toContain(
      `file = {:files/z.pdf:PDF:${source}}`,
    );
  });

  it("refuses to rewrite a field linking an unescaped Windows drive path, which it once read as a link to files/c", async () => {
    const bib =
      String.raw`@misc{s, title={P}, file={:c:\papers\smith2020.pdf:PDF}}` +
      "\n";
    const dir = new MemoryDirectoryHandle();
    dir.put("library.bib", bib);
    const library = new Library(new FsaBibStore(dir));
    await library.reload();

    await expect(
      library.attachFile("s", new File(["%PDF"], "supplement.pdf")),
    ).rejects.toThrow(String.raw`c:\papers\smith2020.pdf`);
    expect(await dir.text("library.bib")).toBe(bib);
  });

  it("refuses a file-list rewrite that wouldn't read back as written, leaving library.bib as it was", async () => {
    // Braces balanced across the list but not within each description: reordered, the "}" came first and closed the field, and the entry read as having no files.
    const bib =
      "@misc{z, title={Z}, file={a{:files/a.pdf:PDF;}b:files/b.pdf:PDF}}\n";
    const dir = new MemoryDirectoryHandle();
    dir.put("library.bib", bib);
    const library = new Library(new FsaBibStore(dir));
    await library.reload();

    await expect(
      library.reorderFiles("z", ["files/b.pdf", "files/a.pdf"]),
    ).rejects.toThrow(/would not read back as written/);
    expect(await dir.text("library.bib")).toBe(bib);
  });

  it("falls back to the citekey when there isn't enough metadata for a readable name", async () => {
    const { library } = makeLibrary();
    await library.reload();

    // "notag" has no author, so suggestedFileBaseName must fall back to the citekey.
    await library.attachFile("notag", new File(["%PDF"], "paper.pdf"));
    const entry = library
      .getSnapshot()
      .entries.find((e) => e.citekey === "notag")!;
    expect(entry.file).toBe("files/notag.pdf");
  });

  it("locateMissingFile replaces a named file on disk without touching any entry's field", async () => {
    const { dir, library } = makeLibrary();
    await library.reload();
    const before = library
      .getSnapshot()
      .entries.find((e) => e.citekey === "einstein1905")!.file;

    await library.locateMissingFile(
      "einstein1905.pdf",
      new File(["%PDF"], "einstein1905.pdf"),
    );
    const files = (await dir.getDirectoryHandle(
      "files",
    )) as MemoryDirectoryHandle;
    expect(await files.text("einstein1905.pdf")).toBe("%PDF");
    expect(
      library.getSnapshot().entries.find((e) => e.citekey === "einstein1905")!
        .file,
    ).toBe(before);
  });
});

describe("Library.deleteUnlinkedFile", () => {
  it("deletes an unlinked file, but not one another tool has linked since the list was built", async () => {
    const { dir, library } = makeLibrary();
    const files = (await dir.getDirectoryHandle("files", {
      create: true,
    })) as MemoryDirectoryHandle;
    files.put("orphan.pdf", "%PDF fake");
    files.put("stray.pdf", "%PDF stray");
    await library.reload();
    dir.put(
      "library.bib",
      (await dir.text("library.bib"))!.replace(
        "{files/einstein1905.pdf}",
        "{:files/einstein1905.pdf:PDF;:files/orphan.pdf:PDF}",
      ),
    );

    await expect(library.deleteUnlinkedFile("orphan.pdf")).rejects.toThrow(
      /links orphan\.pdf/,
    );
    expect(await files.text("orphan.pdf")).toBe("%PDF fake");
    await library.deleteUnlinkedFile("stray.pdf");
    expect(await files.text("stray.pdf")).toBeNull();
  });

  it("neither lists nor deletes a file library.bib still names in a form no entry's link parses", async () => {
    // Each still points some tool (or the person, once uncommented) at kept.pdf, though parseFileList reads none of them.
    const forms = [
      String.raw`@misc{s, title={S}, file={:files\\kept.pdf:PDF}}`, // JabRef 4.0 and older, on Windows
      "@misc{s, title={S}, file={./files/kept.pdf}}",
      "@misc{s, title={S}, file={:/Users/me/refs/files/kept.pdf:PDF}}",
      "% @misc{s, title={S}, file={files/kept.pdf}}",
      "% @misc{s,\n%   file = {files/kept.pdf}\n% }",
      "@misc{s, title={S}, pdf={files/kept.pdf}}",
      "@misc{s, title={S}, file={files/Kept.pdf}}", // the same file, on a case-insensitive disk
    ];
    for (const bib of forms) {
      const dir = new MemoryDirectoryHandle();
      dir.put("library.bib", `${bib}\n`);
      const files = (await dir.getDirectoryHandle("files", {
        create: true,
      })) as MemoryDirectoryHandle;
      files.put("kept.pdf", "%PDF kept");
      const library = new Library(new FsaBibStore(dir));
      await library.reload();

      expect(library.getSnapshot().issues, bib).not.toContainEqual({
        kind: "unlinked-file",
        file: "kept.pdf",
      });
      await expect(library.deleteUnlinkedFile("kept.pdf"), bib).rejects.toThrow(
        /links kept\.pdf/,
      );
      expect(await files.text("kept.pdf"), bib).toBe("%PDF kept");
    }
  });

  it("still lists and deletes a true orphan beside links it can't read, and beside a name that merely contains its own", async () => {
    const dir = new MemoryDirectoryHandle();
    dir.put(
      "library.bib",
      "@misc{a, title={A}, file={/Users/me/Zotero/storage/X/a.pdf}}\n@misc{b, title={B}, file={files/bali2020.pdf}}\n",
    );
    const files = (await dir.getDirectoryHandle("files", {
      create: true,
    })) as MemoryDirectoryHandle;
    files.put("bali2020.pdf", "%PDF linked");
    files.put("li2020.pdf", "%PDF orphan");
    const library = new Library(new FsaBibStore(dir));
    await library.reload();

    expect(library.getSnapshot().issues).toEqual([
      { kind: "unlinked-file", file: "li2020.pdf" },
    ]);
    await library.deleteUnlinkedFile("li2020.pdf");
    expect(await files.text("li2020.pdf")).toBeNull();
  });
});

describe("Library.remove", () => {
  it("removes the entry, and optionally its file, but never a file the entry didn't own", async () => {
    const { dir, library } = makeLibrary();
    const files = (await dir.getDirectoryHandle("files", {
      create: true,
    })) as MemoryDirectoryHandle;
    files.put("einstein1905.pdf", "%PDF fake");
    await library.reload();

    await library.remove("einstein1905", true);
    const snapshot = library.getSnapshot();
    expect(snapshot.entries.map((e) => e.citekey)).toEqual(["notag"]);
    expect(await files.text("einstein1905.pdf")).toBeNull();
  });

  it("leaves the file alone when not asked to delete it", async () => {
    const { dir, library } = makeLibrary();
    const files = (await dir.getDirectoryHandle("files", {
      create: true,
    })) as MemoryDirectoryHandle;
    files.put("einstein1905.pdf", "%PDF fake");
    await library.reload();

    await library.remove("einstein1905", false);
    expect(await files.text("einstein1905.pdf")).toBe("%PDF fake");
  });

  it("keeps a file another entry still links, and says so", async () => {
    const dir = new MemoryDirectoryHandle();
    dir.put(
      "library.bib",
      "@misc{a, title={A}, file={files/shared.pdf}}\n@misc{b, title={B}, file={files/shared.pdf}}\n",
    );
    const files = (await dir.getDirectoryHandle("files", {
      create: true,
    })) as MemoryDirectoryHandle;
    files.put("shared.pdf", "%PDF fake");
    const library = new Library(new FsaBibStore(dir));
    await library.reload();

    const result = await library.remove("a", true);
    expect(await files.text("shared.pdf")).toBe("%PDF fake");
    expect(result.fileWarning).toMatch(/still linked by @b/);
  });

  it("keeps a file another entry links in a form no link parses, and says so", async () => {
    const dir = new MemoryDirectoryHandle();
    dir.put(
      "library.bib",
      "@misc{draft, title={D}, file={files/paper.pdf}}\n@misc{final, title={F}, file={./files/paper.pdf}}\n",
    );
    const files = (await dir.getDirectoryHandle("files", {
      create: true,
    })) as MemoryDirectoryHandle;
    files.put("paper.pdf", "%PDF fake");
    const library = new Library(new FsaBibStore(dir));
    await library.reload();

    const result = await library.remove("draft", true);
    expect(await files.text("paper.pdf")).toBe("%PDF fake");
    expect(result.fileWarning).toMatch(/still named in library\.bib/);
  });

  it("deletes the file the entry links when it's removed, not the one it linked when loaded", async () => {
    const { dir, library } = makeLibrary();
    const files = (await dir.getDirectoryHandle("files", {
      create: true,
    })) as MemoryDirectoryHandle;
    files.put("einstein1905.pdf", "%PDF first scan");
    files.put("einstein1905-v2.pdf", "%PDF second scan");
    await library.reload();
    // Another tool relinks the entry to a better scan since the list was loaded.
    dir.put(
      "library.bib",
      (await dir.text("library.bib"))!.replace(
        "files/einstein1905.pdf",
        "files/einstein1905-v2.pdf",
      ),
    );

    await library.remove("einstein1905", true);
    expect(await files.text("einstein1905-v2.pdf")).toBeNull();
    expect(await files.text("einstein1905.pdf")).toBe("%PDF first scan");
  });

  it("reports a failed file deletion as a warning rather than losing the entry removal", async () => {
    const { library } = makeLibrary();
    await library.reload();
    // The entry removal is already committed by this point; only the secondary file-delete step should be able to fail.
    library.store.removeFile = async () => {
      throw new Error("disk error");
    };
    const result = await library.remove("einstein1905", true);
    expect(result.fileWarning).toMatch(/could not all be deleted/);
    expect(library.getSnapshot().entries.map((e) => e.citekey)).toEqual([
      "notag",
    ]);
  });
});

describe("Library.removeAll", () => {
  /** Four entries, two sharing one file, with every linked file in files/; counts the library.bib writes, the transactions that changed it. */
  async function makeShared() {
    const dir = new MemoryDirectoryHandle();
    dir.put(
      "library.bib",
      "@misc{a, title={A}, file={files/a.pdf}}\n@misc{b, title={B}, file={files/shared.pdf}}\n@misc{c, title={C}, file={files/shared.pdf}}\n@misc{d, title={D}}\n",
    );
    const files = (await dir.getDirectoryHandle("files", {
      create: true,
    })) as MemoryDirectoryHandle;
    files.put("a.pdf", "%PDF a");
    files.put("shared.pdf", "%PDF shared");
    const store = new FsaBibStore(dir);
    const writes = { count: 0 };
    const transact = store.transact.bind(store);
    store.transact = (async (...args: Parameters<typeof transact>) => {
      const out = await transact(...args);
      if (out.changed) writes.count += 1;
      return out;
    }) as typeof store.transact;
    const library = new Library(store);
    await library.reload();
    const keys = () => library.getSnapshot().entries.map((e) => e.citekey);
    return { dir, files, library, writes, keys };
  }

  it("removes several entries in ONE write, leaving their files alone unless asked", async () => {
    const { files, library, writes, keys } = await makeShared();
    const result = await library.removeAll(["a", "d"], false);
    expect(writes.count).toBe(1);
    expect(keys()).toEqual(["b", "c"]);
    expect(result.fileWarning).toBeNull();
    expect(await files.text("a.pdf")).toBe("%PDF a");
  });

  it("deletes the files asked for, but keeps one an entry left in the library still links, and says so", async () => {
    const { files, library, writes, keys } = await makeShared();
    const result = await library.removeAll(["a", "b"], true);
    expect(writes.count).toBe(1);
    expect(keys()).toEqual(["c", "d"]);
    expect(await files.text("a.pdf")).toBeNull();
    expect(await files.text("shared.pdf")).toBe("%PDF shared");
    expect(result.fileWarning).toBe(
      "The entries were removed, but their files could not all be deleted: files/shared.pdf (still linked by @c)",
    );
  });

  it("deletes a file two removed entries shared, with nothing to report", async () => {
    const { files, library, keys } = await makeShared();
    const result = await library.removeAll(["b", "c"], true);
    expect(keys()).toEqual(["a", "d"]);
    expect(await files.text("shared.pdf")).toBeNull();
    expect(result.fileWarning).toBeNull();
  });

  it("changes nothing when one of the entries is no longer there", async () => {
    const { dir, library, writes } = await makeShared();
    const before = await dir.text("library.bib");
    await expect(library.removeAll(["a", "gone"], true)).rejects.toThrow(
      /gone/,
    );
    expect(writes.count).toBe(0);
    expect(await dir.text("library.bib")).toBe(before);
  });
});

describe("Library.syncFileNames", () => {
  const NAMED = "Einstein-1905-Zur-Elektrodynamik-bewegter-Korper.pdf";

  function withPdf() {
    const made = makeLibrary();
    const files = new MemoryDirectoryHandle("files");
    files.put("einstein1905.pdf", "%PDF one");
    made.dir.dirs.set("files", files);
    return { ...made, files };
  }

  it("renames an entry's file to author-year-title, linking the copy before the old file goes", async () => {
    const { dir, library, files } = withPdf();
    await library.reload();

    const result = await library.syncFileNames("einstein1905");

    expect(result).toEqual({
      renamed: [{ from: "einstein1905.pdf", to: NAMED }],
      warning: null,
    });
    expect(await files.text(NAMED)).toBe("%PDF one");
    expect(files.files.has("einstein1905.pdf")).toBe(false);
    expect(await dir.text("library.bib")).toContain(`file = {files/${NAMED}}`);
    // Already named: nothing more to do.
    expect(await library.syncFileNames("einstein1905")).toEqual({
      renamed: [],
      warning: null,
    });
  });

  it("follows an edit to the title, and leaves the file alone for an edit to anything else", async () => {
    const { library, files } = withPdf();
    await library.reload();
    const entry = () =>
      library.getSnapshot().entries.find((e) => e.citekey === "einstein1905")!;

    await library.applyEditedFields(
      "einstein1905",
      { citekey: "einstein1905", journal: "Annalen der Physik" },
      ["journal"],
    );
    expect(entry().file).toBe("files/einstein1905.pdf");

    const result = await library.applyEditedFields(
      "einstein1905",
      { citekey: "einstein1905", title: "On the Electrodynamics" },
      ["title"],
    );
    expect(result?.renamed[0].to).toBe(
      "Einstein-1905-On-the-Electrodynamics.pdf",
    );
    expect(entry().file).toBe("files/Einstein-1905-On-the-Electrodynamics.pdf");
    expect([...files.files.keys()]).toEqual([
      "Einstein-1905-On-the-Electrodynamics.pdf",
    ]);
  });

  it("numbers a name another entry's file already has, and doesn't rename it back and forth", async () => {
    const { library, files } = withPdf();
    files.put(NAMED, "%PDF someone else's");
    await library.reload();

    const first = await library.syncFileNames("einstein1905");
    const numbered = NAMED.replace(".pdf", "-1.pdf");
    expect(first.renamed).toEqual([{ from: "einstein1905.pdf", to: numbered }]);
    expect(await files.text(NAMED)).toBe("%PDF someone else's");
    expect((await library.syncFileNames("einstein1905")).renamed).toEqual([]);
  });

  it("keeps the old name, and removes its copy, when library.bib can't be pointed at the new one", async () => {
    const { dir, library, files } = withPdf();
    await library.reload();
    const transact = library.store.transact.bind(library.store);
    let calls = 0;
    library.store.transact = ((...args: Parameters<typeof transact>) => {
      calls += 1;
      if (calls === 1) return Promise.reject(new Error("disk full"));
      return transact(...args);
    }) as typeof transact;

    const result = await library.syncFileNames("einstein1905");

    expect(result.renamed).toEqual([]);
    expect(result.warning).toMatch(/disk full/);
    expect([...files.files.keys()]).toEqual(["einstein1905.pdf"]);
    expect(await dir.text("library.bib")).toContain(
      "file = {files/einstein1905.pdf}",
    );
  });
});

describe("the Word sources file", () => {
  it("is written beside library.bib when the library loads, and again after each change", async () => {
    const { dir, library } = makeLibrary();
    await library.reload();
    expect(await dir.text("Sources.xml")).toContain(
      "<b:Tag>einstein1905</b:Tag>",
    );

    await library.addTag("notag", "new");
    await library.applyEditedFields(
      "notag",
      { citekey: "notag", title: "Renamed" },
      ["title"],
    );
    expect(await dir.text("Sources.xml")).toContain(
      "<b:Title>Renamed</b:Title>",
    );
    expect(library.getSnapshot().wordSourcesError ?? null).toBeNull();
  });
});

describe("sync conflict copies", () => {
  it("recognises each sync client's copy of library.bib, and nothing else", async () => {
    const dir = new MemoryDirectoryHandle();
    const copies = [
      "library (Jack's conflicted copy 2026-12-09).bib",
      "library-UNI-LT12345.bib",
      "library-DESKTOP-4F2K9.bib",
      "library (1).bib",
      "library.sync-conflict-20261209-101500-ABCDEFG.bib",
      "library (conflict 2026-12-09).bib",
    ];
    for (const name of [
      "library.bib",
      "library.bib.before-save",
      "references.bib",
      "Sources.xml",
      ...copies,
    ])
      dir.put(name, "");
    const found = await new FsaBibStore(dir).conflictCopies();
    expect([...found].sort()).toEqual([...copies].sort());
  });
});
