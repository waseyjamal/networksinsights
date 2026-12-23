// Excel workbooks written at run time, so no binary fixture is kept in the repository. testWorkbook()
// zips the parts of an .xlsx the way Excel lays them out: shared strings left out, inline text used.
// quotation() is a page people really make: a merged title, a logo, a coloured header, borders,
// rupee amounts in lakhs, dates, Hindi, wrapped and turned text, a total with a saved result, and,
// on request, a chart and a rule that colours cells, which the tools must report as left out.

import { strToU8, zipSync } from "fflate";

const MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PACKAGE = "http://schemas.openxmlformats.org/package/2006";
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

export interface TestSheet {
  name: string;
  /** What goes inside <worksheet>. */
  xml: string;
  hidden?: boolean;
  /** Relationships of the sheet: id, type and target. */
  rels?: [id: string, type: string, target: string][];
}

export const xmlText = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** A cell of inline text. */
export const textCell = (ref: string, text: string, style = 0) =>
  `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${xmlText(text)}</t></is></c>`;

export const numberCell = (ref: string, value: number, style = 0, formula = "") =>
  `<c r="${ref}" s="${style}">${formula ? `<f>${formula}</f>` : ""}<v>${value}</v></c>`;

export function testWorkbook(
  sheets: readonly TestSheet[],
  options: { styles?: string; names?: string; files?: Record<string, Uint8Array | string> } = {},
): Buffer {
  const rels = (list: readonly (readonly [string, string, string])[]) =>
    `${HEAD}<Relationships xmlns="${PACKAGE}/relationships">${list
      .map(
        ([id, type, target]) =>
          `<Relationship Id="${id}" Type="${REL}/${type}" Target="${target}"/>`,
      )
      .join("")}</Relationships>`;
  const files: Record<string, Uint8Array | string> = {
    "[Content_Types].xml": `${HEAD}<Types xmlns="${PACKAGE}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/></Types>`,
    "_rels/.rels": rels([["rId1", "officeDocument", "xl/workbook.xml"]]),
    "xl/workbook.xml": `${HEAD}<workbook xmlns="${MAIN}" xmlns:r="${REL}"><sheets>${sheets
      .map(
        (sheet, index) =>
          `<sheet name="${xmlText(sheet.name)}" sheetId="${index + 1}"${sheet.hidden ? ' state="hidden"' : ""} r:id="s${index + 1}"/>`,
      )
      .join(
        "",
      )}</sheets>${options.names ? `<definedNames>${options.names}</definedNames>` : ""}</workbook>`,
    "xl/_rels/workbook.xml.rels": rels([
      ...sheets.map((_, i) => [`s${i + 1}`, "worksheet", `worksheets/sheet${i + 1}.xml`] as const),
      ["styles", "styles", "styles.xml"],
    ]),
    "xl/styles.xml": `${HEAD}<styleSheet xmlns="${MAIN}">${options.styles ?? ""}</styleSheet>`,
    ...options.files,
  };
  for (const [index, sheet] of sheets.entries()) {
    files[`xl/worksheets/sheet${index + 1}.xml`] =
      `${HEAD}<worksheet xmlns="${MAIN}" xmlns:r="${REL}">${sheet.xml}</worksheet>`;
    if (sheet.rels) files[`xl/worksheets/_rels/sheet${index + 1}.xml.rels`] = rels(sheet.rels);
  }
  return Buffer.from(
    zipSync(
      Object.fromEntries(
        Object.entries(files).map(([path, data]) => [
          path,
          typeof data === "string" ? strToU8(data) : data,
        ]),
      ),
    ),
  );
}

const THIN = (color: string) =>
  ["left", "right", "top", "bottom"]
    .map((side) => `<${side} style="thin"><color rgb="FF${color}"/></${side}>`)
    .join("");
const RUPEES = "[$₹-4009] #,##,##0.00";

/** The styles of quotation(), by the names the cells use. */
const STYLES = `<numFmts count="1"><numFmt numFmtId="164" formatCode="${RUPEES}"/></numFmts>
<fonts><font><sz val="11"/><color rgb="FF000000"/><name val="Calibri"/></font><font><b/><sz val="18"/><color rgb="FF1F3864"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><i/><sz val="10"/><color rgb="FF7F7F7F"/><name val="Times New Roman"/></font></fonts>
<fills><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF2F5597"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFFF2CC"/></patternFill></fill></fills>
<borders><border/><border>${THIN("8EA9DB")}</border><border><top style="medium"><color rgb="FF1F3864"/></top><bottom style="double"><color rgb="FF1F3864"/></bottom></border></borders>
<cellXfs>
<xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>
<xf numFmtId="0" fontId="1" fillId="0" borderId="0"><alignment horizontal="center" vertical="center"/></xf>
<xf numFmtId="0" fontId="2" fillId="2" borderId="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
<xf numFmtId="0" fontId="0" fillId="0" borderId="1"><alignment vertical="center" wrapText="1"/></xf>
<xf numFmtId="164" fontId="0" fillId="0" borderId="1"><alignment vertical="center"/></xf>
<xf numFmtId="14" fontId="0" fillId="0" borderId="0"><alignment horizontal="left"/></xf>
<xf numFmtId="0" fontId="3" fillId="3" borderId="2"/>
<xf numFmtId="164" fontId="3" fillId="3" borderId="2"/>
<xf numFmtId="0" fontId="4" fillId="0" borderId="0"/>
<xf numFmtId="0" fontId="3" fillId="0" borderId="1"><alignment horizontal="center" vertical="center" textRotation="90"/></xf>
<xf numFmtId="9" fontId="0" fillId="0" borderId="1"><alignment horizontal="center" vertical="center"/></xf>
</cellXfs>`;

