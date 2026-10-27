import { beforeAll, describe, expect, it, vi } from "vitest";
import { FsaBibStore } from "../src/lib/bib-core";
import { Library } from "../src/lib/library";
import { MemoryDirectoryHandle, installLocks } from "./fsaMock";

beforeAll(() => installLocks());

const LIBRARY = `@article{doe2020,
  author = {Doe, Jane},
  title = {A study of tests},
  year = {2020},
  doi = {10.1000/held}
}
`;

// As Zotero exports them, plus one entry another tool left broken.
const EXPORT = `@article{held_copy,
	title = {Some other title},
	doi = {10.1000/HELD},
	author = {Someone, A.},
	year = {2019},
}

@article{doe2020,
	title = {A different study},
	author = {Doe, Jane},
	year = {2021},
	file = {Full Text PDF:/home/jack/Zotero/storage/X/doe.pdf:application/pdf},
}

@book{knuth:1984,
	title = {Literate programming},
	author = {Knuth, Donald E.},
	year = {1984},
	creationdate = {2019-03-04T05:06:07},
}

@book{knuth_again,
	title = {Literate Programming},
	author = {Knuth, Donald E.},
	year = {1984},
}

@misc{broken,
	title = {Never closed,

@misc{last, title = {Last one}}
`;

async function makeLibrary(bib = LIBRARY) {
  const dir = new MemoryDirectoryHandle();
  dir.put("library.bib", bib);
  const library = new Library(new FsaBibStore(dir));
  await library.reload();
  return { dir, library };
}

describe("Library.prepareBibImport and confirmBibImport", () => {
  it("checks each entry before anything is written: a duplicate of the library or of an earlier entry, a key taken or unusable, and an entry that can't be read", async () => {
    const { dir, library } = await makeLibrary();
    const rows = await library.prepareBibImport(EXPORT);
    expect(
      rows.map(({ line, citekey, status, renamedTo, reason }) => [
        line,
        citekey,
        status,
        renamedTo,
        reason,
      ]),
    ).toEqual([
      [1, "held_copy", "duplicate", null, "DOI 10.1000/held already present"],
      [8, "doe2020", "new", "doe2020-a", null],
      [15, "knuth:1984", "new", "knuth1984", null],
      [
        22,
        "knuth_again",
        "duplicate",
        null,
        "matching title, author and year already present as knuth1984",
      ],
      [28, "broken", "unreadable", null, "Its braces don't match."],
      [31, "last", "new", null, null],
    ]);
    expect(rows[1].linkedFiles).toBe(true);
    expect(await dir.text("library.bib")).toBe(LIBRARY);
  });

  it("copies the new entries in one write, dated when they were added unless they say, and without the other app's file links", async () => {
    const { dir, library } = await makeLibrary();
    const rows = await library.confirmBibImport(
      await library.prepareBibImport(EXPORT),
    );
    expect(rows.map((row) => row.status)).toEqual([
      "duplicate",
      "added",
      "added",
      "duplicate",
      "unreadable",
      "added",
    ]);
    const text = (await dir.text("library.bib")) ?? "";
    expect(text.startsWith(LIBRARY)).toBe(true);
    expect(text).not.toContain("Zotero");
    expect(text).toContain("creationdate = {2019-03-04T05:06:07}");
    expect(
      text.match(/creationdate = \{\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\}/g),
    ).toHaveLength(3);
    expect(library.getSnapshot().entries.map((entry) => entry.citekey)).toEqual(
      ["doe2020", "doe2020-a", "knuth1984", "last"],
    );
  });

  it("checks each entry again as it copies, so a paper added since the check is skipped, not doubled", async () => {
    const { dir, library } = await makeLibrary();
    const rows = await library.prepareBibImport(EXPORT);
    dir.put(
      "library.bib",
      `${LIBRARY}\n@article{web, title = {A different study}, author = {Doe, Jane}, year = {2021}}\n`,
    );
    const copied = await library.confirmBibImport(rows);
    expect(copied[1]).toMatchObject({
      status: "duplicate",
      reason: "matching title, author and year already present as web",
    });
  });

  it("reads a .bib file as UTF-8, or else as Windows-1252, as older JabRef wrote one", async () => {
    const { library } = await makeLibrary();
    const latin1 = Uint8Array.from(
      "@book{m, title = {Über Müller}, year = {1999}}",
      (c) => c.charCodeAt(0),
    );
    const utf8 = new TextEncoder().encode(
      "@book{n, title = {Über Nöther}, year = {1999}}",
    );
    const [old] = await library.prepareBibImport(new File([latin1], "old.bib"));
    const [current] = await library.prepareBibImport(
      new File([utf8], "new.bib"),
    );
    expect(old.title).toBe("Über Müller");
    expect(current.title).toBe("Über Nöther");
  });

  it("refuses a .bib file larger than library.bib may be before reading any of it", async () => {
    const { library } = await makeLibrary();
    const huge = new File(["@misc{a, title = {A}}"], "huge.bib");
    // 60 MiB on its face, without the test holding that much.
    Object.defineProperty(huge, "size", { value: 60 * 1024 * 1024 });
    const read = vi.spyOn(huge, "arrayBuffer");
    await expect(library.prepareBibImport(huge)).rejects.toThrow(
      "huge.bib is too large to copy in (60 MiB; limit is 50 MiB).",
    );
    expect(read).not.toHaveBeenCalled();
  });
});
