import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { EditFieldsForm } from "../src/components/EditFieldsForm";
import type { EntryMeta } from "../src/lib/bibcore";

const BASE: EntryMeta = {
  citekey: "smith2024",
  type: "article",
  title: "A Title",
  year: "2024",
};

describe("EditFieldsForm", () => {
  it("shows the always-shown fields plus any the record already carries, but not blank optional ones", () => {
    render(
      <EditFieldsForm base={BASE} deriveCitekey={false} onChange={() => {}} />,
    );
    expect(screen.getByLabelText("Title")).toBeInTheDocument();
    expect(screen.getByLabelText("Author")).toBeInTheDocument(); // always shown, even though blank
    expect(screen.getByLabelText("Year")).toHaveValue("2024");
    expect(screen.getByLabelText("DOI")).toBeInTheDocument(); // an acronym's label is in capitals
    expect(screen.queryByLabelText("ISBN")).not.toBeInTheDocument(); // not carried, not always-shown
  });

  it("reports the edited value and refuses an out-of-range year", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <EditFieldsForm base={BASE} deriveCitekey={false} onChange={onChange} />,
    );

    const year = screen.getByLabelText("Year");
    await user.clear(year);
    await user.type(year, "1300");
    const last = onChange.mock.calls.at(-1)?.[0];
    expect(last.errors[0]).toMatch(/between/);
    expect(last.meta).toBeNull();
  });

  it("derives a citekey from author/year/title when asked to, and not otherwise", async () => {
    const user = userEvent.setup();
    let latest: { meta: EntryMeta | null } = { meta: null };
    render(
      <EditFieldsForm
        base={{ citekey: "", type: "article" }}
        deriveCitekey={true}
        onChange={(r) => (latest = r)}
      />,
    );
    await user.type(
      screen.getByLabelText("Title"),
      "Attention Is All You Need",
    );
    await user.type(screen.getByLabelText("Author"), "Vaswani, Ashish");
    await user.type(screen.getByLabelText("Year"), "2017");
    expect(latest.meta?.citekey).toBe("vaswani2017attention");
  });

  it("a field typed into the add-a-field box becomes an editable row", async () => {
    const user = userEvent.setup();
    render(
      <EditFieldsForm base={BASE} deriveCitekey={false} onChange={() => {}} />,
    );
    await user.type(screen.getByLabelText("Add a field"), "publisher");
    await user.click(screen.getByRole("button", { name: "Add" }));
    expect(screen.getByLabelText("Publisher")).toBeInTheDocument();
  });

  it("shows an example for the author field, and how it reads what's typed", async () => {
    const user = userEvent.setup();
    render(
      <EditFieldsForm base={BASE} deriveCitekey={false} onChange={() => {}} />,
    );
    // getByLabelText("Author") above already proves this sits outside the <label>: were it nested inside, the label's accessible name would no longer be exactly "Author".
    expect(screen.getByText("e.g. Smith, John; Doe, Jane")).toBeInTheDocument();

    await user.type(screen.getByLabelText("Author"), "Doe, Jane; Roe, Richard");
    expect(screen.getByText("2 people: Doe, Roe")).toBeInTheDocument();

    await user.clear(screen.getByLabelText("Author"));
    await user.type(screen.getByLabelText("Author"), "Jane Doe, Richard Roe");
    expect(screen.getByText("2 people: Doe, Roe")).toBeInTheDocument();
  });

  it("lists the fields in the detail panel's order, type first, and keeps a type from outside the list", () => {
    render(
      <EditFieldsForm
        base={{ ...BASE, type: "standard", journal: "Standards" }}
        deriveCitekey={false}
        onChange={() => {}}
      />,
    );
    expect(
      [...document.querySelectorAll(".rm-field-row > .field-label")].map(
        (name) => name.textContent,
      ),
    ).toEqual([
      "Type",
      "Title",
      "Author",
      "Journal",
      "Year",
      "DOI",
      "Add a field",
    ]);
    expect(screen.getByLabelText("Type")).toHaveValue("standard");
    expect(
      screen.queryByRole("option", { name: "Choose…" }),
    ).not.toBeInTheDocument();
  });

  // The importer popup's meta-edit test lists the same record in the same order.
  it("puts a journal article's fields in the detail panel's order, with DOI after the record's own fields", () => {
    render(
      <EditFieldsForm
        base={{
          ...BASE,
          doi: "10.1002/andp.19053221004",
          issn: "0003-3804",
          journal: "Annalen der Physik",
          mynote: "read twice",
          number: "10",
          pages: "891--921",
          publisher: "Wiley",
          volume: "322",
        }}
        deriveCitekey={false}
        onChange={() => {}}
      />,
    );
    expect(
      [...document.querySelectorAll(".rm-field-row > .field-label")].map(
        (name) => name.textContent,
      ),
    ).toEqual([
      "Type",
      "Title",
      "Author",
      "Journal",
      "Year",
      "Publisher",
      "Volume",
      "Number",
      "Pages",
      "ISSN",
      "Mynote",
      "DOI",
      "Add a field",
    ]);
  });

  it("suggests fields to add by their rows' names, and adds one picked that way", async () => {
    const user = userEvent.setup();
    render(
      <EditFieldsForm base={BASE} deriveCitekey={false} onChange={() => {}} />,
    );
    const list = screen.getByLabelText("Add a field").getAttribute("list")!;
    const suggestions = [
      ...document.getElementById(list)!.querySelectorAll("option"),
    ].map((option) => option.getAttribute("value"));
    expect(suggestions).toContain("Publisher");
    expect(suggestions).toContain("ISBN");

    await user.type(screen.getByLabelText("Add a field"), "Publisher");
    await user.click(screen.getByRole("button", { name: "Add" }));
    expect(screen.getByLabelText("Publisher")).toHaveValue("");
  });

  it("keeps a long field to one line of text: Enter adds no line break", async () => {
    const user = userEvent.setup();
    render(
      <EditFieldsForm base={BASE} deriveCitekey={false} onChange={() => {}} />,
    );
    const title = screen.getByLabelText("Title");
    await user.clear(title);
    await user.type(title, "First{Enter}Second");
    expect(title).toHaveValue("FirstSecond");
  });

  it("refuses a field this project may not write, and adds nothing", async () => {
    const user = userEvent.setup();
    render(
      <EditFieldsForm base={BASE} deriveCitekey={false} onChange={() => {}} />,
    );
    await user.type(screen.getByLabelText("Add a field"), "crossref");
    await user.click(screen.getByRole("button", { name: "Add" }));
    expect(
      screen.getByText(/not a field this editor can write/),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText("Crossref")).not.toBeInTheDocument();
  });
});