/** A quotation on one sheet, in the look of a real one. */
export function quotation(options: { logo?: Uint8Array; extras?: boolean } = {}): TestSheet & {
  styles: string;
  files: Record<string, Uint8Array | string>;
} {
  const items: [string, string, number, number, number][] = [
    ["Office chair", "Mesh back, adjustable arms, delivered and assembled on site", 12, 6450, 0.18],
    ["कार्यालय की मेज़", "लकड़ी की मेज़, दो दराज़ों के साथ", 6, 11999.5, 0.18],
    ['Monitor 27"', "4K, USB-C", 8, 23500, 0.28],
  ];
  const rows = items.map(([name, note, count, price, tax], index) => {
    const row = index + 7;
    const amount = count * price * (1 + tax);
    return `<row r="${row}" ht="33" customHeight="1">${index === 0 ? textCell("A7", "Furniture", 9) : `<c r="A${row}" s="9"/>`}${textCell(`B${row}`, name, 3)}${textCell(`C${row}`, note, 3)}${numberCell(`D${row}`, count, 3)}${numberCell(`E${row}`, price, 4)}${numberCell(`F${row}`, tax, 10)}${numberCell(`G${row}`, amount, 4, `D${row}*E${row}*(1+F${row})`)}</row>`;
  });
  const total = items.reduce((sum, [, , count, price, tax]) => sum + count * price * (1 + tax), 0);
  const drawing = "http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing";
  const a = "http://schemas.openxmlformats.org/drawingml/2006/main";
  const corner = (tag: string, col: number, row: number) =>
    `<xdr:${tag}><xdr:col>${col}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${row}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:${tag}>`;
  const files: Record<string, Uint8Array | string> = {};
  if (options.logo) {
    files["xl/media/image1.png"] = options.logo;
    files["xl/drawings/drawing1.xml"] =
      `${HEAD}<xdr:wsDr xmlns:xdr="${drawing}" xmlns:a="${a}" xmlns:r="${REL}"><xdr:twoCellAnchor>${corner("from", 0, 0)}${corner("to", 1, 3)}<xdr:pic><xdr:blipFill><a:blip r:embed="p"/></xdr:blipFill></xdr:pic></xdr:twoCellAnchor>${options.extras ? `<xdr:twoCellAnchor>${corner("from", 2, 14)}${corner("to", 5, 20)}<xdr:graphicFrame><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"/></a:graphic></xdr:graphicFrame></xdr:twoCellAnchor>` : ""}</xdr:wsDr>`;
    files["xl/drawings/_rels/drawing1.xml.rels"] =
      `${HEAD}<Relationships xmlns="${PACKAGE}/relationships"><Relationship Id="p" Type="${REL}/image" Target="../media/image1.png"/></Relationships>`;
  }
  const xml =
    '<sheetFormatPr defaultRowHeight="15"/>' +
    '<cols><col min="1" max="1" width="7.7109375" customWidth="1"/><col min="2" max="2" width="22.7109375" customWidth="1"/><col min="3" max="3" width="32.7109375" customWidth="1"/><col min="4" max="4" width="8.7109375" customWidth="1"/><col min="5" max="5" width="14.7109375" customWidth="1"/><col min="6" max="6" width="7.7109375" customWidth="1"/><col min="7" max="7" width="18.7109375" customWidth="1"/></cols>' +
    `<sheetData><row r="1" ht="30" customHeight="1">${textCell("A1", "Quotation for office furniture", 1)}</row>` +
    `<row r="3">${textCell("B3", "Date")}${numberCell("C3", 46058, 5)}</row>` +
    `<row r="4">${textCell("B4", "This line is longer than its own column and runs on over the empty cells")}</row>` +
    `<row r="6" ht="31.5" customHeight="1">${["Group", "Item", "Details", "Count", "Price each", "Tax", "Amount"].map((name, i) => textCell(`${"ABCDEFG"[i]}6`, name, 2)).join("")}</row>` +
    rows.join("") +
    `<row r="10">${textCell("B10", "Total", 6)}<c r="C10" s="6"/><c r="D10" s="6"/><c r="E10" s="6"/><c r="F10" s="6"/>${numberCell("G10", total, 7, "SUM(G7:G9)")}</row>` +
    `<row r="12">${textCell("B12", "Prices are valid for thirty days.", 8)}</row>` +
    `${options.extras ? `<row r="13"><c r="B13"><f>B12&amp;"!"</f></c>${textCell("C13", "வணக்கம்")}</row>` : ""}</sheetData>` +
    '<mergeCells count="2"><mergeCell ref="A1:G1"/><mergeCell ref="A7:A9"/></mergeCells>' +
    `${options.extras ? '<conditionalFormatting sqref="G7:G9"><cfRule type="cellIs" priority="1" operator="greaterThan"><formula>1</formula></cfRule></conditionalFormatting>' : ""}` +
    '<pageMargins left="0.5" right="0.5" top="0.75" bottom="0.75" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="portrait"/>' +
    `<headerFooter><oddFooter>&amp;L&amp;F&amp;RPage &amp;P of &amp;N</oddFooter></headerFooter>${options.logo ? '<drawing r:id="d1"/>' : ""}`;
  return {
    name: "Quotation",
    xml,
    ...(options.logo
      ? { rels: [["d1", "drawing", "../drawings/drawing1.xml"]] as [string, string, string][] }
      : {}),
    styles: STYLES,
    files,
  };
}
