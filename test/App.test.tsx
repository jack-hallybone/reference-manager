import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "../src/App";
import type { SavedLibraries } from "../src/lib/directoryAccess";
import { MemoryDirectoryHandle, installLocks } from "./fsaMock";

// jsdom has no IndexedDB, so the handle store keeps its values in this map instead; everything above it, the saved list included, is the app's own code.
const stored = vi.hoisted(() => new Map<string, unknown>());
vi.mock("../src/lib/bib-core", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/bib-core")>()),
  createHandleStore: ({
    dbName,
    key = "libraryDir",
  }: {
    dbName: string;
    key?: string;
  }) => {
    const address = `${dbName}/${key}`;
    return {
      load: async () => stored.get(address) ?? null,
      update: async (transform: (current: unknown) => unknown) => {
        const next = transform(stored.get(address) ?? null);
        stored.set(address, next);
        return next;
      },
    };
  },
}));

installLocks();

// Stands in for the OS folder picker: each test queues the folder a person would choose.
const picker = vi.fn<() => Promise<MemoryDirectoryHandle>>();
Object.defineProperty(globalThis, "showDirectoryPicker", {
  value: picker,
  configurable: true,
});

// jsdom has no matchMedia, which App asks whether it runs installed: here it runs in a browser tab unless a test says otherwise.
let runsInstalled = false;
Object.defineProperty(window, "matchMedia", {
  configurable: true,
  value: (query: string) => ({
    media: query,
    matches: runsInstalled && query === "(display-mode: standalone)",
    addEventListener: () => {},
    removeEventListener: () => {},
  }),
});

const BEFORE_LIBRARIES = "reference-manager/libraryDir";
const LIBRARIES = "reference-manager/libraries";

function folder(name: string, title: string): MemoryDirectoryHandle {
  const dir = new MemoryDirectoryHandle(name);
  dir.put("library.bib", `@misc{${name}, title = {${title}}}\n`);
  return dir;
}

function savedList(): SavedLibraries {
  return stored.get(LIBRARIES) as SavedLibraries;
}

/** Two libraries already on the list, the second one last chosen. */
function twoLibraries() {
  const mine = folder("literature", "Alpha");
  const team = folder("team-share", "Bravo");
  stored.set(LIBRARIES, {
    libraries: [
      { id: "mine", name: "My Library", handle: mine },
      { id: "team", name: "Team Library", handle: team },
    ],
    activeId: "team",
  });
  return { mine, team };
}

async function chooseFromMenu(library: string, item: string) {
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: library }));
  await user.click(screen.getByRole("menuitem", { name: item }));
}

beforeEach(() => {
  stored.clear();
  picker.mockReset();
  runsInstalled = false;
});

