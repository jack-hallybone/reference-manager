import { beforeAll, afterEach, describe, expect, it, vi } from "vitest";
import { FsaBibStore } from "../src/lib/bib-core";
import { Library } from "../src/lib/library";
import { MemoryDirectoryHandle, installLocks } from "./fsaMock";

beforeAll(() => installLocks());
afterEach(() => vi.unstubAllGlobals());

const LIBRARY = `@article{einstein1905,
  author = {Einstein, Albert},
  title = {Old title},
  year = {1905},
  doi = {10.1002/andp.19053221004},
  keywords = {mine/tag},
  note = {my private note},
  creationdate = {2020-01-01T00:00:00}
}
`;

const REGISTRAR_BIBTEX =
  '@article{Einstein_1905, title={Zur Elektrodynamik bewegter K{\\"o}rper}, ' +
  "author={Einstein, A.}, journal={Annalen der Physik}, volume={322}, year={1905}, " +
  "DOI={10.1002/andp.19053221004}}";

function makeLibrary(bib = LIBRARY) {
  const dir = new MemoryDirectoryHandle();
  dir.put("library.bib", bib);
  return new Library(new FsaBibStore(dir));
}

function stubFetch(body: string | null, status = 200) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      body == null
        ? new Response("", { status: 404 })
        : new Response(body, { status }),
    ),
  );
}

describe("Library.refreshFromDoi", () => {
  it("overwrites bibliographic fields but never identity, tags, notes or dates", async () => {
    stubFetch(REGISTRAR_BIBTEX);
    const library = makeLibrary();
    await library.reload();

    const changed = await library.refreshFromDoi("einstein1905");
    expect(changed).toContain("title");
    expect(changed).toContain("journal");
    expect(changed).not.toContain("keywords");
    expect(changed).not.toContain("note");
    expect(changed).not.toContain("creationdate");
    expect(changed).not.toContain("doi");

    const entry = library.getSnapshot().entries[0];
    expect(entry.title).toBe("Zur Elektrodynamik bewegter Körper");
    expect(entry.tags).toEqual(["mine/tag"]);
    expect(entry.citekey).toBe("einstein1905");
  });

  it("refuses an entry with no DOI, and a registrar record for a different DOI", async () => {
    const noDoi = makeLibrary("@misc{k, title={T}}");
    await noDoi.reload();
    await expect(noDoi.refreshFromDoi("k")).rejects.toThrow(/no DOI/);

    stubFetch(
      REGISTRAR_BIBTEX.replace("10.1002/andp.19053221004", "10.9999/other"),
    );
    const library = makeLibrary();
    await library.reload();
    await expect(library.refreshFromDoi("einstein1905")).rejects.toThrow(
      /different DOI/,
    );
  });

  it("refuses when the entry's DOI changed on disk since it was loaded, rather than write another paper's metadata", async () => {
    stubFetch(REGISTRAR_BIBTEX);
    const dir = new MemoryDirectoryHandle();
    dir.put("library.bib", LIBRARY);
    const library = new Library(new FsaBibStore(dir));
    await library.reload();
    const corrected = LIBRARY.replace("andp.19053221004", "andp.19053221005");
    dir.put("library.bib", corrected);

    await expect(library.refreshFromDoi("einstein1905")).rejects.toThrow(
      /DOI has changed/,
    );
    expect(await dir.text("library.bib")).toBe(corrected);
  });

  it("writes a registrar's '3 &amp; 4' issue TeX-escaped, and leaves the entry's own ISBN alone when the registrar's would be refused", async () => {
    stubFetch(
      REGISTRAR_BIBTEX.replace(
        "volume={322}",
        "volume={322}, number={3 &amp; 4}, isbn={978-0 & 1}",
      ),
    );
    const dir = new MemoryDirectoryHandle();
    dir.put(
      "library.bib",
      LIBRARY.replace(
        "year = {1905},",
        "year = {1905},\n  isbn = {978-3-16-148410-0},",
      ),
    );
    const library = new Library(new FsaBibStore(dir));
    await library.reload();

    const changed = await library.refreshFromDoi("einstein1905");
    expect(changed).toContain("number");
    expect(changed).not.toContain("isbn");
    const text = await dir.text("library.bib");
    expect(text).toContain(String.raw`number = {3 \& 4}`);
    expect(text).toContain("isbn = {978-3-16-148410-0}");
  });

  it("keeps a url the entry already has, such as a web page's own, and adds the registrar's only where there is none", async () => {
    const registrarUrl =
      "https://onlinelibrary.wiley.com/doi/10.1002/andp.19053221004";
    stubFetch(
      REGISTRAR_BIBTEX.replace(
        "year={1905}",
        `year={1905}, url={${registrarUrl}}`,
      ),
    );
    const page = "https://example.org/blog/relativity";
    const clipped = makeLibrary(
      LIBRARY.replace("@article", "@online").replace(
        "year = {1905},",
        `year = {1905},\n  url = {${page}},`,
      ),
    );
    await clipped.reload();
    expect(await clipped.refreshFromDoi("einstein1905")).not.toContain("url");
    expect(clipped.getSnapshot().entries[0].url).toBe(page);

    const bare = makeLibrary();
    await bare.reload();
    expect(await bare.refreshFromDoi("einstein1905")).toContain("url");
    expect(bare.getSnapshot().entries[0].url).toBe(registrarUrl);
  });

  it("reports a fetch failure rather than silently doing nothing", async () => {
    stubFetch(null);
    const library = makeLibrary();
    await library.reload();
    await expect(library.refreshFromDoi("einstein1905")).rejects.toThrow(
      /Could not fetch/,
    );
  });
});

