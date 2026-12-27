import { describe, expect, it } from "vitest";
import { eachRun, openStyles, readDocument } from "./docx";
import { parseXml, textContent } from "./xml";

// The styles behind each run (ADR 0093). How a whole document is read is tested with Word to PDF
// Converter, whose tests this module came from.

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PKG = 'xmlns="http://schemas.openxmlformats.org/package/2006/relationships"';

function parts(body: string, styles = ""): (path: string) => string | null {
  const files: Record<string, string> = {
    "_rels/.rels": `<Relationships ${PKG}><Relationship Id="r1" Type="${REL}/officeDocument" Target="word/document.xml"/></Relationships>`,
    "word/_rels/document.xml.rels": `<Relationships ${PKG}><Relationship Id="s" Type="${REL}/styles" Target="styles.xml"/></Relationships>`,
    "word/document.xml": `<w:document ${W}><w:body>${body}</w:body></w:document>`,
    "word/styles.xml": `<w:styles ${W}>${styles}</w:styles>`,
  };
  return (path) => files[path] ?? null;
}

const font = (name: string) => `<w:rPr><w:rFonts w:ascii="${name}"/></w:rPr>`;
const run = (text: string, props = "") => `<w:r>${props}<w:t>${text}</w:t></w:r>`;

function families(part: (path: string) => string | null): string[] {
  const opened = openStyles(part);
  if (!opened) throw new Error("not opened");
  const main = parseXml(part(opened.mainPath) ?? "");
  if (!main.ok) throw new Error(main.error);
  const seen: string[] = [];
  eachRun(main.root, opened.context, (el, style) =>
    seen.push(`${textContent(el)}=${style.family}`),
  );
  return seen;
}

describe("eachRun", () => {
  const styles =
    `<w:docDefaults><w:rPrDefault>${font("Calibri")}</w:rPrDefault></w:docDefaults>` +
    `<w:style w:type="paragraph" w:styleId="Hindi">${font("Kruti Dev 010")}</w:style>` +
    `<w:style w:type="character" w:styleId="Latin">${font("Arial")}</w:style>` +
    `<w:style w:type="table" w:styleId="Grid">${font("DevLys 010")}</w:style>`;

  it("gives the font a run is shown in, wherever the document sets it", () => {
    const body =
      `<w:p>${run("a")}${run("b", font("Kruti Dev 010"))}</w:p>` +
      `<w:p><w:pPr><w:pStyle w:val="Hindi"/></w:pPr>${run("c")}` +
      `${run("d", '<w:rPr><w:rStyle w:val="Latin"/></w:rPr>')}</w:p>` +
      `<w:tbl><w:tblPr><w:tblStyle w:val="Grid"/></w:tblPr><w:tr><w:tc><w:p>${run("e")}</w:p></w:tc></w:tr></w:tbl>` +
      `<w:p>${run("f")}</w:p>`;
    expect(families(parts(body, styles))).toEqual([
      "a=Calibri",
      "b=Kruti Dev 010",
      "c=Kruti Dev 010",
      "d=Arial",
      "e=DevLys 010",
      "f=Calibri",
    ]);
  });

  it("reaches the runs inside a text box, each with its own paragraph", () => {
    const box = `<w:r><w:pict><w:txbxContent><w:p><w:pPr><w:pStyle w:val="Hindi"/></w:pPr>${run("in")}</w:p></w:txbxContent></w:pict></w:r>`;
    const part = parts(`<w:p>${box}${run("out")}</w:p>`, styles);
    expect(families(part)).toEqual(["in=Calibri", "in=Kruti Dev 010", "out=Calibri"]);
  });

  it("does not open what is not a Word document", () => {
    expect(openStyles(() => null)).toBeNull();
    expect(readDocument(() => null, "x")).toEqual({ ok: false, problem: "notWord" });
  });
});
