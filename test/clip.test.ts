import { beforeAll, afterEach, describe, expect, it, vi } from "vitest";
import { FsaBibStore } from "../src/lib/bibcore";
import { Library } from "../src/lib/library";
import {
  MAX_CLIP_PDF_BYTES,
  bookmarkletHref,
  doiFromUrl,
  readClipMessage,
  type PageClip,
} from "../src/lib/clip";
import { MemoryDirectoryHandle, installLocks } from "./fsaMock";

beforeAll(() => installLocks());
afterEach(() => vi.unstubAllGlobals());

const PDF = new Blob(["%PDF-1.4\n%fake\n"], { type: "application/pdf" });

const ORIGIN = "https://journal.example";

const page = (over: Partial<PageClip> = {}): PageClip => ({
  url: "https://journal.example/articles/42",
  title: "Deep learning for bridges",
  doi: null,
  authors: ["Smith, John", "Jane Doe"],
  date: "2021-03-04",
  journal: "Journal of Tests",
  isPdf: false,
  pdfNote: null,
  ...over,
});

describe("readClipMessage", () => {
  it("accepts a clip and its PDF", async () => {
    const received = await readClipMessage(
      {
        type: "rm-clip",
        clip: { ...page(), url: "https://site.example/papers/paper.pdf" },
        pdf: PDF,
      },
      "https://site.example",
    );
    expect(received?.clip.title).toBe("Deep learning for bridges");
    expect(received?.pdf?.name).toBe("paper.pdf");
    expect(received?.pdf?.type).toBe("application/pdf");
  });

  it("ignores other messages and non-web addresses", async () => {
    expect(
      await readClipMessage({ type: "other", clip: page() }, ORIGIN),
    ).toBeNull();
    expect(await readClipMessage("rm-clip", ORIGIN)).toBeNull();
    for (const url of ["javascript:alert(1)", "file:///etc/passwd", "data:,x"])
      expect(
        await readClipMessage({ type: "rm-clip", clip: page({ url }) }, "null"),
      ).toBeNull();
  });

  it("refuses a clip whose address isn't on the sending page's origin", async () => {
    const message = { type: "rm-clip", clip: page(), pdf: PDF };
    for (const origin of [
      "https://evil.example",
      "http://journal.example",
      "https://journal.example:8443",
      "null",
    ])
      expect(await readClipMessage(message, origin)).toBeNull();
    expect(await readClipMessage(message, ORIGIN)).not.toBeNull();
  });

  it("names the PDF article.pdf when its address has a malformed escape", async () => {
    const received = await readClipMessage(
      {
        type: "rm-clip",
        clip: page({ url: "https://journal.example/files/%E0%A4%A.pdf" }),
        pdf: PDF,
      },
      ORIGIN,
    );
    expect(received?.pdf?.name).toBe("article.pdf");
  });

  it("refuses a download that isn't a PDF, and says why", async () => {
    const received = await readClipMessage(
      {
        type: "rm-clip",
        clip: page(),
        pdf: new Blob(["<html>Sign in</html>"]),
      },
      ORIGIN,
    );
    expect(received?.pdf).toBeNull();
    expect(received?.clip.pdfNote).toMatch(/web page instead/);
  });

  it("refuses a PDF that is too large", async () => {
    const big = { size: MAX_CLIP_PDF_BYTES + 1 } as Blob;
    Object.setPrototypeOf(big, Blob.prototype);
    const received = await readClipMessage(
      {
        type: "rm-clip",
        clip: page(),
        pdf: big,
      },
      ORIGIN,
    );
    expect(received?.pdf).toBeNull();
    expect(received?.clip.pdfNote).toMatch(/too large/);
  });

  it("caps and tidies text, and drops values that aren't text", async () => {
    const received = await readClipMessage(
      {
        type: "rm-clip",
        clip: {
          ...page(),
          title: "  A\n\n title  " + "x".repeat(5000),
          authors: ["Smith, John", 7, "", null],
          journal: { evil: true },
        },
      },
      ORIGIN,
    );
    expect(received?.clip.title?.startsWith("A title")).toBe(true);
    expect(received?.clip.title?.length).toBe(2000);
    expect(received?.clip.authors).toEqual(["Smith, John"]);
    expect(received?.clip.journal).toBeNull();
  });
});

