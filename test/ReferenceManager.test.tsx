import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { FsaBibStore } from "../src/lib/bibcore";
import { CITATION_STYLES } from "../src/lib/citationStyles";
import { Library } from "../src/lib/library";
import { ReferenceManager } from "../src/ReferenceManager";
import { MemoryDirectoryHandle, installLocks } from "./fsaMock";

installLocks();

const LIBRARY = `@article{einstein1905,
  author = {Einstein, Albert},
  title = {Zur Elektrodynamik bewegter K{\\"o}rper},
  year = {1905},
  doi = {10.1002/andp.19053221004},
  file = {files/einstein1905.pdf},
  keywords = {physics/relativity}
}

@misc{notag, title = {Untagged one}, year = {2021}}
`;

/** A minimal DataTransfer: jsdom's own doesn't track setData/getData across a real drag's separate dragStart/dragOver/drop events. */
function makeDataTransfer() {
  const data = new Map<string, string>();
  return {
    setData: (type: string, value: string) => data.set(type, value),
    getData: (type: string) => data.get(type) ?? "",
    get types() {
      return [...data.keys()];
    },
    effectAllowed: "",
  };
}

function renderApp() {
  const dir = new MemoryDirectoryHandle();
  dir.put("library.bib", LIBRARY);
  const store = new FsaBibStore(dir);
  const opened: unknown[] = [];
  render(
    <ReferenceManager
      store={store}
      onOpen={(entry, file) => void opened.push([entry, file])}
    />,
  );
  return { dir, opened };
}

