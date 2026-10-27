import type { FileHandleLike } from "./bib-core";

// The PDF annotator is deployed beside this app, on the same origin, so a library PDF's own file handle can pass to it, and its Save writes back to the library's file rather than to a downloaded copy.
const ANNOTATOR_WINDOW = "pdf-annotator";
// Long enough for a first visit to load the annotator over the network.
const ANSWER_TIMEOUT_MS = 15_000;

/** The annotator's address beside this app, or null where a local preview serves this app alone at the root. */
export function annotatorUrl(page: string = location.href): string | null {
  const app = new URL(".", page);
  return app.pathname === "/" ? null : new URL("../pdf-annotator/", app).href;
}

/** Hands `file` to the annotator's window, opening one first unless this app already has one, and settles once the annotator has the file. */
export function openInAnnotator(
  file: FileHandleLike,
  url: string,
): Promise<void> {
  const target = window.open("", ANNOTATOR_WINDOW);
  if (!target) {
    return Promise.reject(
      new Error("The browser blocked the PDF annotator's window."),
    );
  }
  const id = crypto.randomUUID();
  const send = () =>
    target.postMessage(
      { type: "pdf-annotator-open", id, handle: file },
      location.origin,
    );

  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(
      () =>
        settle(
          new Error(
            "The PDF annotator didn't answer. Close it, then try again.",
          ),
        ),
      ANSWER_TIMEOUT_MS,
    );
    function settle(error?: Error) {
      window.clearTimeout(timer);
      window.removeEventListener("message", onMessage);
      if (error) reject(error);
      else resolve();
    }
    function onMessage(event: MessageEvent) {
      if (event.origin !== location.origin) return;
      const data = event.data as { type?: unknown; id?: unknown } | null;
      // The annotator says so once it is listening, so a window still loading gets the file then.
      if (data?.type === "pdf-annotator-ready") send();
      else if (data?.type === "pdf-annotator-opened" && data.id === id)
        settle();
    }
    window.addEventListener("message", onMessage);

    if (showsAnnotator(target, url)) {
      target.focus();
      send();
    } else {
      target.location.href = url;
    }
  });
}

// A fresh window shows about:blank. One this app opened before may still show the annotator, or may have moved to another site, whose address can't be read.
function showsAnnotator(target: Window, url: string): boolean {
  try {
    return target.location.href.startsWith(url);
  } catch {
    return false;
  }
}
