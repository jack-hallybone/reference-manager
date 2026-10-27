// The actions the detail panel and the list's right-click menu both offer on selected references, each written once with its own messages, so the two can't come to behave differently. Each reports its outcome through `onMessage` and never throws.

import type { MessageTone } from "../components/MessageList";
import { CITATION_STYLES, type CitationStyleId } from "./citationStyles";
import { entriesAsBibtex, type ReferenceEntry } from "./entry";
import { describeError } from "./errors";
import type { Library } from "./library";
import { pickLocalFile } from "./pickLocalFile";

type Notify = (text: string, tone: MessageTone) => void;

/** "@key" for one reference, "3 references" for several: how every message about them names them. */
export function referencesLabel(entries: readonly ReferenceEntry[]): string {
  return entries.length === 1
    ? `@${entries[0].citekey}`
    : `${entries.length} references`;
}

/** As library.bib has them, or in `style`: rich text, so a paste into Word keeps its italics, beside plain text for anywhere else. */
export async function copyReferences(
  entries: readonly ReferenceEntry[],
  style: CitationStyleId | null,
  onMessage: Notify,
): Promise<void> {
  try {
    const bibtex = entriesAsBibtex(entries);
    if (style === null) {
      await navigator.clipboard.writeText(bibtex);
    } else {
      // Loaded here, not at startup: the citation engine outweighs the rest of the app.
      const { formatReferences } = await import("./citationFormat");
      const { html, text } = await formatReferences(bibtex, style);
      await navigator.clipboard.write([
        new ClipboardItem({
          "text/html": new Blob([html], { type: "text/html" }),
          "text/plain": new Blob([text], { type: "text/plain" }),
        }),
      ]);
    }
    const label =
      CITATION_STYLES.find((s) => s.id === style)?.label ?? "BibTeX";
    onMessage(`Copied ${referencesLabel(entries)} as ${label}.`, "success");
  } catch (error) {
    onMessage(`Could not copy: ${describeError(error)}`, "danger");
  }
}

/** A download: nothing is rendered on this origin, and nothing in the library's folder can be overwritten. */
export function exportReferences(entries: readonly ReferenceEntry[]): void {
  const url = URL.createObjectURL(
    new Blob([entriesAsBibtex(entries)], { type: "application/x-bibtex" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download =
    entries.length === 1 ? `${entries[0].citekey}.bib` : "references.bib";
  link.click();
  URL.revokeObjectURL(url);
}

/** Asks for a file of any type and attaches it to `citekey` (see Library.attachFile); `onSaving` brackets the write only, since a picker can be left open indefinitely. */
export async function pickAndAttachFile(
  library: Library,
  citekey: string,
  onMessage: Notify,
  onSaving?: (saving: boolean) => void,
): Promise<void> {
  const file = await pickLocalFile();
  if (!file) return;
  onSaving?.(true);
  try {
    await library.attachFile(citekey, file);
    onMessage(`Attached ${file.name}.`, "success");
  } catch (error) {
    onMessage(`Could not attach file: ${describeError(error)}`, "danger");
  } finally {
    onSaving?.(false);
  }
}

/** Rewrites the entry's bibliographic fields from its own DOI (see Library.refreshFromDoi). */
export async function refreshReferenceFromDoi(
  library: Library,
  citekey: string,
  onMessage: Notify,
): Promise<void> {
  try {
    const changed = await library.refreshFromDoi(citekey);
    onMessage(
      changed.length
        ? `Refreshed ${changed.length} field(s) from the DOI.`
        : "Already up to date.",
      "success",
    );
  } catch (error) {
    onMessage(`Could not refresh from DOI: ${describeError(error)}`, "danger");
  }
}

/** Deletes `entries` in one write (see Library.removeAll), with the files they link when `deleteFiles`; resolves whether they are gone, so the caller can let go of them. */
export async function deleteReferences(
  library: Library,
  entries: readonly ReferenceEntry[],
  deleteFiles: boolean,
  onMessage: Notify,
): Promise<boolean> {
  try {
    const { fileWarning } = await library.removeAll(
      entries.map((e) => e.citekey),
      deleteFiles,
    );
    // The warning already says the entries were removed.
    if (fileWarning) onMessage(fileWarning, "warning");
    else onMessage(`Deleted ${referencesLabel(entries)}.`, "success");
    return true;
  } catch (error) {
    onMessage(`Could not delete: ${describeError(error)}`, "danger");
    return false;
  }
}