describe("ReferenceManager", () => {
  it("loads the library and lists every entry", async () => {
    renderApp();
    expect(
      await screen.findByText("Zur Elektrodynamik bewegter Körper"),
    ).toBeInTheDocument();
    expect(screen.getByText("Untagged one")).toBeInTheDocument();
  });

  it("selecting an entry shows its detail panel, fields editable inline", async () => {
    const user = userEvent.setup();
    renderApp();
    await screen.findByText("Zur Elektrodynamik bewegter Körper");
    await user.click(screen.getByText("Zur Elektrodynamik bewegter Körper"));
    // Title/author/year show as inline-editable fields, not a static heading.
    expect(
      await screen.findByDisplayValue("Zur Elektrodynamik bewegter Körper"),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Author")).toHaveValue("Einstein, Albert");
    expect(screen.getByLabelText("Year")).toHaveValue("1905");
    expect(screen.getByText("physics/relativity")).toBeInTheDocument();
    // The detail panel's own author field gets the same format help and live preview as the add-reference form.
    expect(screen.getByText("1 person: Einstein")).toBeInTheDocument();
  });

  it("lists Untagged under All references, and collapses a tag's nested tags", async () => {
    const user = userEvent.setup();
    renderApp();
    await screen.findByText("Untagged one");
    const names = () =>
      screen
        .getAllByRole("treeitem")
        .map((item) => item.textContent?.replace(/\d+$/, ""));
    expect(names()).toEqual([
      "All references",
      "Untagged",
      "physics",
      "relativity",
    ]);

    const physics = screen.getByRole("treeitem", { name: /physics/ });
    expect(physics).toHaveAttribute("aria-expanded", "true");
    physics.focus();
    await user.keyboard("{ArrowLeft}");
    expect(physics).toHaveAttribute("aria-expanded", "false");
    expect(names()).toEqual(["All references", "Untagged", "physics"]);
    await user.keyboard("{ArrowRight}");
    expect(names()).toContain("relativity");
  });

  it("keeps the focus in the tag box after adding a tag, so the next one can be typed straight away", async () => {
    const user = userEvent.setup();
    const { dir } = renderApp();
    await user.click(await screen.findByText("Untagged one"));
    const box = screen.getByPlaceholderText("phd/chapter2");
    await user.click(box);
    await user.keyboard("first{Enter}");
    await waitFor(async () =>
      expect(await dir.text("library.bib")).toContain("first"),
    );
    expect(box).toHaveFocus();
    await user.keyboard("second{Enter}");
    await waitFor(async () =>
      expect(await dir.text("library.bib")).toContain("first, second"),
    );
    expect(box).toHaveFocus();
  });

  it("the tag tree filters the list, and search narrows it further", async () => {
    const user = userEvent.setup();
    renderApp();
    await screen.findByText("Untagged one");
    await user.click(screen.getByRole("treeitem", { name: /Untagged/ }));
    expect(screen.getByText("Untagged one")).toBeInTheDocument();
    expect(
      screen.queryByText("Zur Elektrodynamik bewegter Körper"),
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole("treeitem", { name: /All references/ }));
    await user.type(
      screen.getByRole("textbox", { name: "Search references" }),
      "einstein",
    );
    await waitFor(() => {
      expect(screen.queryByText("Untagged one")).not.toBeInTheDocument();
    });
    expect(
      screen.getByText("Zur Elektrodynamik bewegter Körper"),
    ).toBeInTheDocument();
  });

  it("lists author and title as separate, independently sortable columns", async () => {
    const user = userEvent.setup();
    renderApp();
    await screen.findByText("Zur Elektrodynamik bewegter Körper");
    // The column shows the short form (see the "short author form" tests below); the full name is a tooltip.
    expect(screen.getByText("Einstein")).toBeInTheDocument();
    expect(screen.getByTitle("Einstein, Albert")).toBeInTheDocument();

    const rows = () =>
      screen.getAllByRole("option").map((row) => row.textContent ?? "");
    // Ascending by author (the default): the entry with no author sorts first.
    expect(rows()[0]).toContain("Untagged one");

    // Clicking the already-active column reverses direction.
    await user.click(screen.getByRole("button", { name: /^Author/ }));
    expect(rows()[0]).toContain("Einstein");

    // Switching to Title sorts by title, independently of the author order above.
    await user.click(screen.getByRole("button", { name: /^Title/ }));
    expect(rows()[0]).toContain("Untagged one");
  });

  it("shows the short author form in the column, computed from the raw field so a braced corporate author isn't split on its own 'and'", async () => {
    const dir = new MemoryDirectoryHandle();
    dir.put(
      "library.bib",
      `@misc{two, author = {Doe, Jane and Roe, Richard}, title = {Two}}
@misc{three, author = {Alpha, A. and Beta, B. and Gamma, C.}, title = {Three}}
@misc{others, author = {Delta, D. and others}, title = {Others}}
@misc{corp, author = {{Barnes and Noble}}, title = {Corporate}}
`,
    );
    render(<ReferenceManager store={new FsaBibStore(dir)} onOpen={() => {}} />);
    await screen.findByText("Two");

    expect(screen.getByText("Doe and Roe")).toBeInTheDocument();
    expect(screen.getByText("Alpha et al.")).toBeInTheDocument();
    expect(screen.getByText("Delta et al.")).toBeInTheDocument();
    // The regression case: decoding before splitting would strip the braces and wrongly split this into two authors.
    expect(screen.getByText("Barnes and Noble")).toBeInTheDocument();
    expect(screen.getByTitle("Doe, Jane and Roe, Richard")).toBeInTheDocument();
  });

  describe("typing in the list jumps by the column it's sorted on", () => {
    const TYPEAHEAD_LIBRARY = `@misc{darwin, author={Darwin, Charles}, title={On the Origin of Species}, year={1859}, creationdate={2026-09-30T08:00:00}}
@misc{murphy, author={Murphy, Ann}, title={Crossings}, year={1999}, creationdate={2026-10-02T10:00:00}}
@misc{mallory, author={Mallory, Ben}, title={Apples}, year={2015}, creationdate={2026-10-06T11:10:00}}
@misc{osul, author={Ó Súilleabháin, Tomás}, title={Music}, year={1984}, creationdate={2026-10-04T18:20:00}}
`;

    async function renderList() {
      const dir = new MemoryDirectoryHandle();
      dir.put("library.bib", TYPEAHEAD_LIBRARY);
      render(
        <ReferenceManager store={new FsaBibStore(dir)} onOpen={() => {}} />,
      );
      await screen.findByText("Crossings");
      return userEvent.setup();
    }

    // jsdom lays nothing out, so it has no scrollIntoView of its own for the jump to call.
    beforeEach(() => {
      Element.prototype.scrollIntoView = vi.fn();
    });
    afterEach(() => {
      Reflect.deleteProperty(Element.prototype, "scrollIntoView");
    });

    const row = (name: RegExp) => screen.getByRole("option", { name });

    function expectJumpedTo(name: RegExp) {
      expect(row(name)).toHaveAttribute("aria-selected", "true");
      expect(row(name)).toHaveFocus();
      expect(
        vi.mocked(Element.prototype.scrollIntoView).mock.contexts.at(-1),
      ).toBe(row(name));
    }

    it("letters, by author, to the first name they start", async () => {
      const user = await renderList();
      await user.click(row(/Darwin/));
      await user.keyboard("m");
      expectJumpedTo(/Mallory/);
    });

    // One keyboard call, as in the digit tests: two calls must land within TYPEAHEAD_RESET_MS of real time, which a slow runner can miss. No author starts with "u", so reaching Murphy shows the second letter extended the first.
    it("a second letter, typed straight after, narrows the jump", async () => {
      const user = await renderList();
      await user.click(row(/Darwin/));
      await user.keyboard("mu");
      expectJumpedTo(/Murphy/);
    });

    it("an accented initial is reached by its plain letter", async () => {
      const user = await renderList();
      await user.click(row(/Darwin/));
      await user.keyboard("o");
      expectJumpedTo(/Súilleabháin/);
    });

    it("the arrow keys, Home and End move between rows and select them, and Shift extends", async () => {
      const user = await renderList();
      await user.click(row(/Darwin/));
      await user.keyboard("{ArrowDown}");
      expectJumpedTo(/Mallory/);
      expect(row(/Darwin/)).toHaveAttribute("aria-selected", "false");
      await user.keyboard("{Shift>}{ArrowDown}{/Shift}");
      expect(row(/Murphy/)).toHaveFocus();
      expect(row(/Mallory/)).toHaveAttribute("aria-selected", "true");
      expect(row(/Murphy/)).toHaveAttribute("aria-selected", "true");
      await user.keyboard("{End}");
      expectJumpedTo(/Súilleabháin/);
      expect(row(/Mallory/)).toHaveAttribute("aria-selected", "false");
      await user.keyboard("{Home}");
      expectJumpedTo(/Darwin/);
      await user.keyboard("{ArrowUp}");
      expectJumpedTo(/Darwin/);
    });

    it("the list is one tab stop, on the row last focused", async () => {
      const user = await renderList();
      const tabStops = () =>
        screen
          .getAllByRole("option")
          .filter((option) => option.getAttribute("tabindex") === "0");
      expect(tabStops()).toEqual([row(/Darwin/)]);
      await user.click(row(/Murphy/));
      expect(tabStops()).toEqual([row(/Murphy/)]);
    });

    it("the sorted column's button says its order in words", async () => {
      const user = await renderList();
      expect(
        screen.getByRole("button", { name: "Author, sorted ascending" }),
      ).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: /^Author/ }));
      expect(
        screen.getByRole("button", { name: "Author, sorted descending" }),
      ).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Year" })).toBeInTheDocument();
    });

    it("digits, by year", async () => {
      const user = await renderList();
      await user.click(screen.getByRole("button", { name: /^Year/ }));
      await user.click(row(/Darwin/));
      await user.keyboard("19");
      expectJumpedTo(/Súilleabháin/);
    });

    it("digits, by date added, with the date's dashes left out", async () => {
      const user = await renderList();
      await user.click(screen.getByRole("button", { name: /^Added/ }));
      await user.click(row(/Darwin/));
      await user.keyboard("20261004");
      expectJumpedTo(/Súilleabháin/);
    });
  });

  it("shows the empty-library message as a status, not a bulleted list item", async () => {
    const dir = new MemoryDirectoryHandle();
    dir.put("library.bib", "");
    render(<ReferenceManager store={new FsaBibStore(dir)} onOpen={() => {}} />);
    const status = await screen.findByRole("status");
    expect(status).toHaveTextContent(
      "No references yet. Add a reference to get started.",
    );
    // Not an <li>: it was never a listbox option, and a bare <li> here rendered with a default bullet marker.
    expect(status.tagName).toBe("P");
    expect(screen.queryByRole("option")).not.toBeInTheDocument();
  });

  it("shows the no-match message the same way once a search narrows the list to nothing", async () => {
    const user = userEvent.setup();
    renderApp();
    await screen.findByText("Untagged one");
    await user.type(
      screen.getByRole("textbox", { name: "Search references" }),
      "no-such-reference",
    );
    const status = await screen.findByRole("status");
    expect(status).toHaveTextContent("No references match.");
    expect(status.tagName).toBe("P");
  });

  it("the list's own 'Add reference' button opens the import dialog", async () => {
    const user = userEvent.setup();
    renderApp();
    await screen.findByText("Untagged one");
    await user.click(screen.getByRole("button", { name: "Add reference" }));
    expect(
      await screen.findByRole("heading", { name: "Add a reference" }),
    ).toBeInTheDocument();
  });

  it("chain-adds tags: pressing Enter keeps focus in the box", async () => {
    const user = userEvent.setup();
    renderApp();
    await user.click(await screen.findByText("Untagged one"));
    const input = await screen.findByPlaceholderText("phd/chapter2");

    await user.type(input, "one{Enter}");
    await waitFor(() =>
      expect(screen.getAllByText("one").length).toBeGreaterThan(0),
    );
    expect(input).toHaveFocus();

    await user.type(input, "two{Enter}");
    await waitFor(() =>
      expect(screen.getAllByText("two").length).toBeGreaterThan(0),
    );
  });

  it("suggests tags already used elsewhere in the library", async () => {
    renderApp();
    await userEvent.setup().click(await screen.findByText("Untagged one"));
    const input = await screen.findByPlaceholderText("phd/chapter2");
    expect(input).toHaveAttribute("list", "rm-tag-suggestions");
    expect(
      document.querySelector('option[value="physics/relativity"]'),
    ).toBeInTheDocument();
  });

  it("dragging an entry onto a sidebar tag adds that tag", async () => {
    const user = userEvent.setup();
    renderApp();
    const row = await screen.findByRole("option", { name: /Untagged one/ });
    const tagRow = await screen.findByRole("treeitem", { name: /physics/ });

    const dt = makeDataTransfer();
    fireEvent.dragStart(row, { dataTransfer: dt });
    fireEvent.dragOver(tagRow, { dataTransfer: dt });
    fireEvent.drop(tagRow, { dataTransfer: dt });

    await user.click(row);
    expect(
      await screen.findByRole("button", { name: "Remove tag physics" }),
    ).toBeInTheDocument();
  });

  it("shows an entry's files as a reorderable list, dragging changes the primary", async () => {
    const user = userEvent.setup();
    const dir = new MemoryDirectoryHandle();
    dir.put(
      "library.bib",
      "@misc{multi, title={Multi}, file={:files/paper.pdf:PDF;:files/data.csv:CSV}}\n",
    );
    render(<ReferenceManager store={new FsaBibStore(dir)} onOpen={() => {}} />);

    await user.click(await screen.findByText("Multi"));
    await screen.findByText(/paper\.pdf/);
    const rows = screen.getAllByRole("listitem");
    const paperRow = rows.find((r) => /paper\.pdf/.test(r.textContent ?? ""))!;
    const dataRow = rows.find((r) => /data\.csv/.test(r.textContent ?? ""))!;
    expect(paperRow.textContent).toMatch(/primary/);

    fireEvent.dragStart(dataRow);
    fireEvent.dragOver(paperRow);
    fireEvent.drop(paperRow);

    await waitFor(() => {
      const reordered = screen.getAllByRole("listitem");
      expect(
        reordered.find((r) => /data\.csv/.test(r.textContent ?? ""))
          ?.textContent,
      ).toMatch(/primary/);
    });
  });

  it("Open shows the path of a file it doesn't hand over, as a warning", async () => {
    const user = userEvent.setup();
    const dir = new MemoryDirectoryHandle();
    dir.put(
      "library.bib",
      "@misc{notes, title={Some notes}, file={files/notes.docx}}\n",
    );
    const files = (await dir.getDirectoryHandle("files", {
      create: true,
    })) as MemoryDirectoryHandle;
    files.put("notes.docx", "PK");
    const opened: unknown[] = [];
    render(
      <ReferenceManager
        store={new FsaBibStore(dir)}
        onOpen={async (entry, file, path) => {
          opened.push([entry.citekey, (await file.getFile()).name, path]);
          return `This file is at Papers/${path}.`;
        }}
      />,
    );

    await user.dblClick(await screen.findByText("Some notes"));
    expect(
      await screen.findByText("This file is at Papers/files/notes.docx."),
    ).toBeInTheDocument();
    expect(opened).toEqual([["notes", "notes.docx", "files/notes.docx"]]);
  });

  it("shows a broken library as a recoverable error, not a crash", async () => {
    const dir = new MemoryDirectoryHandle();
    dir.put("library.bib", "@article{missing-close, title={oops}");
    const store = new FsaBibStore(dir);
    render(<ReferenceManager store={store} onOpen={() => {}} />);
    expect(await screen.findByText(/could not be read/)).toBeInTheDocument();
    expect(screen.getByText(/Unbalanced braces/)).toBeInTheDocument();
  });

  it("a missing folder offers a new pick, not the same-handle Retry a broken library gets", async () => {
    const dir = new MemoryDirectoryHandle();
    dir.put("library.bib", LIBRARY);
    dir.markDeleted();
    let missingCalls = 0;
    render(
      <ReferenceManager
        store={new FsaBibStore(dir)}
        onOpen={() => {}}
        onFolderMissing={() => {
          missingCalls += 1;
        }}
      />,
    );
    expect(
      await screen.findByText("This folder could not be found"),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/moved, renamed, unmounted or deleted/),
    ).toBeInTheDocument();
    // Retrying THIS handle can never succeed once the folder is gone, so the broken-library screen's "Retry" button must not appear here.
    expect(screen.queryByText("Retry")).not.toBeInTheDocument();

    const user = userEvent.setup();
    await user.click(
      screen.getByRole("button", { name: "Choose a different folder…" }),
    );
    expect(missingCalls).toBe(1);
  });

  it("without onFolderMissing, the missing-folder screen still explains itself but offers no action", async () => {
    const dir = new MemoryDirectoryHandle();
    dir.put("library.bib", LIBRARY);
    dir.markDeleted();
    render(<ReferenceManager store={new FsaBibStore(dir)} onOpen={() => {}} />);
    expect(
      await screen.findByText("This folder could not be found"),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Choose a different folder…" }),
    ).not.toBeInTheDocument();
  });

  it("recovers fully once a working folder replaces a missing one", async () => {
    // What App.tsx's onFolderMissing does (a new pick passes down a new store, remounting the library), driven directly since a test has no OS picker.
    const goneDir = new MemoryDirectoryHandle();
    goneDir.put("library.bib", LIBRARY);
    goneDir.markDeleted();
    const { rerender } = render(
      <ReferenceManager store={new FsaBibStore(goneDir)} onOpen={() => {}} />,
    );
    expect(
      await screen.findByText("This folder could not be found"),
    ).toBeInTheDocument();

    const freshDir = new MemoryDirectoryHandle();
    freshDir.put("library.bib", LIBRARY);
    rerender(
      <ReferenceManager store={new FsaBibStore(freshDir)} onOpen={() => {}} />,
    );
    expect(
      await screen.findByText("Zur Elektrodynamik bewegter Körper"),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("This folder could not be found"),
    ).not.toBeInTheDocument();
  });

  it("the entry type is an editable select, saved on change like the other inline fields", async () => {
    const user = userEvent.setup();
    renderApp();
    await user.click(
      await screen.findByText("Zur Elektrodynamik bewegter Körper"),
    );
    const type = screen.getByLabelText("Type");
    expect(type).toHaveValue("article");

    await user.selectOptions(type, "misc");
    await waitFor(() =>
      expect(screen.getByLabelText("Type")).toHaveValue("misc"),
    );
  });

  it("shows identifiers such as pages and number as written, and saves a typed '&' in one TeX-escaped", async () => {
    const user = userEvent.setup();
    const dir = new MemoryDirectoryHandle();
    dir.put(
      "library.bib",
      String.raw`@article{e, title={Paper}, number={3 \& 4}, pages={1--9}, volume={2\textasciitilde{}3}}` +
        "\n",
    );
    render(<ReferenceManager store={new FsaBibStore(dir)} onOpen={() => {}} />);
    await user.click(await screen.findByText("Paper"));
    expect(screen.getByLabelText("Number")).toHaveValue("3 & 4");
    // Not decodeLatex's en dash, which saving the field would then write back.
    expect(screen.getByLabelText("Pages")).toHaveValue("1--9");
    expect(screen.getByLabelText("Volume")).toHaveValue("2~3");

    await user.clear(screen.getByLabelText("Number"));
    await user.type(screen.getByLabelText("Number"), "5 & 6");
    await user.tab();
    await waitFor(async () =>
      expect(await dir.text("library.bib")).toContain(
        String.raw`number = {5 \& 6}`,
      ),
    );
  });

  it("a field clicked into and left without typing writes nothing, though it shows a soft hyphen as a space", async () => {
    const user = userEvent.setup();
    const dir = new MemoryDirectoryHandle();
    const title = "title = {Mo\u00adlecular dynamics of water}";
    dir.put("library.bib", `@article{e, ${title}, year = {2020}}\n`);
    render(<ReferenceManager store={new FsaBibStore(dir)} onOpen={() => {}} />);
    await user.click(await screen.findByText(/lecular dynamics of water/));
    expect(screen.getByLabelText("Title")).toHaveValue(
      "Mo lecular dynamics of water",
    );
    await user.click(screen.getByLabelText("Title"));
    await user.tab();

    // A real edit after it, so whatever leaving the title wrote has landed by the time this has.
    await user.clear(screen.getByLabelText("Year"));
    await user.type(screen.getByLabelText("Year"), "2021");
    await user.tab();
    await waitFor(async () =>
      expect(await dir.text("library.bib")).toContain("year = {2021}"),
    );
    expect(await dir.text("library.bib")).toContain(title);
  });

  it("picks up library.bib edited elsewhere while the app is open, and keeps what's being typed", async () => {
    const user = userEvent.setup();
    const dir = new MemoryDirectoryHandle();
    dir.put(
      "library.bib",
      "@article{e, title = {Old title}, journal = {Old Journal}, year = {2020}}\n",
    );
    render(<ReferenceManager store={new FsaBibStore(dir)} onOpen={() => {}} />);
    await user.click(await screen.findByText("Old title"));
    await user.clear(screen.getByLabelText("Title"));
    await user.type(screen.getByLabelText("Title"), "My title");

    // A colleague's save, arriving through the sync client while this person types.
    dir.put(
      "library.bib",
      "@article{e, title = {Their title}, journal = {New Journal}, year = {2020}}\n" +
        "@misc{f, title = {Added by a colleague}}\n",
    );
    expect(
      await screen.findByText("Added by a colleague", {}, { timeout: 5000 }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Journal")).toHaveValue("New Journal");
    expect(screen.getByLabelText("Title")).toHaveValue("My title");
    expect(
      screen.getByText(/Changed elsewhere to “Their title”/),
    ).toBeInTheDocument();

    await user.tab();
    await waitFor(async () =>
      expect(await dir.text("library.bib")).toContain("title = {My title}"),
    );
    const text = await dir.text("library.bib");
    expect(text).toContain("journal = {New Journal}");
    expect(text).toContain("Added by a colleague");
    expect(screen.queryByText(/Changed elsewhere/)).toBeNull();
  }, 10_000);

  it("a title keeps the joining marks its words are spelled with, shown, typed and saved", async () => {
    const user = userEvent.setup();
    const dir = new MemoryDirectoryHandle();
    // Persian, with the zero-width non-joiner it is spelled with.
    const title = "می\u200cخواهم";
    dir.put("library.bib", `@article{e, title = {${title}}, year = {2020}}\n`);
    render(<ReferenceManager store={new FsaBibStore(dir)} onOpen={() => {}} />);
    await user.click(await screen.findByText(title));
    expect(screen.getByLabelText("Title")).toHaveValue(title);

    await user.type(screen.getByLabelText("Title"), " \u2764\ufe0f");
    await user.tab();
    await waitFor(async () =>
      expect(await dir.text("library.bib")).toContain(
        `title = {${title} \u2764\ufe0f}`,
      ),
    );
    expect(screen.queryByText(/invisible or control/)).toBeNull();
  });

  it("a field put back as it was drops the error its edit showed", async () => {
    const user = userEvent.setup();
    renderApp();
    await user.click(await screen.findByText("Untagged one"));
    await user.type(screen.getByLabelText("Title"), "{{");
    await user.tab();
    expect(
      await screen.findByText(/may not contain \{ \}/),
    ).toBeInTheDocument();

    await user.type(screen.getByLabelText("Title"), "{Backspace}");
    await user.tab();
    await waitFor(() =>
      expect(screen.queryByText(/may not contain/)).not.toBeInTheDocument(),
    );
  });

  it("a current type outside TYPE_OPTIONS still shows and stays selected, not blank", async () => {
    const dir = new MemoryDirectoryHandle();
    dir.put("library.bib", "@standard{iso, title={A Standard}}\n");
    render(<ReferenceManager store={new FsaBibStore(dir)} onOpen={() => {}} />);
    await userEvent.setup().click(await screen.findByText("A Standard"));
    expect(screen.getByLabelText("Type")).toHaveValue("standard");
    expect(
      screen.getByRole("option", { name: "standard" }),
    ).toBeInTheDocument();
  });

  it("offers to open a reference's web address, and never a url that isn't one", async () => {
    const user = userEvent.setup();
    const dir = new MemoryDirectoryHandle();
    dir.put(
      "library.bib",
      "@online{w, title={A Web Page}, url={https://example.org/page}}\n@misc{j, title={Not A Link}, url={javascript:alert(1)}}\n",
    );
    render(<ReferenceManager store={new FsaBibStore(dir)} onOpen={() => {}} />);
    await user.click(await screen.findByText("A Web Page"));
    expect(screen.getByLabelText("URL")).toHaveValue(
      "https://example.org/page",
    );
    const open = screen.getByRole("link", { name: "Open URL" });
    expect(open).toHaveAttribute("href", "https://example.org/page");
    expect(open).toHaveAttribute("target", "_blank");

    await user.click(screen.getByText("Not A Link"));
    await screen.findByDisplayValue("Not A Link");
    expect(screen.queryByRole("link", { name: "Open URL" })).toBeNull();
    expect(document.querySelector('a[href^="javascript:"]')).toBeNull();
  });

  it("multi-selects references: Ctrl/Cmd-click toggles, Shift-click selects a range, plain click replaces", async () => {
    const user = userEvent.setup();
    const dir = new MemoryDirectoryHandle();
    dir.put(
      "library.bib",
      "@misc{a, title={Alpha}}\n@misc{b, title={Bravo}}\n@misc{c, title={Charlie}}\n",
    );
    render(<ReferenceManager store={new FsaBibStore(dir)} onOpen={() => {}} />);
    await screen.findByText("Alpha");
    // Sort by title so the rows have a known, stable order for the range select below.
    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: /^Title/ }));

    const alpha = screen.getByRole("option", { name: /Alpha/ });
    const bravo = screen.getByRole("option", { name: /Bravo/ });
    const charlie = screen.getByRole("option", { name: /Charlie/ });

    await user.click(alpha);
    expect(alpha).toHaveAttribute("aria-selected", "true");
    expect(await screen.findByDisplayValue("Alpha")).toBeInTheDocument();

    fireEvent.click(charlie, { shiftKey: true });
    expect(alpha).toHaveAttribute("aria-selected", "true");
    expect(bravo).toHaveAttribute("aria-selected", "true");
    expect(charlie).toHaveAttribute("aria-selected", "true");
    expect(
      await screen.findByText("3 references selected"),
    ).toBeInTheDocument();

    fireEvent.click(bravo, { ctrlKey: true });
    expect(bravo).toHaveAttribute("aria-selected", "false");
    expect(
      await screen.findByText("2 references selected"),
    ).toBeInTheDocument();

    await user.click(charlie);
    expect(charlie).toHaveAttribute("aria-selected", "true");
    expect(alpha).toHaveAttribute("aria-selected", "false");
    expect(await screen.findByDisplayValue("Charlie")).toBeInTheDocument();
  });

  it("the multiselect panel shows only the tags every selected entry shares, and an add/remove there applies to all of them", async () => {
    const user = userEvent.setup();
    const dir = new MemoryDirectoryHandle();
    dir.put(
      "library.bib",
      "@misc{a, title={Alpha}, keywords={shared, onlya}}\n@misc{b, title={Bravo}, keywords={shared}}\n",
    );
    render(<ReferenceManager store={new FsaBibStore(dir)} onOpen={() => {}} />);
    const alpha = await screen.findByRole("option", { name: /Alpha/ });
    const bravo = await screen.findByRole("option", { name: /Bravo/ });

    // The sidebar's tag tree also has a row named "shared"/"onlya"/"both", so every
    // check below is scoped to the detail <aside> (the one "complementary" landmark)
    // rather than screen.*, which would otherwise match either place ambiguously.
    const panel = () => screen.getByRole("complementary");

    await user.click(alpha);
    fireEvent.click(bravo, { ctrlKey: true });
    expect(
      await screen.findByText("2 references selected"),
    ).toBeInTheDocument();
    expect(within(panel()).getByText("shared")).toBeInTheDocument();
    expect(within(panel()).queryByText("onlya")).not.toBeInTheDocument(); // not shared by both, so not shown here

    const input = screen.getByPlaceholderText("phd/chapter2");
    await user.type(input, "both{Enter}");
    await waitFor(() =>
      expect(within(panel()).getAllByText("both").length).toBeGreaterThan(0),
    );
    await user.click(
      within(panel()).getByRole("button", { name: "Remove tag shared" }),
    );
    await waitFor(() =>
      expect(within(panel()).queryByText("shared")).not.toBeInTheDocument(),
    );

    // Back to single-select, to confirm the bulk edit actually reached both entries.
    await user.click(alpha);
    expect(await within(panel()).findByText("both")).toBeInTheDocument();
    expect(within(panel()).getByText("onlya")).toBeInTheDocument();
    expect(within(panel()).queryByText("shared")).not.toBeInTheDocument();

    await user.click(bravo);
    expect(await within(panel()).findByText("both")).toBeInTheDocument();
    expect(within(panel()).queryByText("shared")).not.toBeInTheDocument();
  });

  it("dragging a row that is part of a multi-selection onto a sidebar tag tags all of the selected rows", async () => {
    const user = userEvent.setup();
    const dir = new MemoryDirectoryHandle();
    dir.put(
      "library.bib",
      "@misc{a, title={Alpha}, keywords={existing}}\n@misc{b, title={Bravo}}\n",
    );
    render(<ReferenceManager store={new FsaBibStore(dir)} onOpen={() => {}} />);
    const alpha = await screen.findByRole("option", { name: /Alpha/ });
    const bravo = await screen.findByRole("option", { name: /Bravo/ });
    await user.click(alpha);
    fireEvent.click(bravo, { ctrlKey: true });

    const tagRow = await screen.findByRole("button", { name: /^existing/ });
    const dt = makeDataTransfer();
    fireEvent.dragStart(bravo, { dataTransfer: dt });
    fireEvent.dragOver(tagRow, { dataTransfer: dt });
    fireEvent.drop(tagRow, { dataTransfer: dt });

    await user.click(bravo); // back to single-select, to inspect bravo's own tags
    expect(
      await screen.findByRole("button", { name: "Remove tag existing" }),
    ).toBeInTheDocument();
  });

  it("lists a top-level tag with tags under it in the tree, and one without in a flowing list; a/b and b are different tags", async () => {
    const dir = new MemoryDirectoryHandle();
    dir.put(
      "library.bib",
      "@misc{a, title={Alpha}, keywords={phd/test}}\n@misc{b, title={Bravo}, keywords={test, review}}\n",
    );
    render(<ReferenceManager store={new FsaBibStore(dir)} onOpen={() => {}} />);
    await screen.findByText("Alpha");
    expect(screen.getByRole("treeitem", { name: /^phd/ })).toBeInTheDocument();
    const loose = screen.getByRole("group", { name: "Other tags" });
    expect(
      within(loose)
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["review1", "test1"]);
    expect(screen.queryByRole("treeitem", { name: /^review/ })).toBeNull();
  });

  it("Ctrl/Cmd-clicking a second sidebar tag ANDs the filter; a plain click on a tag replaces it", async () => {
    const user = userEvent.setup();
    const dir = new MemoryDirectoryHandle();
    dir.put(
      "library.bib",
      "@misc{a, title={Alpha}, keywords={x}}\n@misc{b, title={Bravo}, keywords={y}}\n@misc{c, title={Charlie}, keywords={x, y}}\n",
    );
    render(<ReferenceManager store={new FsaBibStore(dir)} onOpen={() => {}} />);
    await screen.findByText("Alpha");

    await user.click(screen.getByRole("button", { name: /^x/ }));
    expect(screen.getByText("Alpha")).toBeInTheDocument();
    expect(screen.getByText("Charlie")).toBeInTheDocument();
    expect(screen.queryByText("Bravo")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /^y/ }), {
      ctrlKey: true,
    });
    expect(screen.getByRole("button", { name: /^x/ })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByRole("button", { name: /^y/ })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    // AND, not OR: only Charlie carries both x and y.
    expect(screen.queryByText("Alpha")).not.toBeInTheDocument();
    expect(screen.queryByText("Bravo")).not.toBeInTheDocument();
    expect(screen.getByText("Charlie")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /^y/ })); // plain click replaces the filter with just "y"
    expect(screen.getByText("Bravo")).toBeInTheDocument();
    expect(screen.getByText("Charlie")).toBeInTheDocument();
    expect(screen.queryByText("Alpha")).not.toBeInTheDocument();
  });

  it("dropping several PDFs checks them together, adds them, then selects what was added", async () => {
    const user = userEvent.setup();
    renderApp();
    await screen.findByText("Untagged one");
    const pdf = (name: string, body: string) =>
      new File([`%PDF-1.4 ${body}`], name, { type: "application/pdf" });

    fireEvent.drop(screen.getByRole("listbox", { name: "References" }), {
      dataTransfer: {
        files: [pdf("first paper.pdf", "one"), pdf("second paper.pdf", "two")],
      },
    });
    await user.click(
      await screen.findByRole("button", { name: "Add 2 references" }),
    );

    expect(await screen.findByText("Added 2 references.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(
      await screen.findByText("2 references selected"),
    ).toBeInTheDocument();
  });

  it("a PDF that couldn't be stored is reported in a warning of its own, not just 'Added'", async () => {
    const user = userEvent.setup();
    const { dir } = renderApp();
    await screen.findByText("Untagged one");
    const files = new MemoryDirectoryHandle();
    files.fullDisk = true;
    dir.dirs.set("files", files);

    fireEvent.drop(screen.getByRole("listbox", { name: "References" }), {
      dataTransfer: {
        files: [
          new File(["%PDF-1.4 one"], "paper.pdf", { type: "application/pdf" }),
        ],
      },
    });
    await screen.findByText(/No DOI found/);
    await user.click(screen.getByRole("button", { name: "Add to library" }));

    expect(await screen.findByText(/^Added @/)).toBeInTheDocument();
    expect(
      screen.getByText(/PDF write failed, entry saved without it/),
    ).toBeInTheDocument();
  });

  it("a batch marks and counts the references it added without their file, and warns about them after closing", async () => {
    const user = userEvent.setup();
    const { dir } = renderApp();
    await screen.findByText("Untagged one");
    const files = new MemoryDirectoryHandle();
    files.fullDisk = true;
    dir.dirs.set("files", files);
    const pdf = (name: string, body: string) =>
      new File([`%PDF-1.4 ${body}`], name, { type: "application/pdf" });

    fireEvent.drop(screen.getByRole("listbox", { name: "References" }), {
      dataTransfer: {
        files: [pdf("first paper.pdf", "one"), pdf("second paper.pdf", "two")],
      },
    });
    await user.click(
      await screen.findByRole("button", { name: "Add 2 references" }),
    );

    expect(
      await screen.findByText("Added 2 references; 2 without their file."),
    ).toBeInTheDocument();
    expect(screen.getAllByText("Added without its file")).toHaveLength(2);
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(
      await screen.findByText(/PDF write failed, entry saved without it/),
    ).toBeInTheDocument();
  });

  it("an entry another tool edited shows its new text once the app reloads, so a field can't write the old one back", async () => {
    const user = userEvent.setup();
    const dir = new MemoryDirectoryHandle();
    // No modificationdate, like most entries another tool wrote, and nothing below changes one.
    dir.put(
      "library.bib",
      "@article{e, title={Teh old title}, year={2020}, keywords={x}}\n@misc{f, title={Other}}\n",
    );
    render(<ReferenceManager store={new FsaBibStore(dir)} onOpen={() => {}} />);
    await user.click(await screen.findByText("Teh old title"));
    await screen.findByDisplayValue("Teh old title");

    // The typo is fixed in a text editor; then the app reloads for an unrelated edit, tagging f by drag.
    dir.put(
      "library.bib",
      (await dir.text("library.bib"))!.replace("Teh old", "The corrected"),
    );
    const tagRow = screen.getByRole("button", { name: /^x/ });
    const dt = makeDataTransfer();
    fireEvent.dragStart(screen.getByRole("option", { name: /Other/ }), {
      dataTransfer: dt,
    });
    fireEvent.dragOver(tagRow, { dataTransfer: dt });
    fireEvent.drop(tagRow, { dataTransfer: dt });

    expect(
      await screen.findByDisplayValue("The corrected title"),
    ).toBeInTheDocument();
  });

  it("a paper the web importer saved while the window was away shows on return, keeping the selection and an edit in progress", async () => {
    const user = userEvent.setup();
    const { dir } = renderApp();
    await user.click(await screen.findByText("Untagged one"));
    const title = await screen.findByDisplayValue("Untagged one");
    await user.type(title, ", revised");

    dir.put(
      "library.bib",
      `${LIBRARY}\n@misc{clipped, title = {Clipped paper}, creationdate = {2026-10-05T09:30:00}}\n`,
    );
    fireEvent.focus(window);

    expect(await screen.findByText("Clipped paper")).toBeInTheDocument();
    expect(
      screen.getByRole("complementary", { name: "Details for notag" }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Title")).toHaveValue("Untagged one, revised");
  });

  it("a tab switched back to rereads a changed library too", async () => {
    const { dir } = renderApp();
    await screen.findByText("Untagged one");
    dir.put(
      "library.bib",
      `${LIBRARY}\n@misc{clipped, title = {Clipped paper}}\n`,
    );
    fireEvent(document, new Event("visibilitychange"));
    expect(await screen.findByText("Clipped paper")).toBeInTheDocument();
  });

  it("Issues asks before deleting an unlinked file from disk", async () => {
    const user = userEvent.setup();
    const dir = new MemoryDirectoryHandle();
    dir.put("library.bib", LIBRARY);
    const files = (await dir.getDirectoryHandle("files", {
      create: true,
    })) as MemoryDirectoryHandle;
    files.put("einstein1905.pdf", "%PDF linked");
    files.put("stray.pdf", "%PDF stray");
    render(<ReferenceManager store={new FsaBibStore(dir)} onOpen={() => {}} />);

    await user.click(await screen.findByRole("button", { name: /Issues/ }));
    const issues = screen.getByRole("dialog");
    await user.click(
      within(issues).getByRole("button", { name: "Delete file…" }),
    );
    expect(await files.text("stray.pdf")).toBe("%PDF stray");

    await user.click(within(issues).getByRole("button", { name: "Cancel" }));
    expect(await files.text("stray.pdf")).toBe("%PDF stray");

    await user.click(
      within(issues).getByRole("button", { name: "Delete file…" }),
    );
    await user.click(
      within(issues).getByRole("button", { name: "Delete file" }),
    );
    await waitFor(async () => expect(await files.text("stray.pdf")).toBeNull());
  });

  it("Issues lists each file an entry is missing, once each", async () => {
    const errors = vi.spyOn(console, "error");
    const user = userEvent.setup();
    const dir = new MemoryDirectoryHandle();
    dir.put(
      "library.bib",
      "@misc{multi, title={Multi}, file={:files/paper.pdf:PDF;:files/data.csv:CSV}}\n",
    );
    render(<ReferenceManager store={new FsaBibStore(dir)} onOpen={() => {}} />);

    await user.click(await screen.findByRole("button", { name: /Issues/ }));
    const issues = screen.getByRole("dialog");
    expect(
      within(issues)
        .getAllByText(/is missing its file/)
        .map((row) => row.textContent),
    ).toEqual([
      "@multi is missing its file (paper.pdf).",
      "@multi is missing its file (data.csv).",
    ]);
    const logged = errors.mock.calls.map(String);
    errors.mockRestore();
    // React's warning for two rows under one key, after which fixing one can leave it shown or drop the other.
    expect(logged.filter((text) => text.includes("same key"))).toEqual([]);
  });

  it("renaming a citation key keeps the renamed entry selected", async () => {
    const user = userEvent.setup();
    renderApp();
    await user.click(
      await screen.findByText("Zur Elektrodynamik bewegter Körper"),
    );
    await user.click(screen.getByRole("button", { name: "Rename…" }));
    const box = screen.getByLabelText("New citation key");
    await user.clear(box);
    await user.type(box, "einstein1905sr");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(
      await screen.findByRole("complementary", {
        name: "Details for einstein1905sr",
      }),
    ).toBeInTheDocument();
    expect(screen.getByText("@einstein1905sr")).toBeInTheDocument();
  });

  it("shows each field's name beside its value, type first, then the DOI, Add a field and the citation key", async () => {
    const user = userEvent.setup();
    renderApp();
    await user.click(
      await screen.findByText("Zur Elektrodynamik bewegter Körper"),
    );
    expect(
      [
        ...document.querySelectorAll(".rm-detail .rm-field-row > .field-label"),
      ].map((name) => name.textContent),
    ).toEqual([
      "Type",
      "Title",
      "Author",
      "Journal",
      "Year",
      "DOI",
      "Add a field",
      "Citation key",
    ]);
  });

  it("a rename left open closes when another entry is shown, so it never offers one entry's key for another", async () => {
    const user = userEvent.setup();
    renderApp();
    await user.click(
      await screen.findByText("Zur Elektrodynamik bewegter Körper"),
    );
    await user.click(screen.getByRole("button", { name: "Rename…" }));
    await user.click(screen.getByText("Untagged one"));
    expect(screen.queryByLabelText("New citation key")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Rename…" }));
    expect(screen.getByLabelText("New citation key")).toHaveValue("notag");
  });

  it("Tab to the next field keeps the focus there once the save lands, and an added empty field stays", async () => {
    const user = userEvent.setup();
    const { dir } = renderApp();
    await user.click(
      await screen.findByText("Zur Elektrodynamik bewegter Körper"),
    );
    await user.type(screen.getByLabelText("Add a field"), "publisher{Enter}");
    await waitFor(() =>
      expect(screen.getByLabelText("Publisher")).toHaveFocus(),
    );

    const year = screen.getByLabelText("Year");
    const controls = [
      ...document.querySelectorAll<HTMLElement>(
        ".rm-field-grid input, .rm-field-grid select, .rm-field-grid textarea, .rm-field-grid button, .rm-field-grid a[href]",
      ),
    ];
    const next = controls[controls.indexOf(year) + 1]?.id;
    expect(next).toMatch(/^rm-detail-/);

    await user.click(year);
    await user.clear(year);
    await user.type(year, "1906");
    await user.tab();
    await waitFor(async () =>
      expect(await dir.text("library.bib")).toContain("year = {1906}"),
    );
    await waitFor(() => expect(document.activeElement?.id).toBe(next));
    expect(screen.getByLabelText("Publisher")).toHaveValue("");
  });

  it("Tab from the last field reaches a control the save gives the focus back to", async () => {
    const user = userEvent.setup();
    renderApp();
    await user.click(await screen.findByText("Untagged one"));
    const panel = screen.getByRole("complementary", {
      name: "Details for notag",
    });
    const stops = [
      ...panel.querySelectorAll<HTMLElement>(
        "input, select, textarea, button, a[href]",
      ),
    ].filter((control) => !control.matches(":disabled"));
    const fields = [
      ...panel.querySelectorAll<HTMLElement>(
        ".rm-field-row > input, .rm-field-row > select, .rm-field-row > textarea",
      ),
    ];
    const next = stops[stops.indexOf(fields.at(-1)!) + 1];
    // The save disables it, and a browser then drops the focus to the page: only a control in the panel's namespace is focused again (see InlineFields).
    expect(next.id).toMatch(/^rm-detail-/);
  });

  it("a field named like another row's help or the Add a field box keeps its own label, and no id is used twice", async () => {
    const dir = new MemoryDirectoryHandle();
    dir.put(
      "library.bib",
      "@misc{h, title = {Hyphens}, author = {Doe, Jane}, author-help = {one}, new-field-name = {two}}\n",
    );
    render(<ReferenceManager store={new FsaBibStore(dir)} onOpen={() => {}} />);
    await userEvent.setup().click(await screen.findByText("Hyphens"));
    expect(screen.getByLabelText("Author-help")).toHaveValue("one");
    expect(screen.getByLabelText("New-field-name")).toHaveValue("two");
    expect(screen.getByLabelText("Add a field")).toHaveValue("");
    const ids = [...document.querySelectorAll("[id]")].map(({ id }) => id);
    expect(ids.filter((id, i) => ids.indexOf(id) !== i)).toEqual([]);
  });

  describe("copy and export", () => {
    /** The browser's own, which jsdom lacks; user-event's clipboard stub stores whatever items it is given. */
    class TestClipboardItem {
      constructor(private readonly data: Record<string, Blob>) {}
      get types() {
        return Object.keys(this.data);
      }
      async getType(type: string) {
        return this.data[type];
      }
    }
    afterEach(() => {
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    });

    const ARTICLE = `@article{doe2020,
  author = {Doe, Jane},
  title = {A study of tests},
  journal = {Journal of Tests},
  volume = {4},
  year = {2020}
}`;

    it("copies the selected references' BibTeX exactly as library.bib has it", async () => {
      const user = userEvent.setup();
      renderApp();
      await user.click(
        await screen.findByRole("option", { name: /Elektrodynamik/ }),
      );
      fireEvent.click(screen.getByRole("option", { name: /Untagged one/ }), {
        ctrlKey: true,
      });
      await screen.findByText("2 references selected");

      await user.click(screen.getByRole("button", { name: "Copy" }));
      await user.click(screen.getByRole("menuitem", { name: "BibTeX" }));

      expect(
        await screen.findByText("Copied 2 references as BibTeX."),
      ).toBeInTheDocument();
      expect(await navigator.clipboard.readText()).toBe(
        `${LIBRARY.slice(0, LIBRARY.indexOf("\n\n@misc"))}\n\n@misc{notag, title = {Untagged one}, year = {2021}}\n`,
      );
    });

    // The first copy in a style loads the citation engine, which on a busy machine can pass vitest's 5-second default, as in citationFormat.test.ts, and Testing Library's 1-second wait for the message saying it copied.
    it(
      "copies a reference formatted in a citation style as rich text, so its italics survive a paste into Word, and as plain text",
      { timeout: 30_000 },
      async () => {
        vi.stubGlobal("ClipboardItem", TestClipboardItem);
        const user = userEvent.setup();
        const dir = new MemoryDirectoryHandle();
        dir.put("library.bib", `${ARTICLE}\n`);
        render(
          <ReferenceManager store={new FsaBibStore(dir)} onOpen={() => {}} />,
        );
        await user.click(await screen.findByText("A study of tests"));

        await user.click(screen.getByRole("button", { name: "Copy" }));
        await user.click(screen.getByRole("menuitem", { name: "APA" }));

        expect(
          await screen.findByText("Copied @doe2020 as APA.", undefined, {
            timeout: 25_000,
          }),
        ).toBeInTheDocument();
        const [item] = await navigator.clipboard.read();
        expect(await (await item.getType("text/html")).text()).toBe(
          "<p>Doe, J. (2020). A study of tests. <i>Journal of Tests</i>, <i>4</i>.</p>",
        );
        expect(await (await item.getType("text/plain")).text()).toBe(
          "Doe, J. (2020). A study of tests. Journal of Tests, 4.",
        );
      },
    );

    it("the Copy menu works from the keyboard", async () => {
      const user = userEvent.setup();
      renderApp();
      await user.click(await screen.findByText("Untagged one"));
      const copy = screen.getByRole("button", { name: "Copy" });
      copy.focus();
      await user.keyboard("{Enter}");
      expect(screen.getByRole("menuitem", { name: "BibTeX" })).toHaveFocus();
      await user.keyboard("{ArrowDown}");
      expect(
        screen.getByRole("menuitem", { name: "AMA (numeric)" }),
      ).toHaveFocus();
      await user.keyboard("{Escape}");
      expect(screen.queryByRole("menu")).not.toBeInTheDocument();
      expect(copy).toHaveFocus();
    });

    it("exports the selected references as a .bib download named after the reference", async () => {
      const downloads: { name: string; blob: Blob }[] = [];
      let blob: Blob | null = null;
      vi.stubGlobal(
        "URL",
        Object.assign(class extends URL {}, {
          createObjectURL: (b: Blob) => {
            blob = b;
            return "blob:export";
          },
          revokeObjectURL: () => {},
        }),
      );
      vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(
        function (this: HTMLAnchorElement) {
          if (blob) downloads.push({ name: this.download, blob });
        },
      );
      const user = userEvent.setup();
      renderApp();
      await user.click(await screen.findByText("Untagged one"));
      await user.click(screen.getByRole("button", { name: "Export .bib" }));

      expect(downloads.map((d) => d.name)).toEqual(["notag.bib"]);
      expect(await downloads[0].blob.text()).toBe(
        "@misc{notag, title = {Untagged one}, year = {2021}}\n",
      );
    });
  });

  describe("copying in another app's .bib", () => {
    afterEach(() => vi.restoreAllMocks());

    // One already held, one whose key is taken, one never closed and one new.
    const PASTED = `@article{einstein1905, title = {On the electrodynamics of moving bodies}, author = {Einstein, A.}, year = {1905}, doi = {10.1002/ANDP.19053221004}}
@book{notag, title = {Literate programming}, author = {Knuth, Donald E.}, year = {1984}}
@misc{broken, title = {Never closed,
@misc{fresh, title = {Fresh}, author = {New, Ann}, year = {2024}}
`;

    it("copies pasted BibTeX in, listing what it skips and why, then selects what it added", async () => {
      const user = userEvent.setup();
      const { dir } = renderApp();
      await screen.findByText("Untagged one");
      await user.click(screen.getByRole("button", { name: "Add reference" }));
      await user.click(screen.getByRole("tab", { name: "BibTeX" }));
      await user.click(screen.getByLabelText("Or paste BibTeX"));
      await user.paste(PASTED);
      await user.click(screen.getByRole("button", { name: "Check entries" }));

      expect(await screen.findByText("Duplicate")).toHaveAttribute(
        "title",
        "DOI 10.1002/andp.19053221004 already present",
      );
      expect(
        screen.getByText("As @notag-a · Literate programming"),
      ).toBeInTheDocument();
      expect(
        screen.getByText("Line 3: Its braces don't match."),
      ).toBeInTheDocument();
      await user.click(
        screen.getByRole("button", { name: "Add 2 references" }),
      );

      const summary =
        "Added 2 references; 1 under a new key; skipped 1 duplicate; 1 couldn't be read.";
      expect(await screen.findByText(summary)).toBeInTheDocument();
      expect(
        within(screen.getByRole("dialog")).getAllByText("Added"),
      ).toHaveLength(2);
      const text = await dir.text("library.bib");
      expect(text).toContain("@book{notag-a,");
      expect(text).toContain("@misc{fresh,");
      await user.click(screen.getByRole("button", { name: "Close" }));
      expect(
        await screen.findByText("2 references selected"),
      ).toBeInTheDocument();
      expect(screen.getByText(summary)).toBeInTheDocument();
      expect(
        screen.getByText(/^One reference was added under a new citation key/),
      ).toBeInTheDocument();
    });

    it("dropping a .bib opens it to copy its references in, not as a file to attach, and says the files it linked weren't copied", async () => {
      const user = userEvent.setup();
      const { dir } = renderApp();
      await screen.findByText("Untagged one");
      fireEvent.drop(screen.getByRole("listbox", { name: "References" }), {
        dataTransfer: {
          files: [
            new File(
              [
                "@article{zotero_paper,\n\ttitle = {From Zotero},\n\tfile = {Full Text PDF:/home/jack/Zotero/storage/X/paper.pdf:application/pdf},\n}\n",
              ],
              "My Library.bib",
            ),
          ],
        },
      });

      expect(screen.getByRole("tab", { name: "BibTeX" })).toHaveAttribute(
        "aria-selected",
        "true",
      );
      await user.click(
        await screen.findByRole("button", { name: "Add 1 reference" }),
      );
      expect(
        await screen.findByText("Added 1 reference; 1 without its file."),
      ).toBeInTheDocument();
      expect(screen.getByText("Added without its file")).toBeInTheDocument();
      expect(await dir.text("library.bib")).not.toContain("Zotero/storage");
      await user.click(screen.getByRole("button", { name: "Close" }));
      expect(
        await screen.findByText(/^Files the other app kept can't be reached/),
      ).toBeInTheDocument();
    });

    it("reads a .bib picked with Choose a .bib file…", async () => {
      const accepted: string[] = [];
      vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(
        function (this: HTMLInputElement) {
          accepted.push(this.accept);
          Object.defineProperty(this, "files", {
            value: [new File([PASTED], "export.bib")],
          });
          this.dispatchEvent(new Event("change"));
        },
      );
      const user = userEvent.setup();
      renderApp();
      await screen.findByText("Untagged one");
      await user.click(screen.getByRole("button", { name: "Add reference" }));
      await user.click(screen.getByRole("tab", { name: "BibTeX" }));
      await user.click(
        screen.getByRole("button", { name: "Choose a .bib file…" }),
      );

      expect(
        await screen.findByRole("button", { name: "Add 2 references" }),
      ).toBeInTheDocument();
      expect(accepted).toEqual([".bib"]);
    });
  });

  describe("a file attached to a reference added by DOI or by hand", () => {
    afterEach(() => {
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    });

    /** Answers the file picker with `file`, as pickLocalFile's hidden input would. */
    function pickFile(file: File) {
      vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(
        function (this: HTMLInputElement) {
          Object.defineProperty(this, "files", { value: [file] });
          this.dispatchEvent(new Event("change"));
        },
      );
    }

    it("the Manual tab saves it with the reference, whatever its type", async () => {
      const confirmImport = vi.spyOn(Library.prototype, "confirmImport");
      const user = userEvent.setup();
      const { dir } = renderApp();
      await screen.findByText("Untagged one");
      await user.click(screen.getByRole("button", { name: "Add reference" }));
      await user.click(screen.getByRole("tab", { name: "Manual" }));
      await user.type(screen.getByLabelText("Title"), "Field notes");
      const notes = new File(["my own notes"], "notes.txt", {
        type: "text/plain",
      });
      pickFile(notes);
      await user.click(screen.getByRole("button", { name: "Attach a file…" }));

      expect(screen.getByText("notes.txt")).toBeInTheDocument();
      expect(screen.getByText("12 bytes")).toBeInTheDocument();
      const add = screen.getByRole("button", { name: "Add to library" });
      await waitFor(() => expect(add).toBeEnabled());
      await user.click(add);

      expect(await screen.findByText(/^Added @/)).toBeInTheDocument();
      expect(confirmImport).toHaveBeenCalledWith(
        expect.objectContaining({ title: "Field notes" }),
        notes,
      );
      const { citekey, filename } = await confirmImport.mock.results[0].value;
      expect(filename).toBe(`files/${citekey}.txt`);
      expect(await dir.dirs.get("files")!.text(`${citekey}.txt`)).toBe(
        "my own notes",
      );
      expect(await dir.text("library.bib")).toContain(`file = {${filename}}`);
    });

    it("a copy of a file already in the library is a duplicate, and Add waits for its removal", async () => {
      const dir = new MemoryDirectoryHandle();
      dir.put("library.bib", LIBRARY);
      const files = (await dir.getDirectoryHandle("files", {
        create: true,
      })) as MemoryDirectoryHandle;
      files.put("einstein1905.pdf", "%PDF-1.4 relativity");
      render(
        <ReferenceManager store={new FsaBibStore(dir)} onOpen={() => {}} />,
      );
      const user = userEvent.setup();
      await screen.findByText("Untagged one");
      await user.click(screen.getByRole("button", { name: "Add reference" }));
      await user.click(screen.getByRole("tab", { name: "Manual" }));
      await user.type(screen.getByLabelText("Title"), "A new title");
      pickFile(
        new File(["%PDF-1.4 relativity"], "download.pdf", {
          type: "application/pdf",
        }),
      );
      await user.click(screen.getByRole("button", { name: "Attach a file…" }));

      expect(
        await screen.findByText(
          "Looks like a duplicate: identical to the file already in the library as einstein1905.pdf.",
        ),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: "View existing entry" }),
      ).toBeInTheDocument();
      const add = screen.getByRole("button", { name: "Add to library" });
      expect(add).toBeDisabled();

      await user.click(screen.getByRole("button", { name: "Remove" }));
      expect(screen.queryByText(/Looks like a duplicate/)).toBeNull();
      expect(add).toBeEnabled();
      expect(
        screen.getByRole("button", { name: "Attach a file…" }),
      ).toBeInTheDocument();
    });

    it("the DOI tab links the article to download it from, and saves the file attached", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn(
          async () =>
            new Response(
              "@article{Doe_2020, title={Found by its DOI}, author={Doe, Jane}, " +
                "journal={Journal of Tests}, year={2020}, DOI={10.1000/abc;def}}",
            ),
        ),
      );
      const confirmImport = vi.spyOn(Library.prototype, "confirmImport");
      const user = userEvent.setup();
      const { dir } = renderApp();
      await screen.findByText("Untagged one");
      await user.click(screen.getByRole("button", { name: "Add reference" }));
      await user.click(screen.getByRole("tab", { name: "By DOI" }));
      await user.type(screen.getByLabelText("DOI"), "10.1000/abc;def{Enter}");

      const link = await screen.findByRole("link", {
        name: "Open the article",
      });
      expect(link).toHaveAttribute("href", "https://doi.org/10.1000/abc%3Bdef");
      expect(link).toHaveAttribute("target", "_blank");
      expect(link).toHaveAttribute("rel", "noopener noreferrer");
      expect(
        screen.getByText("Download its PDF there, then attach it here."),
      ).toBeInTheDocument();

      const pdf = new File(["%PDF-1.4 found"], "article.pdf", {
        type: "application/pdf",
      });
      pickFile(pdf);
      await user.click(screen.getByRole("button", { name: "Attach a file…" }));
      const add = screen.getByRole("button", { name: "Add to library" });
      await waitFor(() => expect(add).toBeEnabled());
      await user.click(add);

      expect(await screen.findByText(/^Added @/)).toBeInTheDocument();
      expect(confirmImport).toHaveBeenCalledWith(
        expect.objectContaining({ doi: "10.1000/abc;def" }),
        pdf,
      );
      // Saved, then named author-year-title as every file here is (see syncFileNames).
      const { filename } = await confirmImport.mock.results[0].value;
      expect(filename).toBe("Doe-2020-Found-by-its-DOI.pdf");
      expect(await dir.dirs.get("files")!.text(filename)).toBe(
        "%PDF-1.4 found",
      );
    });
  });

  describe("the list's right-click menu", () => {
    afterEach(() => {
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    });

    const FILED = `@misc{a, title = {Alpha}, file = {files/a.pdf}}
@misc{b, title = {Bravo}, file = {files/b.pdf}}
@misc{c, title = {Charlie}}
`;

    /** A library of FILED, with a.pdf and b.pdf in files/, counting its writes to library.bib: a transaction that changed it, not the read-only one each file deletion runs. */
    async function renderFiled() {
      const dir = new MemoryDirectoryHandle();
      dir.put("library.bib", FILED);
      const files = (await dir.getDirectoryHandle("files", {
        create: true,
      })) as MemoryDirectoryHandle;
      files.put("a.pdf", "%PDF a");
      files.put("b.pdf", "%PDF b");
      const store = new FsaBibStore(dir);
      const writes = { count: 0 };
      const transact = store.transact.bind(store);
      store.transact = (async (...args: Parameters<typeof transact>) => {
        const out = await transact(...args);
        if (out.changed) writes.count += 1;
        return out;
      }) as typeof store.transact;
      render(<ReferenceManager store={store} onOpen={() => {}} />);
      await screen.findByText("Alpha");
      return { dir, files, writes };
    }

    it("right-clicking a row selects it alone and opens its actions there", async () => {
      const user = userEvent.setup();
      renderApp();
      const einstein = await screen.findByRole("option", {
        name: /Elektrodynamik/,
      });
      const notag = screen.getByRole("option", { name: /Untagged one/ });
      await user.click(notag);

      fireEvent.contextMenu(einstein);
      expect(einstein).toHaveAttribute("aria-selected", "true");
      expect(notag).toHaveAttribute("aria-selected", "false");
      expect(
        screen.getByRole("complementary", { name: "Details for einstein1905" }),
      ).toBeInTheDocument();
      const menu = screen.getByRole("menu", {
        name: "Actions for @einstein1905",
      });
      expect(
        within(menu)
          .getAllByRole("menuitem")
          .map((item) => item.textContent),
      ).toEqual([
        "Open file",
        "Copy as",
        "Export .bib",
        "Attach a file…",
        "Refresh from DOI",
        "Delete…",
      ]);
      expect(
        within(menu).getByRole("menuitem", { name: "Open file" }),
      ).toHaveFocus();
    });

    it("a right-click inside a multi-selection keeps all of it, and the menu acts on every reference", async () => {
      const user = userEvent.setup();
      await renderFiled();
      const alpha = screen.getByRole("option", { name: /Alpha/ });
      const bravo = screen.getByRole("option", { name: /Bravo/ });
      const charlie = screen.getByRole("option", { name: /Charlie/ });
      await user.click(alpha);
      fireEvent.click(bravo, { ctrlKey: true });

      fireEvent.contextMenu(bravo);
      expect(alpha).toHaveAttribute("aria-selected", "true");
      expect(bravo).toHaveAttribute("aria-selected", "true");
      const menu = screen.getByRole("menu", {
        name: "Actions for 2 references",
      });
      expect(
        within(menu)
          .getAllByRole("menuitem")
          .map((item) => item.textContent),
      ).toEqual(["Copy as", "Export .bib", "Delete 2 references…"]);

      // A row outside the selection replaces it, as a plain click would.
      await user.keyboard("{Escape}");
      fireEvent.contextMenu(charlie);
      expect(charlie).toHaveAttribute("aria-selected", "true");
      expect(alpha).toHaveAttribute("aria-selected", "false");
      expect(bravo).toHaveAttribute("aria-selected", "false");
      expect(
        screen.getByRole("menu", { name: "Actions for @c" }),
      ).toBeInTheDocument();
    });

    it("Copy as opens beside the menu on hover, and BibTeX copies the reference exactly as library.bib has it", async () => {
      const user = userEvent.setup();
      renderApp();
      fireEvent.contextMenu(
        await screen.findByRole("option", { name: /Untagged one/ }),
      );
      const copyAs = screen.getByRole("menuitem", { name: "Copy as" });
      await user.hover(copyAs);
      expect(copyAs).toHaveAttribute("aria-expanded", "true");
      const submenu = screen.getByRole("menu", { name: "Copy as" });
      // Exactly the detail panel's Copy menu: BibTeX, then every style.
      expect(
        within(submenu)
          .getAllByRole("menuitem")
          .map((item) => item.textContent),
      ).toEqual(["BibTeX", ...CITATION_STYLES.map((style) => style.label)]);
      await user.click(
        within(submenu).getByRole("menuitem", { name: "BibTeX" }),
      );

      expect(
        await screen.findByText("Copied @notag as BibTeX."),
      ).toBeInTheDocument();
      expect(await navigator.clipboard.readText()).toBe(
        "@misc{notag, title = {Untagged one}, year = {2021}}\n",
      );
      expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    });

    it("Export .bib downloads every selected reference", async () => {
      const downloads: { name: string; blob: Blob }[] = [];
      let blob: Blob | null = null;
      vi.stubGlobal(
        "URL",
        Object.assign(class extends URL {}, {
          createObjectURL: (b: Blob) => {
            blob = b;
            return "blob:export";
          },
          revokeObjectURL: () => {},
        }),
      );
      vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(
        function (this: HTMLAnchorElement) {
          if (blob) downloads.push({ name: this.download, blob });
        },
      );
      const user = userEvent.setup();
      renderApp();
      const einstein = await screen.findByRole("option", {
        name: /Elektrodynamik/,
      });
      await user.click(einstein);
      fireEvent.click(screen.getByRole("option", { name: /Untagged one/ }), {
        ctrlKey: true,
      });
      fireEvent.contextMenu(einstein);
      await user.click(screen.getByRole("menuitem", { name: "Export .bib" }));

      expect(downloads.map((d) => d.name)).toEqual(["references.bib"]);
      expect(await downloads[0].blob.text()).toBe(
        `${LIBRARY.slice(0, LIBRARY.indexOf("\n\n@misc"))}\n\n@misc{notag, title = {Untagged one}, year = {2021}}\n`,
      );
    });

    it("Delete asks once for several references, removes them in one write and keeps their files", async () => {
      const user = userEvent.setup();
      const { dir, files, writes } = await renderFiled();
      await user.click(screen.getByRole("option", { name: /Alpha/ }));
      fireEvent.click(screen.getByRole("option", { name: /Bravo/ }), {
        ctrlKey: true,
      });
      fireEvent.contextMenu(screen.getByRole("option", { name: /Bravo/ }));
      await user.click(
        screen.getByRole("menuitem", { name: "Delete 2 references…" }),
      );

      const dialog = screen.getByRole("dialog", {
        name: "Delete 2 references?",
      });
      expect(
        within(dialog).getByText(
          "This removes them from your library permanently. This cannot be undone.",
        ),
      ).toBeInTheDocument();
      expect(
        within(dialog)
          .getAllByRole("button")
          .map((button) => button.textContent),
      ).toEqual(["Cancel", "Delete entries only", "Delete entries and files"]);
      expect(
        within(dialog).getByRole("button", { name: "Cancel" }),
      ).toHaveFocus();
      await user.click(
        within(dialog).getByRole("button", { name: "Delete entries only" }),
      );

      expect(
        await screen.findByText("Deleted 2 references."),
      ).toBeInTheDocument();
      expect(await dir.text("library.bib")).toBe(
        "@misc{c, title = {Charlie}}\n",
      );
      expect(writes.count).toBe(1);
      expect(await files.text("a.pdf")).toBe("%PDF a");
      expect(await files.text("b.pdf")).toBe("%PDF b");
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(
        screen.getByText("Select a reference to see its details."),
      ).toBeInTheDocument();
    });

    it("Delete entries and files deletes the files too, still in one write", async () => {
      const user = userEvent.setup();
      const { dir, files, writes } = await renderFiled();
      await user.click(screen.getByRole("option", { name: /Alpha/ }));
      fireEvent.click(screen.getByRole("option", { name: /Bravo/ }), {
        ctrlKey: true,
      });
      fireEvent.contextMenu(screen.getByRole("option", { name: /Alpha/ }));
      await user.click(
        screen.getByRole("menuitem", { name: "Delete 2 references…" }),
      );
      await user.click(
        screen.getByRole("button", { name: "Delete entries and files" }),
      );

      expect(
        await screen.findByText("Deleted 2 references."),
      ).toBeInTheDocument();
      expect(await dir.text("library.bib")).toBe(
        "@misc{c, title = {Charlie}}\n",
      );
      expect(writes.count).toBe(1);
      expect(await files.text("a.pdf")).toBeNull();
      expect(await files.text("b.pdf")).toBeNull();
    });

    it("the several-references panel has a Delete too, with the same confirmation", async () => {
      const user = userEvent.setup();
      const { dir } = await renderFiled();
      await user.click(screen.getByRole("option", { name: /Bravo/ }));
      fireEvent.click(screen.getByRole("option", { name: /Charlie/ }), {
        ctrlKey: true,
      });
      await screen.findByText("2 references selected");
      await user.click(
        within(screen.getByRole("complementary")).getByRole("button", {
          name: "Delete",
        }),
      );

      const dialog = screen.getByRole("dialog", {
        name: "Delete 2 references?",
      });
      await user.click(
        within(dialog).getByRole("button", { name: "Delete entries only" }),
      );
      expect(
        await screen.findByText("Deleted 2 references."),
      ).toBeInTheDocument();
      expect(await dir.text("library.bib")).toBe(
        "@misc{a, title = {Alpha}, file = {files/a.pdf}}\n",
      );
    });

    it("Escape closes the menu and gives focus back to its row, as does a press outside it", async () => {
      const user = userEvent.setup();
      renderApp();
      const row = await screen.findByRole("option", { name: /Untagged one/ });
      fireEvent.contextMenu(row);
      expect(screen.getByRole("menu")).toBeInTheDocument();
      await user.keyboard("{Escape}");
      expect(screen.queryByRole("menu")).not.toBeInTheDocument();
      expect(row).toHaveFocus();

      fireEvent.contextMenu(row);
      await user.click(
        screen.getByRole("textbox", { name: "Search references" }),
      );
      expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    });

    it("opens from the keyboard on its row, and Copy as opens and closes with the arrow keys", async () => {
      const user = userEvent.setup();
      renderApp();
      const row = await screen.findByRole("option", { name: /Untagged one/ });
      row.focus();
      await user.keyboard("{Shift>}{F10}{/Shift}");

      expect(row).toHaveAttribute("aria-selected", "true");
      const menu = screen.getByRole("menu", { name: "Actions for @notag" });
      // No file to open and no DOI to refresh from: Open file is skipped, and Refresh isn't offered.
      expect(
        within(menu).getByRole("menuitem", { name: "Open file" }),
      ).toBeDisabled();
      expect(
        within(menu).queryByRole("menuitem", { name: "Refresh from DOI" }),
      ).not.toBeInTheDocument();
      const copyAs = within(menu).getByRole("menuitem", { name: "Copy as" });
      expect(copyAs).toHaveFocus();

      await user.keyboard("{ArrowRight}");
      const submenu = screen.getByRole("menu", { name: "Copy as" });
      expect(
        within(submenu).getByRole("menuitem", { name: "BibTeX" }),
      ).toHaveFocus();
      await user.keyboard("{ArrowDown}");
      expect(
        within(submenu).getByRole("menuitem", { name: "AMA (numeric)" }),
      ).toHaveFocus();
      await user.keyboard("{ArrowLeft}");
      expect(
        screen.queryByRole("menu", { name: "Copy as" }),
      ).not.toBeInTheDocument();
      expect(copyAs).toHaveFocus();

      await user.keyboard("{ArrowUp}");
      expect(
        within(menu).getByRole("menuitem", { name: "Delete…" }),
      ).toHaveFocus();
      await user.keyboard("{Escape}");
      expect(screen.queryByRole("menu")).not.toBeInTheDocument();
      expect(row).toHaveFocus();
    });
  });

  describe("the DOI", () => {
    afterEach(() => vi.unstubAllGlobals());

    it("can be added to an entry that has none, which then refreshes from it", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn(
          async () =>
            new Response(
              "@article{Doe_2020, title={Found by its DOI}, author={Doe, Jane}, " +
                "journal={Journal of Tests}, year={2020}, DOI={10.1000/xyz123}}",
            ),
        ),
      );
      const user = userEvent.setup();
      const { dir } = renderApp();
      await user.click(await screen.findByText("Untagged one"));
      await user.type(screen.getByLabelText("DOI"), "10.1000/xyz123{Enter}");

      expect(
        await screen.findByRole("link", { name: "Open DOI" }),
      ).toHaveAttribute("href", "https://doi.org/10.1000/xyz123");
      expect(
        await screen.findByDisplayValue("Found by its DOI"),
      ).toBeInTheDocument();
      const text = await dir.text("library.bib");
      expect(text).toContain("doi = {10.1000/xyz123}");
      // The registrar's type replaces the placeholder, but the key stays.
      expect(text).toContain("@article{notag,");
    });

    it("refuses one another entry already has, naming it", async () => {
      const fetchSpy = vi.fn();
      vi.stubGlobal("fetch", fetchSpy);
      const user = userEvent.setup();
      const { dir } = renderApp();
      await user.click(await screen.findByText("Untagged one"));
      await user.type(
        screen.getByLabelText("DOI"),
        "https://doi.org/10.1002/andp.19053221004{Enter}",
      );

      expect(
        await screen.findByText("@einstein1905 already has this DOI."),
      ).toBeInTheDocument();
      expect(await dir.text("library.bib")).toBe(LIBRARY);
      expect(fetchSpy).not.toHaveBeenCalled();
    });
  });
});

