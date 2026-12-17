import { useCallback, useEffect, useState } from "react";
import { CLIP_HASH, readClipMessage, type ReceivedClip } from "./clip";

// How long a window opened by the bookmarklet keeps asking for its clip: long enough for a large PDF to download first.
const WAIT_MS = 120_000;
const ASK_EVERY_MS = 500;
const CLOSE_AFTER_MS = 1_500;

/** In a window the bookmarklet opened (at CLIP_HASH, with the page as its opener): asks the page for its clip, takes the first valid answer from that page alone, then cuts the link back to it. Elsewhere, does nothing. */
export function useClipReceiver() {
  const [clip, setClip] = useState<ReceivedClip | null>(null);
  // Read once, at start-up: the effect below may run twice (React's development checks).
  const [opener] = useState(() =>
    location.hash === CLIP_HASH ? (window.opener as Window | null) : null,
  );

  useEffect(() => {
    if (!opener) return;
    let done = false;
    async function onMessage(event: MessageEvent) {
      // Only the page that opened this window, whatever its origin: that is the page the person clicked the bookmarklet on. Its origin, as the browser reports it, must match the address the clip claims (see readClipMessage).
      if (done || event.source !== opener) return;
      const received = await readClipMessage(event.data, event.origin);
      if (!received || done) return;
      stop();
      // No way back to the page from here on: it can't navigate this window, and this window can't reach it. And off the address, so a reload doesn't wait for a clip again.
      window.opener = null;
      history.replaceState(null, "", location.pathname + location.search);
      setClip(received);
    }
    // The ready signal carries nothing, so any origin may hear it: the page's origin isn't known ahead.
    const ask = () => opener.postMessage({ type: "rm-clip-ready" }, "*");
    window.addEventListener("message", onMessage);
    ask();
    const asking = window.setInterval(ask, ASK_EVERY_MS);
    const giveUp = window.setTimeout(stop, WAIT_MS);
    function stop() {
      done = true;
      window.clearInterval(asking);
      window.clearTimeout(giveUp);
      window.removeEventListener("message", onMessage);
    }
    return stop;
  }, [opener]);

  const takeClip = useCallback(() => setClip(null), []);
  /** The clip was added: this tab was only for that, so it closes after a moment to read the confirmation, back to the page it came from. A window the browser won't let close stays as it is. */
  const clipAdded = useCallback(() => {
    if (!opener) return;
    window.setTimeout(() => window.close(), CLOSE_AFTER_MS);
  }, [opener]);
  /** This tab was opened by the bookmarklet, so it is only for the clip. */
  const isClipTab = opener !== null;
  return { clip, takeClip, clipAdded, isClipTab };
}