describe("Library import previews", () => {
  it("prepareDoiImport rejects an unusable DOI before touching the network", async () => {
    const library = makeLibrary("");
    await library.reload();
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    await expect(library.prepareDoiImport("not a doi")).rejects.toThrow(
      /doesn't look like a DOI/,
    );
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("prepareFileImport takes any file: only a PDF is read for a DOI, and a recording is typed as one", async () => {
    const library = makeLibrary();
    await library.reload();
    const sniff = vi.fn(async () => null);
    const video = await library.prepareFileImport(
      new File(["x"], "field_recording-01.mp4", { type: "video/mp4" }),
      sniff,
    );
    expect(video.meta).toMatchObject({
      type: "video",
      title: "field recording 01",
      doi: null,
    });
    expect(video.enrichment).toBe("no-doi");
    const code = await library.prepareFileImport(
      new File(["print(1)"], "analysis.py"),
      sniff,
    );
    expect(code.meta.type).toBe("misc");
    expect(sniff).not.toHaveBeenCalled();

    const preview = await library.prepareFileImport(
      new File(["%PDF"], "Paper.PDF"),
      sniff,
    );
    expect(sniff).toHaveBeenCalledTimes(1);
    expect(preview.enrichment).toBe("no-doi");
  });

  it("prepareDoiImport flags a paper already in the library", async () => {
    stubFetch(REGISTRAR_BIBTEX);
    const library = makeLibrary();
    await library.reload();
    const preview = await library.prepareDoiImport("10.1002/andp.19053221004");
    expect(preview.duplicate?.reason).toMatch(/DOI/);
  });

  it("prepareManualImport derives a citekey and flags a title/author/year duplicate", () => {
    const library = makeLibrary();
    const preview = library.prepareManualImport({
      citekey: "",
      type: "article",
      title: "Old title",
      author: "Einstein, Albert",
      year: "1905",
    });
    expect(preview.meta.citekey).toBe("einstein1905old"); // makeCitekey takes only the first significant title word
    // Reload never ran, so there are no rawEntries yet: a caller must reload() before a preview's duplicate check means anything.
    expect(preview.duplicate).toBeNull();
  });
});

describe("Library duplicate resolution (which existing entry, not just that one exists)", () => {
  it("a DOI duplicate names the existing entry's own citekey, not the candidate's not-yet-saved one", async () => {
    stubFetch(REGISTRAR_BIBTEX);
    const library = makeLibrary();
    await library.reload();
    const preview = await library.prepareDoiImport("10.1002/andp.19053221004");
    expect(preview.duplicate).toEqual({
      citekey: "einstein1905",
      reason: expect.stringMatching(/DOI/),
      source: "metadata",
    });
  });

  it("a title/author/year duplicate also names the existing entry, parsed from bib-core's own reason text", async () => {
    const library = makeLibrary();
    await library.reload(); // populates rawEntries, unlike the no-reload case above
    const preview = library.prepareManualImport({
      citekey: "",
      type: "article",
      title: "Old title",
      author: "Einstein, Albert",
      year: "1905",
      // No DOI: a DOI-bearing candidate can only match a DOI-less existing entry (see bib-parse.mjs's isDuplicate), and einstein1905 has one.
    });
    expect(preview.duplicate).toEqual({
      citekey: "einstein1905",
      reason: expect.stringContaining("einstein1905"),
      source: "metadata",
    });
  });

  it("stays live as the form's fields change: correcting a mis-detected DOI clears it, matching a different entry's DOI re-flags it under the new one", async () => {
    const library = makeLibrary(
      LIBRARY + "\n@misc{other, title={Other}, doi={10.9999/other}}\n",
    );
    await library.reload();
    expect(
      library.duplicateOf({ citekey: "x", doi: "10.1002/andp.19053221004" }),
    ).toEqual({
      citekey: "einstein1905",
      reason: expect.any(String),
      source: "metadata",
    });
    expect(
      library.duplicateOf({ citekey: "x", doi: "10.5555/not-held" }),
    ).toBeNull();
    expect(library.duplicateOf({ citekey: "x", doi: "10.9999/other" })).toEqual(
      { citekey: "other", reason: expect.any(String), source: "metadata" },
    );
  });
});

describe("Library file-identical duplicate check (prepareFileImport)", () => {
  const PDF_A = "PDF-BYTES-AAAAAAAAAA";
  const PDF_B = "PDF-BYTES-BBBBBBBBBB"; // same length as PDF_A, different content

  function makeLibraryWithFile(fileName: string, bytes: string) {
    const dir = new MemoryDirectoryHandle();
    dir.put(
      "library.bib",
      `@misc{holder, title={Holder}, file={files/${fileName}}}\n`,
    );
    const filesDir = dir.dirs.get("files") ?? new MemoryDirectoryHandle();
    filesDir.put(fileName, bytes);
    dir.dirs.set("files", filesDir);
    return new Library(new FsaBibStore(dir));
  }

  it("flags a PDF whose bytes exactly match one already in files/, naming the entry that links it", async () => {
    const library = makeLibraryWithFile("holder.pdf", PDF_A);
    await library.reload();
    const incoming = new File([PDF_A], "downloaded-again.pdf", {
      type: "application/pdf",
    });
    const preview = await library.prepareFileImport(incoming, async () => null);
    expect(preview.duplicate).toEqual({
      citekey: "holder",
      reason: expect.stringContaining("holder.pdf"),
      source: "file",
    });
  });

  it("a same-size file with different bytes is not flagged — size alone is never enough", async () => {
    const library = makeLibraryWithFile("holder.pdf", PDF_A);
    await library.reload();
    const incoming = new File([PDF_B], "unrelated.pdf", {
      type: "application/pdf",
    });
    const preview = await library.prepareFileImport(incoming, async () => null);
    expect(preview.duplicate).toBeNull();
  });

  it("skips a file in files/ under a name the store won't open, rather than failing every import", async () => {
    const dir = new MemoryDirectoryHandle();
    dir.put("library.bib", "");
    const files = new MemoryDirectoryHandle();
    files.put("My Scan.pdf", PDF_B); // put there by hand, outside the app
    dir.dirs.set("files", files);
    const library = new Library(new FsaBibStore(dir));
    await library.reload();
    const incoming = new File([PDF_A], "new.pdf", { type: "application/pdf" });
    const preview = await library.prepareFileImport(incoming, async () => null);
    expect(preview.duplicate).toBeNull();
  });
});

describe("Library.confirmImport", () => {
  it("returns what the save could not do: the PDF it left out, the backup it could not remove", async () => {
    const dir = new MemoryDirectoryHandle();
    dir.put("library.bib", "");
    const files = new MemoryDirectoryHandle();
    files.fullDisk = true;
    dir.dirs.set("files", files);
    const removeEntry = dir.removeEntry.bind(dir);
    dir.removeEntry = async (name) => {
      if (name !== "library.bib.before-save") return removeEntry(name);
      throw Object.assign(new Error("in use by another program"), {
        name: "NoModificationAllowedError",
      });
    };
    const library = new Library(new FsaBibStore(dir));
    await library.reload();

    const result = await library.confirmImport(
      { citekey: "doe2024", type: "article", title: "Paper", year: "2024" },
      new File(["%PDF-1.7 bytes"], "paper.pdf", { type: "application/pdf" }),
    );
    expect(result.filename).toBeNull();
    expect(result.warning).toMatch(/PDF write failed, entry saved without it/);
    expect(result.warning).toMatch(/before-save could not be removed/);
    expect(library.getSnapshot().entries.map((e) => e.citekey)).toEqual([
      "doe2024",
    ]);
  });

  it("saves any other file under its own extension, and a PDF as .pdf whatever its name says", async () => {
    const library = makeLibrary("");
    await library.reload();
    const video = await library.confirmImport(
      { citekey: "clip2024", type: "video", title: "Clip", year: "2024" },
      new File(["frames"], "Clip.MP4", { type: "video/mp4" }),
    );
    expect(video.filename).toBe("files/clip2024.mp4");
    const scan = await library.confirmImport(
      { citekey: "scan2024", type: "misc", title: "Scan", year: "2024" },
      new File(["%PDF-1.7 bytes"], "scan", { type: "application/pdf" }),
    );
    expect(scan.filename).toBe("files/scan2024.pdf");
  });

  it("returns no warning when the entry and its PDF were both saved", async () => {
    const library = makeLibrary("");
    await library.reload();
    const result = await library.confirmImport(
      { citekey: "doe2024", type: "article", title: "Paper", year: "2024" },
      new File(["%PDF-1.7 bytes"], "paper.pdf", { type: "application/pdf" }),
    );
    expect(result).toEqual({
      citekey: "doe2024",
      filename: "files/doe2024.pdf",
      warning: null,
    });
  });
});

describe("Library.rename and applyEditedFields", () => {
  it("renames an entry and keeps everything else about it", async () => {
    const library = makeLibrary();
    await library.reload();
    const newKey = await library.rename("einstein1905", "einstein1905v2");
    expect(newKey).toBe("einstein1905v2");
    const entry = library.getSnapshot().entries[0];
    expect(entry.citekey).toBe("einstein1905v2");
    expect(entry.title).toBe("Old title");
  });

  it("applyEditedFields writes a type change and a field change in one go", async () => {
    const library = makeLibrary();
    await library.reload();
    await library.applyEditedFields(
      "einstein1905",
      { citekey: "einstein1905", type: "misc", title: "New title" },
      ["type", "title"],
    );
    const entry = library.getSnapshot().entries[0];
    expect(entry.type).toBe("misc");
    expect(entry.title).toBe("New title");
  });

  it("does nothing when nothing was actually edited", async () => {
    const library = makeLibrary();
    await library.reload();
    const before = library.getSnapshot().entries[0].updated;
    await library.applyEditedFields(
      "einstein1905",
      { citekey: "einstein1905" },
      [],
    );
    expect(library.getSnapshot().entries[0].updated).toBe(before);
  });
});