describe("a clip from the bookmarklet", () => {
  it("adds the PDF to the reference already in the library with the page's DOI", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("", { status: 404 })),
    );
    const user = userEvent.setup();
    const dir = new MemoryDirectoryHandle();
    dir.put(
      "library.bib",
      "@article{smith2020, author = {Smith, John}, title = {Bridges}, year = {2020}, doi = {10.1234/abc}}\n",
    );
    const pdf = new File(["%PDF-1.4 bytes"], "abc.pdf", {
      type: "application/pdf",
    });
    const onClipAdded = vi.fn();
    render(
      <ReferenceManager
        store={new FsaBibStore(dir)}
        onOpen={() => {}}
        clip={{
          clip: {
            url: "https://www.tandfonline.com/doi/pdf/10.1234/abc",
            title: null,
            doi: null,
            authors: [],
            date: null,
            journal: null,
            isPdf: true,
            pdfNote: null,
          },
          pdf,
        }}
        onClipAdded={onClipAdded}
      />,
    );
    await user.click(
      await screen.findByRole("button", { name: "Add this PDF to @smith2020" }),
    );
    expect(
      await screen.findByText("Added the PDF to @smith2020."),
    ).toBeInTheDocument();
    expect(await dir.text("library.bib")).toContain(
      "file = {files/Smith-2020-Bridges.pdf}",
    );
    expect(onClipAdded).toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});

