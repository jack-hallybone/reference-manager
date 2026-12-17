import { describe, expect, it } from "vitest";
import { parseBib } from "../src/lib/bibcore";
import { toReferenceEntry } from "../src/lib/entry";
import { computeFileIssues } from "../src/lib/integrity";
import { buildTagTree, untaggedCount } from "../src/lib/tags";
import { matchesSearch, matchesSelection } from "../src/lib/selection";

function entry(bibtex: string) {
  return toReferenceEntry(parseBib(bibtex).entries[0]);
}

describe("computeFileIssues", () => {
  it("is quiet when every file is referenced and every reference exists", () => {
    const bib = "@misc{k, title={T}, file={files/k.pdf}}";
    expect(computeFileIssues([entry(bib)], ["k.pdf"], bib)).toEqual([]);
  });

  it("flags a missing file by citekey and an unlinked file by name", () => {
    const bib = "@misc{k, title={T}, file={files/k.pdf}}";
    const issues = computeFileIssues([entry(bib)], ["orphan.pdf"], bib);
    expect(issues).toContainEqual({
      kind: "missing-file",
      citekey: "k",
      file: "k.pdf",
    });
    expect(issues).toContainEqual({
      kind: "unlinked-file",
      file: "orphan.pdf",
    });
  });

  it("never flags an entry with no file at all", () => {
    const bib = "@misc{k, title={T}}";
    expect(computeFileIssues([entry(bib)], [], bib)).toEqual([]);
  });

  it("flags a missing second file even when the primary one is present", () => {
    const bib =
      "@misc{k, title={T}, file={:files/k.pdf:PDF;:files/k-data.csv:CSV}}";
    const issues = computeFileIssues([entry(bib)], ["k.pdf"], bib);
    expect(issues).toEqual([
      { kind: "missing-file", citekey: "k", file: "k-data.csv" },
    ]);
  });
});

describe("buildTagTree", () => {
  it("builds nested counts, including a parent implied by a child tag", () => {
    const a = entry("@misc{a, title={A}, keywords={phd/ch1}}");
    const b = entry("@misc{b, title={B}, keywords={phd/ch2, classics}}");
    const tree = buildTagTree([a, b]);
    const phd = tree.find((n) => n.path === "phd")!;
    expect(phd.count).toBe(2); // implied by both children, not tagged directly
    expect(phd.children.map((c) => c.path).sort()).toEqual([
      "phd/ch1",
      "phd/ch2",
    ]);
    expect(tree.find((n) => n.path === "classics")?.count).toBe(1);
  });

  it("shows a tag longer than any this app writes as one leaf, not a folder per level", () => {
    // Another tool's tag thousands of levels deep took seconds to split into folders, on every reload.
    const deep = Array.from({ length: 4000 }, () => "ab").join("/");
    const tree = buildTagTree([
      entry(`@misc{a, title={A}, keywords={${deep}, phd/ch1}}`),
    ]);
    expect(tree.find((n) => n.path === deep)).toEqual({
      name: deep,
      path: deep,
      count: 1,
      children: [],
    });
    expect(tree.find((n) => n.path === "ab")).toBeUndefined();
    expect(
      tree.find((n) => n.path === "phd")?.children.map((c) => c.path),
    ).toEqual(["phd/ch1"]);
  });

  it("counts untagged entries separately from the tree", () => {
    const tagged = entry("@misc{a, title={A}, keywords={x}}");
    const bare = entry("@misc{b, title={B}}");
    expect(untaggedCount([tagged, bare])).toBe(1);
  });
});

describe("selection and search", () => {
  const withTag = entry(
    "@misc{a, title={Attention}, author={Vaswani, A}, year={2017}, keywords={ml/nlp}}",
  );
  const bare = entry("@misc{b, title={Other}}");

  it("matches a tag selection by prefix, including descendants", () => {
    expect(matchesSelection(withTag, { kind: "tag", paths: ["ml"] })).toBe(
      true,
    );
    expect(matchesSelection(withTag, { kind: "tag", paths: ["ml/nlp"] })).toBe(
      true,
    );
    expect(matchesSelection(withTag, { kind: "tag", paths: ["other"] })).toBe(
      false,
    );
  });

  it("matches untagged only when there are no tags", () => {
    expect(matchesSelection(bare, { kind: "untagged" })).toBe(true);
    expect(matchesSelection(withTag, { kind: "untagged" })).toBe(false);
  });

  it("a multi-tag selection is an AND: every selected tag (or a descendant of it) must be present", () => {
    const both = entry("@misc{c, title={Both}, keywords={ml/nlp, phd/ch1}}");
    expect(matchesSelection(both, { kind: "tag", paths: ["ml", "phd"] })).toBe(
      true,
    );
    // withTag carries ml/nlp but not phd/anything, so adding "phd" to the filter excludes it.
    expect(
      matchesSelection(withTag, { kind: "tag", paths: ["ml", "phd"] }),
    ).toBe(false);
  });

  it("searches citekey, title, author and year case-insensitively", () => {
    expect(matchesSearch(withTag, "vaswani")).toBe(true);
    expect(matchesSearch(withTag, "2017")).toBe(true);
    expect(matchesSearch(withTag, "nonexistent")).toBe(false);
    expect(matchesSearch(withTag, "  ")).toBe(true); // blank query matches everything
  });

  it("also searches the journal or proceedings, DOI, tags and note, decoded as the detail panel shows them", () => {
    const article = entry(
      '@article{k, title={T}, journal={Journal of M{\\"u}sic}, doi={10.1000/ABC}, keywords={phd/chapter2}, note={Read for the {\\&} review}}',
    );
    const paper = entry(
      "@inproceedings{p, title={T}, booktitle={Proceedings of NeurIPS}}",
    );
    expect(matchesSearch(article, "müsic")).toBe(true);
    expect(matchesSearch(article, "10.1000/abc")).toBe(true);
    expect(matchesSearch(article, "chapter2")).toBe(true);
    expect(matchesSearch(article, "for the & review")).toBe(true);
    expect(matchesSearch(paper, "neurips")).toBe(true);
    expect(matchesSearch(paper, "müsic")).toBe(false);
  });

  it("ignores accents on either side, so a name is found however it is typed", () => {
    const article = entry(
      String.raw`@article{k, author={Schr{\"o}dinger, Erwin and {\'O} S{\'u}illeabh{\'a}in, Tom{\'a}s}, title={Café society}}`,
    );
    expect(matchesSearch(article, "schrodinger")).toBe(true);
    expect(matchesSearch(article, "Schrödinger")).toBe(true);
    expect(matchesSearch(article, "suilleabhain")).toBe(true);
    expect(matchesSearch(article, "café")).toBe(true);
    expect(matchesSearch(article, "cafe")).toBe(true);
    expect(matchesSearch(article, "cafes")).toBe(false);
  });
});
