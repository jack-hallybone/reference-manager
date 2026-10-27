import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";

// Lock names are origin-wide and sibling apps share this origin, so this one carries the app's package name.
const WINDOW_LOCK = "reference-manager-window";

// An update downloads in the background and runs from the next reload: a new worker waiting by then takes over, unless another window of this app is still open on the current version.
async function applyWaitingUpdate() {
  // Asked for before anything else and held until this window closes, so another window's check below always finds this one.
  const locked = new Promise<void>((resolve) => {
    void navigator.locks.request(WINDOW_LOCK, { mode: "shared" }, () => {
      resolve();
      return new Promise(() => {});
    });
  });
  // Asked for at once too, not once the lock is granted: a long boot can hold up the grant, and an update that finished downloading meanwhile must wait for the next reload.
  const waiting = (await navigator.serviceWorker.getRegistration())?.waiting;
  const [navigation] = performance.getEntriesByType(
    "navigation",
  ) as PerformanceNavigationTiming[];
  await locked;
  if (
    !waiting ||
    navigation?.type !== "reload" ||
    !navigator.serviceWorker.controller ||
    (await otherWindowOpen(WINDOW_LOCK))
  ) {
    return;
  }
  navigator.serviceWorker.addEventListener(
    "controllerchange",
    () => location.reload(),
    { once: true },
  );
  waiting.postMessage({ type: "SKIP_WAITING" });
}

// This window holds the lock as well, so a second hold is another window's, or for a moment after a reload the page it replaced, which can still be listed after it has gone: a second hold counts only once it has lasted a quarter of a second.
async function otherWindowOpen(
  name: string,
  start = performance.now(),
): Promise<boolean> {
  const holds =
    (await navigator.locks.query()).held?.filter((lock) => lock.name === name)
      .length ?? 0;
  if (holds < 2 || performance.now() - start >= 250) return holds > 1;
  await new Promise((resolve) => setTimeout(resolve, 25));
  return otherWindowOpen(name, start);
}

const container = document.getElementById("root");
if (!container) throw new Error("#root element is missing from index.html");

// frame-ancestors is ignored in a <meta> CSP and GitHub Pages sends no headers, so this is the only place framing can be refused (see index.html's CSP comment).
if (window.top !== window.self) {
  document.body.textContent = "This app will not run inside another page.";
} else {
  createRoot(container).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );

  // vite.config.ts leaves registration to the app (injectRegister: null), so without this the precached shell never installs.
  if ("serviceWorker" in navigator) {
    if ("locks" in navigator) applyWaitingUpdate().catch(() => {});
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("sw.js").catch(() => {});
    });
  }
}
