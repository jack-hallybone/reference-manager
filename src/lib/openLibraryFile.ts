import type { FileHandleLike } from "./bib-core";
import { annotatorUrl, openInAnnotator } from "./openInAnnotator";

/**
 * Opens the library file at `path` where it is, never as a copy: import put it in the library once, and Open works on that file. A PDF opens in the PDF annotator beside this app, whose Save writes back to it. A browser can't start the computer's own programs, and a download would be a copy, so any other file, and a PDF where no annotator is beside this app, resolves to a notice giving its path from `folder`, the library folder's name, since a browser never learns where that folder sits on disk.
 */
export async function openLibraryFile(
  file: FileHandleLike,
  path: string,
  folder?: string,
): Promise<string | undefined> {
  const annotator = annotatorUrl();
  if (annotator && (await file.getFile()).type === "application/pdf") {
    await openInAnnotator(file, annotator);
    return undefined;
  }
  const where = folder
    ? `${folder}/${path}`
    : `${path} in your library’s folder`;
  return `This file is at ${where}. A browser can’t open it in its own program.`;
}
