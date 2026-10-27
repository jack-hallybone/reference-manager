import { afterEach, describe, expect, it, vi } from "vitest";
import type { FileHandleLike } from "../src/lib/bib-core";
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
  it("opens the annotator and sends the file once it says it is ready", async () => {
    const target = fakeWindow("about:blank");
    let settled = false;
    const done = openInAnnotator(file, ANNOTATOR).then(() => (settled = true));

    expect(target.location.href).toBe(ANNOTATOR);
    expect(target.postMessage).not.toHaveBeenCalled();
    answer({ type: "pdf-annotator-ready" });
    expect(target.postMessage).toHaveBeenCalledTimes(1);
    const [message, origin] = target.postMessage.mock.calls[0];
    expect(message).toEqual({
      type: "pdf-annotator-open",
      id: expect.any(String),
      handle: file,
    });
    expect(origin).toBe(location.origin);

    // Another file's answer, or one from another origin, isn't this one's.
    answer({ type: "pdf-annotator-opened", id: "another" });
    answer(
      { type: "pdf-annotator-opened", id: message.id },
      "https://elsewhere.example",
    );
    await Promise.resolve();
    expect(settled).toBe(false);

    answer({ type: "pdf-annotator-opened", id: message.id });
    await done;
    answer({ type: "pdf-annotator-ready" });
    expect(target.postMessage).toHaveBeenCalledTimes(1);
  });

  it("sends the file at once to the annotator this app opened before, and brings it forward", async () => {
    const target = fakeWindow(`${ANNOTATOR}?from=before`);
    const done = openInAnnotator(file, ANNOTATOR);

    expect(target.location.href).toBe(`${ANNOTATOR}?from=before`);
    expect(target.focus).toHaveBeenCalled();
    expect(target.postMessage).toHaveBeenCalledTimes(1);
    answer({
      type: "pdf-annotator-opened",
      id: target.postMessage.mock.calls[0][0].id,
    });
    await done;
  });

  it("gives up, saying to close the annotator, when it doesn't answer", async () => {
    vi.useFakeTimers();
    fakeWindow("about:blank");
    const done = openInAnnotator(file, ANNOTATOR);
    vi.advanceTimersByTime(15_000);
    await expect(done).rejects.toThrow(
      "The PDF annotator didn't answer. Close it, then try again.",
    );
  });

  it("says so when the browser blocks the window", async () => {
    vi.spyOn(window, "open").mockReturnValue(null);
    await expect(openInAnnotator(file, ANNOTATOR)).rejects.toThrow(
      "The browser blocked the PDF annotator's window.",
    );
  });
});

function fakeWindow(href: string) {
  const target = {
    location: { href },
    focus: vi.fn(),
    postMessage: vi.fn(),
  };
  vi.spyOn(window, "open").mockReturnValue(target as unknown as Window);
  return target;
}

function answer(data: unknown, origin = location.origin) {
  window.dispatchEvent(new MessageEvent("message", { data, origin }));
}
