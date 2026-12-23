// Writing an Excel workbook (ADR 0064, ADR 0090): the XML files of an .xlsx from rows of cells, which
// a tool's worker.ts zips with fflate. Text is always written as text, so nothing a visitor's file
// holds can run as a formula. PDF Table to Excel, Bank Statement PDF to Excel and Compare Two Excel
// Files share it. Pure: no DOM, no Node, no network.

import { escapeXml } from "./xml";

/** What a cell is coloured for: a heading, or what a comparison or a check says about it. */
export type Tone = "none" | "header" | "added" | "removed" | "changed" | "warning";

/** One cell: its text, and its number or its date when it is one. */
export interface WriteCell {
  text: string;
  /** Written as a number, with the decimals and the grouping it is shown with. */
  number?: { value: number; decimals: number; grouped: boolean };
  /** Written as a real date: the days since 1899-12-30 that Excel counts. */
  date?: number;
  tone?: Tone;
}

export interface WriteSheet {
  name: string;
  rows: readonly { cells: readonly WriteCell[] }[];
  /** How many columns the widest row has. */
  columns: number;
  /** Keeps the first rows in view while the sheet scrolls. */
  frozenRows?: number;
}

/** A, B, …, Z, AA, AB, …: the letters of a spreadsheet column, counted from 0. */
export function columnName(index: number): string {
  let name = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  }
  return name;
}

/** A sheet name Excel accepts: no : \ / ? * [ ], at most 31 characters, unique in the workbook. */
export function sheetName(name: string, taken: ReadonlySet<string>): string {
  const base =
    name
      .replace(/[:\\/?*[\]]/g, " ")
      .trim()
      .slice(0, 31) || "Sheet";
  let candidate = base;
  for (let n = 2; taken.has(candidate.toLowerCase()); n++) {
    const suffix = ` (${n})`;
    candidate = `${base.slice(0, 31 - suffix.length)}${suffix}`;
  }
  return candidate;
}

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PACKAGE_REL = "http://schemas.openxmlformats.org/package/2006/relationships";

const TONES: readonly Tone[] = ["none", "header", "added", "removed", "changed", "warning"];
/** The fill of each tone after "none", as ARGB. */
const FILLS = ["FFE2E8F0", "FFD1FAE5", "FFFEE2E2", "FFFEF3C7", "FFFED7AA"];
/** General, #,##0.00 (built-in 4), #,##0 (built-in 3), and yyyy-mm-dd, which no region changes. */
const FORMATS = [0, 4, 3, 164];

const solid = (argb: string) =>
  `<fill><patternFill patternType="solid"><fgColor rgb="${argb}"/><bgColor indexed="64"/></patternFill></fill>`;

/** One cell style for every tone and format: style = tone × 4 + format, so 0 is plain General. */
const styles = () => {
  const xfs = TONES.flatMap((_, tone) =>
    FORMATS.map(
      (format) =>
        `<xf numFmtId="${format}" fontId="${tone === 1 ? 1 : 0}" fillId="${tone === 0 ? 0 : tone + 1}" borderId="0" xfId="0"${format ? ' applyNumberFormat="1"' : ""}${tone ? ' applyFill="1"' : ""}${tone === 1 ? ' applyFont="1"' : ""}/>`,
    ),
  );
  return `${XML}<styleSheet xmlns="${MAIN}"><numFmts count="1"><numFmt numFmtId="164" formatCode="yyyy\\-mm\\-dd"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="${FILLS.length + 2}"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>${FILLS.map(solid).join("")}</fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${xfs.length}">${xfs.join("")}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
};

function styleOf(cell: WriteCell): number {
  const { number, date } = cell;
  const format =
    typeof date === "number"
      ? 3
      : number && number.decimals === 2
        ? 1
        : number && number.decimals === 0 && number.grouped
          ? 2
          : 0;
  return TONES.indexOf(cell.tone ?? "none") * 4 + format;
}

/** One worksheet's XML: column widths from the longest text, then every cell of every row. */
export function sheetXml(sheet: WriteSheet): string {
  const longest = new Array<number>(sheet.columns).fill(0);
  for (const row of sheet.rows)
    for (const [col, cell] of row.cells.entries())
      longest[col] = Math.max(longest[col] ?? 0, cell.text.length);
  const cols =
    sheet.columns === 0
      ? ""
      : `<cols>${longest
          .map((length, col) => {
            const width = Math.min(60, Math.max(8, length + 2));
            return `<col min="${col + 1}" max="${col + 1}" width="${width}" customWidth="1"/>`;
          })
          .join("")}</cols>`;
  const frozen = sheet.frozenRows ?? 0;
  const views =
    frozen > 0
      ? `<sheetViews><sheetView workbookViewId="0"><pane ySplit="${frozen}" topLeftCell="A${frozen + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`
      : "";
  const rows = sheet.rows
    .map((row, r) => {
      const cells = row.cells
        .map((cell, col) => {
          const ref = `${columnName(col)}${r + 1}`;
          const style = styleOf(cell);
          const s = style ? ` s="${style}"` : "";
          if (typeof cell.date === "number") return `<c r="${ref}"${s}><v>${cell.date}</v></c>`;
          if (cell.number)
            return `<c r="${ref}"${s}><v>${cell.number.value.toFixed(cell.number.decimals)}</v></c>`;
          if (cell.text === "") return style ? `<c r="${ref}"${s}/>` : "";
          return `<c r="${ref}"${s} t="inlineStr"><is><t xml:space="preserve">${escapeXml(cell.text)}</t></is></c>`;
        })
        .join("");
      return `<row r="${r + 1}">${cells}</row>`;
    })
    .join("");
  return `${XML}<worksheet xmlns="${MAIN}">${views}${cols}<sheetData>${rows}</sheetData></worksheet>`;
}

/** Every file of the .xlsx package, by its path inside the ZIP. */
export function workbookFiles(sheets: readonly WriteSheet[]): Record<string, string> {
  const taken = new Set<string>();
  const names = sheets.map((sheet) => {
    const name = sheetName(sheet.name, taken);
    taken.add(name.toLowerCase());
    return name;
  });
  const files: Record<string, string> = {
    "[Content_Types].xml": `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets
      .map(
        (_, i) =>
          `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
      )
      .join("")}</Types>`,
    "_rels/.rels": `${XML}<Relationships xmlns="${PACKAGE_REL}"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    "xl/workbook.xml": `${XML}<workbook xmlns="${MAIN}" xmlns:r="${REL}"><sheets>${names
      .map((name, i) => `<sheet name="${escapeXml(name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
      .join("")}</sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `${XML}<Relationships xmlns="${PACKAGE_REL}">${sheets
      .map(
        (_, i) =>
          `<Relationship Id="rId${i + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`,
      )
      .join(
        "",
      )}<Relationship Id="rId${sheets.length + 1}" Type="${REL}/styles" Target="styles.xml"/></Relationships>`,
    "xl/styles.xml": styles(),
  };
  for (const [i, sheet] of sheets.entries())
    files[`xl/worksheets/sheet${i + 1}.xml`] = sheetXml(sheet);
  return files;
}