describe("the bookmarklet's tab", () => {
  it("shows only Add a reference, not the library behind it, and offers the library after a cancel", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("", { status: 404 })),
    );
    const user = userEvent.setup();
    const dir = new MemoryDirectoryHandle();
    dir.put("library.bib", "@misc{old, title = {Already here}}\n");
    render(
      <ReferenceManager
        store={new FsaBibStore(dir)}
        onOpen={() => {}}
        clipOnly
        clip={{
          clip: {
            url: "https://journal.example/articles/42",
            title: "Deep learning for bridges",
            doi: null,
            authors: ["Smith, John"],
            date: "2021",
            journal: null,
            isPdf: false,
            pdfNote: null,
          },
          pdf: null,
        }}
      />,
    );
    expect(
      await screen.findByRole("dialog", { name: "Add from journal.example" }),
    ).toBeInTheDocument();
    expect(screen.queryByText("Already here")).toBeNull();
    expect(screen.queryByRole("button", { name: "Add reference" })).toBeNull();

    expect(await screen.findByLabelText("Title")).toHaveValue(
      "Deep learning for bridges",
    );
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(await screen.findByText("Nothing was added.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Show the library" }));
    expect(await screen.findByText("Already here")).toBeInTheDocument();
    vi.unstubAllGlobals();
  });
});
