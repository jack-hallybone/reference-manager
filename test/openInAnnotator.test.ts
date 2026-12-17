import { afterEach, describe, expect, it, vi } from "vitest";
import type { FileHandleLike } from "../src/lib/bibcore";
import { annotatorUrl, openInAnnotator } from "../src/lib/openInAnnotator";

const ANNOTATOR = `${location.origin}/pdf-annotator/`;
const file = {} as FileHandleLike;

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("annotatorUrl", () => {
  it("is the annotator beside this app where the apps are deployed side by side", () => {
    expect(
      annotatorUrl("https://jack-hallybone.github.io/reference-manager/"),
    ).toBe("https://jack-hallybone.github.io/pdf-annotator/");
    expect(
      annotatorUrl(
        "https://jack-hallybone.github.io/reference-manager/index.html?x=1",
      ),
    ).toBe("https://jack-hallybone.github.io/pdf-annotator/");
  });

  it("is null for a local preview, which serves this app alone at the root", () => {
    expect(annotatorUrl("http://127.0.0.1:4173/")).toBeNull();
  });
});

describe("openInAnnotator", () => {
  function fakeDeps() {
    const listeners = new Set<(event: MessageEvent) => void>();
    const deps = {
      posted: [] as unknown[],
      opened: [] as string[],
      closed: 0,
      openLink(href: string) {
        deps.opened.push(href);
      },
      channel: () => ({
        addEventListener: (_: string, fn: EventListener) =>
          listeners.add(fn as (event: MessageEvent) => void),
        removeEventListener: (_: string, fn: EventListener) =>
          listeners.delete(fn as (event: MessageEvent) => void),
        postMessage: (message: unknown) => {
          deps.posted.push(message);
        },
        close: () => {
          deps.closed += 1;
        },
      }),
      /** A message from the annotator on the channel. */
      answer(data: unknown) {
        for (const fn of [...listeners]) fn({ data } as MessageEvent);
      },
    };
    return deps;
  }

  it("opens the annotator with an id through a link, answers its requests with the handle, and settles once it has the file", async () => {
    const deps = fakeDeps();
    let settled = false;
    const done = openInAnnotator(file, ANNOTATOR, deps).then(
      () => (settled = true),
    );

    expect(deps.opened).toHaveLength(1);
    const opened = new URL(deps.opened[0]);
    expect(`${opened.origin}${opened.pathname}`).toBe(ANNOTATOR);
    const id = opened.searchParams.get("open");
    expect(id).toBeTruthy();

    deps.answer({ type: "request", id: "someone-else" });
    expect(deps.posted).toEqual([]);
    deps.answer({ type: "request", id });
    deps.answer({ type: "request", id });
    expect(deps.posted).toEqual([
      { type: "handle", id, handle: file },
      { type: "handle", id, handle: file },
    ]);

    deps.answer({ type: "opened", id: "someone-else" });
    await Promise.resolve();
    expect(settled).toBe(false);
    deps.answer({ type: "opened", id });
    await done;
    expect(settled).toBe(true);
    expect(deps.closed).toBe(1);
  });

  it("gives up after a while, and stops answering", async () => {
    vi.useFakeTimers();
    const deps = fakeDeps();
    const done = openInAnnotator(file, ANNOTATOR, deps);
    const failed = expect(done).rejects.toThrow(/didn't open the file/);
    await vi.advanceTimersByTimeAsync(15_000);
    await failed;
    expect(deps.closed).toBe(1);
    const id = new URL(deps.opened[0]).searchParams.get("open");
    deps.answer({ type: "request", id });
    expect(deps.posted).toEqual([]);
  });
});
