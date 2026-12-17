import type { FileHandleLike } from "./bibcore";
import { annotatorUrl, openInAnnotator } from "./openInAnnotator";

/**
 * Opens the library file at `path` where it is, never as a copy: import put it in the library once, and Open works on that file. A PDF opens in the PDF annotator beside this app, whose Save writes back to it; where there is no annotator beside this app (run on its own, as `docker compose up preview` does), it opens for reading in the browser's own PDF viewer, in a new tab. A browser can't start the computer's own programs, and a download would be a copy, so any other file resolves to a notice giving its path from `folder`, the library folder's name, since a browser never learns where that folder sits on disk.
 */
export async function openLibraryFile(
  file: FileHandleLike,
  path: string,
  folder?: string,
  openTab: (url: string) => boolean = openInTab,
): Promise<string | undefined> {
  const contents = await file.getFile();
  if (contents.type === "application/pdf") {
    const annotator = annotatorUrl();
    if (annotator) {
      await openInAnnotator(file, annotator);
      return undefined;
    }
    const url = URL.createObjectURL(contents);
    // Long enough for the tab to load it; the tab keeps what it has read.
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    if (openTab(url)) return undefined;
    URL.revokeObjectURL(url);
  }
  const where = folder
    ? `${folder}/${path}`
    : `${path} in your library’s folder`;
  return `This file is at ${where}. A browser can’t open it in its own program.`;
}

/** A new tab at `url`; false when the browser blocked it. */
function openInTab(url: string): boolean {
  return window.open(url, "_blank") !== null;
}
