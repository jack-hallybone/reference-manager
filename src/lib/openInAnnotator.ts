import type { FileHandleLike } from "./bibcore";

// The PDF annotator is deployed beside this app, on the same origin, so a library PDF's own file handle can pass to it, and its Save writes back to the library's file rather than to a downloaded copy.
//
// The handoff contract, which the annotator implements too (keep the two in step; its tests-e2e/library-handoff.spec.ts plays this side):
// - this app listens on BroadcastChannel HANDOFF_CHANNEL, then opens the annotator's address with ?open=<id> (a fresh random id) through a plain link in a new tab, with no opener. Chrome sends such a link into the installed annotator app (its launch_handler reuses an open window), where a window.open with a name stays in a browser tab;
// - the annotator posts { type: "request", id } on the channel, again every second until answered; this app answers each with { type: "handle", id, handle };
// - the annotator takes the first answer and posts { type: "opened", id }. Nothing is stored: the handle only ever crosses the channel.
export const HANDOFF_CHANNEL = "pdf-annotator-handoff";
// Long enough for a first visit to load the annotator over the network.
const ANSWER_TIMEOUT_MS = 15_000;

/** The annotator's address beside this app, or null where a local preview serves this app alone at the root. */
export function annotatorUrl(page: string = location.href): string | null {
  const app = new URL(".", page);
  return app.pathname === "/" ? null : new URL("../pdf-annotator/", app).href;
}

/** What openInAnnotator needs from the browser, apart for tests. */
export interface HandoffDeps {
  openLink(href: string): void;
  channel(): Pick<
    BroadcastChannel,
    "addEventListener" | "removeEventListener" | "postMessage" | "close"
  >;
}

/** Hands `file` to the annotator, in its installed app window where there is one, and settles once the annotator says it has the file. */
export function openInAnnotator(
  file: FileHandleLike,
  url: string,
  deps: HandoffDeps = browserDeps,
): Promise<void> {
  const id = crypto.randomUUID();
  const channel = deps.channel();
  const opened = new Promise<void>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      finish();
      reject(
        new Error(
          "The PDF annotator didn't open the file. If it was already open, reload it so it is up to date, then try again.",
        ),
      );
    }, ANSWER_TIMEOUT_MS);
    function onMessage(event: MessageEvent) {
      const data = event.data as { type?: unknown; id?: unknown } | null;
      if (data?.id !== id) return;
      if (data.type === "request") {
        channel.postMessage({ type: "handle", id, handle: file });
      } else if (data.type === "opened") {
        finish();
        resolve();
      }
    }
    function finish() {
      window.clearTimeout(timer);
      channel.removeEventListener("message", onMessage as EventListener);
      channel.close();
    }
    // Listening before the link opens, so the annotator's first request is never missed.
    channel.addEventListener("message", onMessage as EventListener);
  });
  const target = new URL(url);
  target.searchParams.set("open", id);
  deps.openLink(target.href);
  return opened;
}

const browserDeps: HandoffDeps = {
  openLink(href) {
    // A link, not window.open: a click on one is a navigation Chrome can send into the installed app.
    const link = document.createElement("a");
    link.href = href;
    link.target = "_blank";
    link.rel = "noopener";
    link.click();
  },
  channel: () => new BroadcastChannel(HANDOFF_CHANNEL),
};