describe("libraries", () => {
  it("names the first library “My Library” unless its person types another name", async () => {
    const user = userEvent.setup();
    picker.mockResolvedValueOnce(folder("literature", "Alpha"));
    render(<App />);
    await user.click(
      await screen.findByRole("button", { name: /Choose folder/ }),
    );

    expect(await screen.findByRole("textbox", { name: "Name" })).toHaveValue(
      "My Library",
    );
    expect(screen.getByText("literature")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Add library" }));

    expect(await screen.findByText("Alpha")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "My Library" })).toHaveAttribute(
      "aria-haspopup",
      "menu",
    );
    expect(savedList().libraries.map((l) => l.name)).toEqual(["My Library"]);
  });

  it("carries the folder chosen before there were libraries over as “My Library”", async () => {
    stored.set(BEFORE_LIBRARIES, folder("literature", "Alpha"));
    render(<App />);
    expect(await screen.findByText("Alpha")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "My Library" }),
    ).toBeInTheDocument();
    expect(savedList().libraries.map((l) => l.name)).toEqual(["My Library"]);
  });

  it("adds a library under its folder's name or a typed one, and each library shows and edits only its own references", async () => {
    const user = userEvent.setup();
    const mine = folder("literature", "Alpha");
    const team = folder("team-share", "Bravo");
    stored.set(BEFORE_LIBRARIES, mine);
    render(<App />);
    await screen.findByText("Alpha");

    picker.mockResolvedValueOnce(team);
    await chooseFromMenu("My Library", "Add library…");
    const name = await screen.findByRole("textbox", { name: "Name" });
    expect(name).toHaveValue("team-share");
    await user.clear(name);
    await user.type(name, "Team Library{Enter}");

    expect(await screen.findByText("Bravo")).toBeInTheDocument();
    expect(screen.queryByText("Alpha")).not.toBeInTheDocument();

    // A tag added here lands in the team folder's library.bib only.
    await user.click(screen.getByText("Bravo"));
    await user.type(
      await screen.findByPlaceholderText("phd/chapter2"),
      "shared{Enter}",
    );
    await waitFor(async () =>
      expect(await team.text("library.bib")).toContain("keywords = {shared}"),
    );
    expect(await mine.text("library.bib")).not.toContain("shared");
    await user.click(await screen.findByRole("treeitem", { name: /shared/ }));

    await user.click(screen.getByRole("button", { name: "Team Library" }));
    expect(
      screen.getByRole("menuitemradio", { name: "Team Library" }),
    ).toHaveAttribute("aria-checked", "true");
    await user.click(screen.getByRole("menuitemradio", { name: "My Library" }));
    // The team library's tag filter doesn't follow: My Library opens unfiltered.
    expect(await screen.findByText("Alpha")).toBeInTheDocument();
    expect(screen.queryByText("Bravo")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("treeitem", { name: /shared/ }),
    ).not.toBeInTheDocument();
  });

  it("opens the library last chosen the next time the app starts", async () => {
    const user = userEvent.setup();
    twoLibraries();
    const { unmount } = render(<App />);
    expect(await screen.findByText("Bravo")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Team Library" }));
    await user.click(screen.getByRole("menuitemradio", { name: "My Library" }));
    await screen.findByText("Alpha");
    unmount();

    render(<App />);
    expect(await screen.findByText("Alpha")).toBeInTheDocument();
    expect(savedList().activeId).toBe("mine");
  });

  it("renames the active library, keeping its folder", async () => {
    const user = userEvent.setup();
    twoLibraries();
    render(<App />);
    await screen.findByText("Bravo");

    await chooseFromMenu("Team Library", "Rename library…");
    const name = await screen.findByRole("textbox", { name: "Name" });
    expect(name).toHaveValue("Team Library");
    await user.clear(name);
    await user.type(name, "Shared Library");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(
      await screen.findByRole("button", { name: "Shared Library" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Bravo")).toBeInTheDocument();
    expect(savedList().libraries.map((l) => l.name)).toEqual([
      "My Library",
      "Shared Library",
    ]);
  });

  it("removing a library only takes it off the list: its folder keeps every file, and the next library opens", async () => {
    const user = userEvent.setup();
    const { mine, team } = twoLibraries();
    render(<App />);
    await screen.findByText("Bravo");

    await chooseFromMenu("Team Library", "Remove library…");
    expect(
      await screen.findByRole("heading", { name: "Remove “Team Library”?" }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Remove" }));

    expect(await screen.findByText("Alpha")).toBeInTheDocument();
    expect(savedList().libraries.map((l) => l.name)).toEqual(["My Library"]);
    expect(await team.text("library.bib")).toContain("Bravo");

    // With the last one removed too, the app is back at its first-run screen.
    await chooseFromMenu("My Library", "Remove library…");
    await user.click(await screen.findByRole("button", { name: "Remove" }));
    expect(
      await screen.findByRole("button", { name: /Choose folder/ }),
    ).toBeInTheDocument();
    expect(await mine.text("library.bib")).toContain("Alpha");
  });

  it("adding a folder that is already a library opens that library instead of listing it twice", async () => {
    const { mine } = twoLibraries();
    render(<App />);
    await screen.findByText("Bravo");

    picker.mockResolvedValueOnce(mine);
    await chooseFromMenu("Team Library", "Add library…");

    expect(await screen.findByText("Alpha")).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "Name" })).toBeNull();
    expect(savedList().libraries).toHaveLength(2);
  });

  it("a cancelled folder picker adds nothing", async () => {
    twoLibraries();
    render(<App />);
    await screen.findByText("Bravo");

    picker.mockRejectedValueOnce(
      Object.assign(new Error("The user aborted a request."), {
        name: "AbortError",
      }),
    );
    await chooseFromMenu("Team Library", "Add library…");

    await waitFor(() => expect(picker).toHaveBeenCalled());
    expect(screen.getByText("Bravo")).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "Name" })).toBeNull();
    expect(savedList().libraries).toHaveLength(2);
  });

  it("asks for a library's folder again in a new browser session, from a screen that keeps the library button", async () => {
    const user = userEvent.setup();
    const { mine, team } = twoLibraries();
    team.permission = "prompt";
    mine.permission = "prompt";
    render(<App />);

    await user.click(
      await screen.findByRole("button", { name: /Re-grant access/ }),
    );
    expect(await screen.findByText("Bravo")).toBeInTheDocument();

    // Switching asks too, from the same click.
    await user.click(screen.getByRole("button", { name: "Team Library" }));
    await user.click(screen.getByRole("menuitemradio", { name: "My Library" }));
    expect(await screen.findByText("Alpha")).toBeInTheDocument();
    expect(mine.permission).toBe("granted");
  });

  it("points a library whose folder has gone at the one chosen in its place, keeping its name", async () => {
    const user = userEvent.setup();
    const { mine } = twoLibraries();
    stored.set(LIBRARIES, { ...savedList(), activeId: "mine" });
    mine.markDeleted();
    render(<App />);
    expect(
      await screen.findByText("This folder could not be found"),
    ).toBeInTheDocument();

    picker.mockResolvedValueOnce(folder("literature-moved", "Alpha moved"));
    await user.click(
      screen.getByRole("button", { name: "Choose a different folder…" }),
    );

    expect(await screen.findByText("Alpha moved")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "My Library" }),
    ).toBeInTheDocument();
    expect(savedList().libraries.map((l) => l.handle.name)).toEqual([
      "literature-moved",
      "team-share",
    ]);
  });
});

