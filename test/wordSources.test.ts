import { describe, expect, it } from "vitest";
import { parseBib } from "../src/lib/bibcore";
import { toWordSources } from "../src/lib/wordSources";

const BIB = `@article{smith2021deep,
  author = {Smith, John Adam and Jane Doe and {World Health Organization}},
  title = {Deep {L}earning \\& Things},
  journal = {Journal of Tests},
  year = {2021}, volume = {12}, number = {3}, pages = {10--20},
  doi = {10.1000/xyz123},
}
@book{who2020, author = {{World Health Organization}}, title = {Report <1>}, publisher = {WHO}, address = {Geneva}, year = {2020}}
@inproceedings{conf, author = {van der Berg, Anna}, title = {A Talk}, booktitle = {Proc. of Things}, date = {2019-06-02}}
@misc{web, title = {A Page}, url = {https://example.org/a?b=1&c=2}}
`;

describe("toWordSources", () => {
  const xml = toWordSources(parseBib(BIB).entries);
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  const ns =
    "http://schemas.openxmlformats.org/officeDocument/2006/bibliography";
  const sources = [...doc.getElementsByTagNameNS(ns, "Source")];
  const field = (source: Element, name: string) =>
    source.getElementsByTagNameNS(ns, name)[0]?.textContent ?? null;

  it("is well-formed XML with one source per entry, tagged by citation key", () => {
    expect(doc.getElementsByTagName("parsererror")).toHaveLength(0);
    expect(sources.map((s) => field(s, "Tag"))).toEqual([
      "smith2021deep",
      "who2020",
      "conf",
      "web",
    ]);
  });

  it("maps types and fields to Word's", () => {
    const [article, book, conf, web] = sources;
    expect(field(article, "SourceType")).toBe("JournalArticle");
    expect(field(article, "Title")).toBe("Deep Learning & Things");
    expect(field(article, "JournalName")).toBe("Journal of Tests");
    expect(field(article, "Issue")).toBe("3");
    expect(field(article, "Pages")).toBe("10–20");
    expect(field(article, "DOI")).toBe("10.1000/xyz123");
    expect(field(book, "SourceType")).toBe("Book");
    expect(field(book, "Title")).toBe("Report <1>");
    expect(field(book, "City")).toBe("Geneva");
    expect(field(conf, "SourceType")).toBe("ConferenceProceedings");
    expect(field(conf, "ConferenceName")).toBe("Proc. of Things");
    expect(field(conf, "Year")).toBe("2019");
    expect(field(conf, "Month")).toBe("6");
    expect(field(web, "SourceType")).toBe("DocumentFromInternetSite");
    expect(field(web, "URL")).toBe("https://example.org/a?b=1&c=2");
  });

  it("splits people into surname, first and middle names, and keeps an organisation whole", () => {
    const [article, book, conf] = sources;
    const people = [...article.getElementsByTagNameNS(ns, "Person")].map(
      (p) => [field(p, "Last"), field(p, "First"), field(p, "Middle")],
    );
    expect(people).toEqual([
      ["Smith", "John", "Adam"],
      ["Doe", "Jane", null],
      ["World Health Organization", null, null],
    ]);
    expect(field(book, "Corporate")).toBe("World Health Organization");
    expect(field(conf, "Last")).toBe("van der Berg");
  });

  it("gives each source the same GUID every time", () => {
    const again = toWordSources(parseBib(BIB).entries);
    expect(again).toBe(xml);
    const guids = sources.map((s) => field(s, "Guid"));
    expect(new Set(guids).size).toBe(4);
    expect(guids[0]).toMatch(/^\{[0-9A-F]{8}(-[0-9A-F]{4}){3}-[0-9A-F]{12}\}$/);
  });
});
