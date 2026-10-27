import { describe, expect, it } from "vitest";
import { sniffDoiFromPdf, titleFromFileName } from "../src/lib/doiSniff";

function fileOf(bytes: string): File {
  return new File([bytes], "test.pdf", { type: "application/pdf" });
}

describe("sniffDoiFromPdf", () => {
  it("finds a DOI left as plain ASCII in the file", async () => {
    const doi = await sniffDoiFromPdf(
      fileOf("%PDF-1.4\n<< /DOI (10.1002/andp.19053221004) >>\n%%EOF"),
    );
    expect(doi).toBe("10.1002/andp.19053221004");
  });

  it("strips trailing PDF syntax delimiters off the match", async () => {
    const doi = await sniffDoiFromPdf(
      fileOf("/DOI(10.1000/xyz123)/Title(Something)"),
    );
    expect(doi).toBe("10.1000/xyz123");
  });

  it("returns null when there is nothing to find", async () => {
    expect(
      await sniffDoiFromPdf(fileOf("%PDF-1.4 no identifiers here")),
    ).toBeNull();
  });

  it("checks the tail of a large file when the head has nothing", async () => {
    const head = "x".repeat(3 * 1024 * 1024); // over HEAD_BYTES
    const tail = "/DOI (10.5555/tail-doi)";
    expect(await sniffDoiFromPdf(fileOf(head + tail))).toBe("10.5555/tail-doi");
  });

  it("reads a DOI holding parentheses whole, in each place a PDF declares it", async () => {
    const lancet = "10.1016/S0140-6736(20)30183-5";
    const declared = [
      `<rdf:Description prism:doi="${lancet}"/>`,
      `<prism:doi>${lancet}</prism:doi>`,
      `<dc:identifier>doi:${lancet}</dc:identifier>`,
      "<< /doi (10.1016/S0140-6736\\(20\\)30183-5) >>",
      `<< /doi (${lancet}) >>`,
    ];
    for (const text of declared) {
      expect(await sniffDoiFromPdf(fileOf(`%PDF-1.7\n${text}\n%%EOF`))).toBe(
        lancet,
      );
    }
    expect(
      await sniffDoiFromPdf(
        fileOf("<< /DOI (10.1016/0022-2836(81)90087-5) >>"),
      ),
    ).toBe("10.1016/0022-2836(81)90087-5");
  });

  it("gives no DOI rather than one cut short where it goes on", async () => {
    const cut = [
      // Wiley's SICI DOIs, raw, as XML escapes them and percent-encoded.
      "<< /doi (10.1002/(SICI)1097-4636(199706)35:4<425::AID-JBM3>3.0.CO;2-K) >>",
      '<rdf:Description prism:doi="10.1002/(SICI)1097-4636(199706)35:4&lt;425::AID-JBM3&gt;3.0.CO;2-K"/>',
      "<prism:doi>10.1002/(SICI)1097-0258(19980430)17:8&#60;857::AID-SIM777&#62;3.0.CO;2-E</prism:doi>",
      "<prism:doi>10.1002/(SICI)1097-0258(19980430)17:8&#x3C;857::AID-SIM777&#x3E;3.0.CO;2-E</prism:doi>",
      "<prism:doi>https://doi.org/10.1002/(SICI)1097-4636(199706)35:4%3C425::AID-JBM3%3E3.0.CO;2-K</prism:doi>",
      // AMS and ESA.
      "<< /doi (10.1175/1520-0442(2003)016<4012:TSOTEM>2.0.CO;2) >>",
      "<< /doi (10.1890/0012-9658(2001)082[1179:LHTFAE]2.0.CO;2) >>",
      // The Lancet's, percent-encoded in a doi.org address, and with a line broken inside its parentheses.
      "<dc:identifier>https://doi.org/10.1016/S0140-6736%2820%2930183-5</dc:identifier>",
      "<< /doi (10.1016/S0140-6736(20\n)30183-5) >>",
    ];
    for (const text of cut) {
      expect(
        await sniffDoiFromPdf(fileOf(`%PDF-1.7\n${text}\n%%EOF`)),
      ).toBeNull();
    }
  });

  it("takes no DOI the PDF doesn't declare: a link's or its text's may be a cited paper's", async () => {
    for (const text of [
      "<< /URI (https://doi.org/10.1038/nature14539) >>",
      "BT (Smith J. A cited paper. doi:10.1038/nature14539) Tj ET",
      "https://journals.example/doi/10.1038/nature14539",
    ]) {
      expect(
        await sniffDoiFromPdf(fileOf(`%PDF-1.7\n${text}\n%%EOF`)),
      ).toBeNull();
    }
  });

  it("takes the DOI a PDF declares over a cited paper's link before it", async () => {
    const cited = "<< /URI (https://doi.org/10.1038/nature14539) >>";
    expect(
      await sniffDoiFromPdf(
        fileOf(`%PDF-1.7\n${cited}\n<< /doi (10.1016/j.cell.2020.01.001) >>`),
      ),
    ).toBe("10.1016/j.cell.2020.01.001");
    // Its own cut short is still its own: the link does not stand in for it.
    expect(
      await sniffDoiFromPdf(
        fileOf(
          `%PDF-1.7\n${cited}\n<prism:doi>10.1175/1520-0442(2003)016&lt;4012:TSOTEM&gt;2.0.CO;2</prism:doi>`,
        ),
      ),
    ).toBeNull();
  });
});

describe("titleFromFileName", () => {
  it("strips the extension and normalises separators", () => {
    expect(titleFromFileName("attention-is-all_you-need_v2.pdf")).toBe(
      "attention is all you need v2",
    );
  });
});