describe("a browser without the folder picker", () => {
  it("says the app needs Chrome or Edge on a computer in place of Choose folder", async () => {
    const own = Object.getOwnPropertyDescriptor(
      globalThis,
      "showDirectoryPicker",
    )!;
    // As in Firefox, Safari or on a phone.
    delete (globalThis as { showDirectoryPicker?: unknown })
      .showDirectoryPicker;
    try {
      render(<App />);
      expect(
        await screen.findByText("This app needs Chrome or Edge on a computer."),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: /Choose folder/ }),
      ).toBeNull();
    } finally {
      Object.defineProperty(globalThis, "showDirectoryPicker", own);
    }
  });
});

describe("the library menu's foot", () => {
  /** The browser's offer to install the app, as Chromium fires it. */
  function installOffer() {
    return Object.assign(
      new Event("beforeinstallprompt", { cancelable: true }),
      { prompt: vi.fn(async () => {}) },
    );
  }

  /** Opens Team Library's menu once its references show, since the menu that shows while it loads goes with the loading screen. */
  async function openMenu(user: ReturnType<typeof userEvent.setup>) {
    await screen.findByText("Bravo");
    await user.click(screen.getByRole("button", { name: "Team Library" }));
    return screen.getByRole("menu", { name: "Libraries" });
  }

  it("offers Install as app only once the browser offers to install it, and shows the browser's prompt from there, once", async () => {
    const user = userEvent.setup();
    twoLibraries();
    render(<App />);
    let menu = await openMenu(user);
    expect(
      within(menu).queryByRole("menuitem", { name: "Install as app" }),
    ).toBeNull();
    await user.keyboard("{Escape}");

    const offer = installOffer();
    fireEvent(window, offer);
    expect(offer.defaultPrevented).toBe(true);
    await chooseFromMenu("Team Library", "Install as app");

    expect(offer.prompt).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("menu")).toBeNull();
    menu = await openMenu(user);
    expect(
      within(menu).queryByRole("menuitem", { name: "Install as app" }),
    ).toBeNull();
  });

  it("drops the offer once the app is installed", async () => {
    const user = userEvent.setup();
    twoLibraries();
    render(<App />);
    fireEvent(window, installOffer());
    let menu = await openMenu(user);
    expect(
      within(menu).getByRole("menuitem", { name: "Install as app" }),
    ).toBeInTheDocument();
    await user.keyboard("{Escape}");

    fireEvent(window, new Event("appinstalled"));
    menu = await openMenu(user);
    expect(
      within(menu).queryByRole("menuitem", { name: "Install as app" }),
    ).toBeNull();
  });

  it("makes no offer while it runs installed", async () => {
    const user = userEvent.setup();
    runsInstalled = true;
    twoLibraries();
    render(<App />);
    fireEvent(window, installOffer());
    const menu = await openMenu(user);
    expect(
      within(menu).queryByRole("menuitem", { name: "Install as app" }),
    ).toBeNull();
  });

  it("links the Word add-in and the web importer on GitHub, in a new tab, and the arrow keys reach them", async () => {
    const user = userEvent.setup();
    twoLibraries();
    render(<App />);
    const menu = await openMenu(user);
    const addIn = within(menu).getByRole("menuitem", {
      name: "Word add-in on GitHub",
    });
    const importer = within(menu).getByRole("menuitem", {
      name: "Web importer on GitHub",
    });

    expect(addIn).toHaveAttribute(
      "href",
      "https://github.com/jack-hallybone/word-bibtex-citation-addin",
    );
    expect(importer).toHaveAttribute(
      "href",
      "https://github.com/jack-hallybone/literature-pdf-bibtex-downloader",
    );
    for (const link of [addIn, importer]) {
      expect(link).toHaveAttribute("target", "_blank");
      expect(link).toHaveAttribute("rel", "noopener noreferrer");
    }
    await user.keyboard("{End}");
    expect(importer).toHaveFocus();
    await user.keyboard("{ArrowUp}");
    expect(addIn).toHaveFocus();
    await user.keyboard("{ArrowDown}{ArrowDown}");
    expect(
      within(menu).getByRole("menuitemradio", { name: "My Library" }),
    ).toHaveFocus();
  });
});