describe("bookmarkletHref", () => {
  it("is a javascript: link whose code parses", () => {
    const href = bookmarkletHref("https://rm.example/app/");
    expect(href.startsWith("javascript:")).toBe(true);
    const code = decodeURIComponent(href.slice("javascript:".length));
    expect(code).toContain('"https://rm.example/app/","https://rm.example"');
    expect(() => new Function(code)).not.toThrow();
  });
});

describe("Library.prepareClipImport", () => {
  function makeLibrary() {
    const dir = new MemoryDirectoryHandle();
    dir.put("library.bib", "");
    return new Library(new FsaBibStore(dir));
  }

  it("uses the page's own details when it has no DOI", async () => {
    const library = makeLibrary();
    await library.reload();
    const sniff = vi.fn(async () => null);
    const preview = await library.prepareClipImport(page(), null, sniff);
    expect(preview.enrichment).toBe("page");
    expect(preview.meta.type).toBe("article");
    expect(preview.meta.title).toBe("Deep learning for bridges");
    expect(preview.meta.year).toBe("2021");
    expect(preview.meta.url).toBe("https://journal.example/articles/42");
    expect(preview.meta.citekey).toMatch(/^smith2021/i);
  });

  it("prefers the registrar's record when the page has a DOI", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            "@article{x, title={Registrar title}, author={Smith, John}, " +
              "journal={Real Journal}, year={2020}, DOI={10.1234/abc}}",
          ),
      ),
    );
    const library = makeLibrary();
    await library.reload();
    const preview = await library.prepareClipImport(
      page({ doi: "https://doi.org/10.1234/abc" }),
      null,
    );
    expect(preview.enrichment).toBe("registrar");
    expect(preview.meta.title).toBe("Registrar title");
    expect(preview.meta.doi).toBe("10.1234/abc");
    expect(preview.meta.url).toBe("https://journal.example/articles/42");
  });

  it("doesn't link to the PDF when the registrar has the reference", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            "@article{x, title={T}, year={2020}, DOI={10.1234/abc}}",
          ),
      ),
    );
    const library = makeLibrary();
    await library.reload();
    const file = new File([PDF], "paper.pdf", { type: "application/pdf" });
    const preview = await library.prepareClipImport(
      page({ isPdf: true, doi: "10.1234/abc", url: "https://x.example/p.pdf" }),
      file,
    );
    expect(preview.enrichment).toBe("registrar");
    expect(preview.meta.url ?? null).toBeNull();
  });
});

describe("doiFromUrl", () => {
  it.each([
    [
      "https://www.tandfonline.com/doi/pdf/10.3109/14992027.2013.776181",
      "10.3109/14992027.2013.776181",
    ],
    [
      "https://www.tandfonline.com/doi/full/10.3109/14992027.2013.776181?scroll=top",
      "10.3109/14992027.2013.776181",
    ],
    [
      "https://onlinelibrary.wiley.com/doi/epdf/10.1002/andp.19053221004",
      "10.1002/andp.19053221004",
    ],
    [
      "https://link.springer.com/content/pdf/10.1007/s00114-005-0010-1.pdf",
      "10.1007/s00114-005-0010-1",
    ],
    [
      "https://link.springer.com/article/10.1007/s00114-005-0010-1",
      "10.1007/s00114-005-0010-1",
    ],
    ["https://doi.org/10.1038/nphys1170", "10.1038/nphys1170"],
  ])("reads %s", (url, doi) => {
    expect(doiFromUrl(url)).toBe(doi);
  });

  it.each([
    "https://example.org/papers/paper.pdf",
    "https://example.org/search?q=10.1234/abc",
    "not a url",
  ])("finds none in %s", (url) => {
    expect(doiFromUrl(url)).toBeNull();
  });
});
