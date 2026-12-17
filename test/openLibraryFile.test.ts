import { afterEach, describe, expect, it, vi } from "vitest";
import type { FileHandleLike } from "../src/lib/bibcore";
import { openLibraryFile } from "../src/lib/openLibraryFile";

const ANNOTATOR = "https://jack-hallybone.github.io/pdf-annotator/";
const annotator = vi.hoisted(() => ({
  url: null as string | null,
  open: vi.fn(async () => {}),
}));
vi.mock("../src/lib/openInAnnotator", () => ({
  annotatorUrl: () => annotator.url,
  openInAnnotator: annotator.open,
}));

function handle(name: string, type: string): FileHandleLike {
  return {
    getFile: async () => new File(["x"], name, { type }),
  } as unknown as FileHandleLike;
}

afterEach(() => {
  annotator.url = null;
  annotator.open.mockClear();
  vi.restoreAllMocks();
});

describe("openLibraryFile", () => {
  it("hands a PDF to the annotator beside this app, whose Save writes back to it", async () => {
    annotator.url = ANNOTATOR;
    const pdf = handle("einstein1905.pdf", "application/pdf");
    await expect(
      openLibraryFile(pdf, "files/einstein1905.pdf", "Papers"),
    ).resolves.toBeUndefined();
    expect(annotator.open).toHaveBeenCalledWith(pdf, ANNOTATOR);
  });

  it.each([
    ["data.csv", "text/csv"],
    ["photo.png", "image/png"],
    ["page.html", "text/html"],
    ["talk.mp4", "video/mp4"],
    [
      "notes.docx",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ],
  ])(
    "makes no copy of %s, no download and no tab, and gives its path",
    async (name, type) => {
      annotator.url = ANNOTATOR;
      const open = vi.spyOn(window, "open");
      const click = vi.spyOn(HTMLAnchorElement.prototype, "click");
      await expect(
        openLibraryFile(handle(name, type), `files/${name}`, "Papers"),
      ).resolves.toBe(
        `This file is at Papers/files/${name}. A browser can’t open it in its own program.`,
      );
      expect(annotator.open).not.toHaveBeenCalled();
      expect(open).not.toHaveBeenCalled();
      expect(click).not.toHaveBeenCalled();
    },
  );

  it("opens a PDF in the browser's own viewer where no annotator is beside this app, as in a local preview", async () => {
    const openTab = vi.fn(() => true);
    await expect(
      openLibraryFile(
        handle("a.pdf", "application/pdf"),
        "files/a.pdf",
        "Papers",
        openTab,
      ),
    ).resolves.toBeUndefined();
    expect(openTab).toHaveBeenCalledWith(expect.stringMatching(/^blob:/));
    expect(annotator.open).not.toHaveBeenCalled();
  });

  it("gives the PDF's path when the browser blocks the tab", async () => {
    await expect(
      openLibraryFile(
        handle("a.pdf", "application/pdf"),
        "files/a.pdf",
        undefined,
        () => false,
      ),
    ).resolves.toBe(
      "This file is at files/a.pdf in your library’s folder. A browser can’t open it in its own program.",
    );
  });
});
