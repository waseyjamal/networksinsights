// Pure logic of "Compare Two Excel Files": the file rules, which sheets belong together, the list of
// changes the page shows, and the coloured workbook of the result. Reading a sheet or a CSV file is
// table.ts and comparing two of them compare.ts; worker.ts unpacks the files (ADR 0064, ADR 0090).
// No DOM, no network, no top-level statements.

import type { OfficeProblem } from "@networksinsights/tool-sdk/office";
import {
  type Tone,
  type WriteCell,
  type WriteSheet,
  workbookFiles,
} from "@networksinsights/tool-sdk/xlsx-write";
import type { CompareOptions, DiffCell, DiffRow, RowKind, SheetDiff } from "./compare";

export { type CompareOptions, compareTables, headerNames, type SheetDiff } from "./compare";
export { csvTable, decodeCsv, findDelimiter, sheetTable, type Table, textKey } from "./table";

export const LIMITS = {
  /** 25 MB a file. */
  maxInputBytes: 25 * 1024 * 1024,
  maxFiles: 2,
} as const;

/** What an .xlsx may unpack to, checked from its index before anything is unpacked. */
export const ARCHIVE_LIMITS = {
  maxEntries: 10_000,
  maxUnpackedBytes: 300 * 1024 * 1024,
} as const;

/** How many changes the page lists; the report holds them all. */
export const LISTED = 200;

/** Kept for the manifest's input schema. */
export interface Input {
  match: "auto" | "order" | "column";
  column: string;
  ignoreCase: boolean;
  ignoreSpaces: boolean;
}

/** A chosen file, with a number of its own so the worker can keep it open between two runs. */
export interface Source {
  id: number;
  file: File;
}

export interface SheetInfo {
  name: string;
  rows: number;
  /** The names in its header row, or none. */
  headers: string[];
}

/** All sheets matched by name, or one sheet of each file by its place. */
export type Pairing = { by: "name" } | { by: "choice"; left: number; right: number };

export interface CompareJob {
  left: Source;
  right: Source;
  pairing: Pairing;
  options: CompareOptions;
}

export type Job =
  | { kind: "open"; source: Source }
  | ({ kind: "compare" } & CompareJob)
  | ({ kind: "report" } & CompareJob);

export type JobResult =
  | { kind: "open"; sheets: SheetInfo[] }
  | { kind: "compare"; comparison: Comparison }
  | { kind: "report"; bytes: Uint8Array<ArrayBuffer> };

export interface Change {
  sheet: string;
  kind: Exclude<RowKind, "same">;
  row: string;
  label: string;
  column: string;
  before: string;
  after: string;
}

/** What the page shows of one pair of sheets: everything but its rows. */
export type SheetSummary = Omit<SheetDiff, "rows">;

export interface Comparison {
  sheets: SheetSummary[];
  onlyLeft: string[];
  onlyRight: string[];
  totals: Record<RowKind, number> & { cells: number };
  /** The first changes, and how many there are. */
  changes: Change[];
  changeCount: number;
}

export const MESSAGES = {
  notASheet: "Choose an Excel workbook (.xlsx or .xlsm) or a CSV file.",
  oldExcel:
    "This is an old .xls file or a workbook with a password. Open it in Excel and save it as .xlsx without a password, then try again.",
  binary: "This is an .xlsb workbook. Open it in Excel and save it as .xlsx, then try again.",
  notExcel: "This file is not an Excel workbook, whatever its name says.",
  damaged: "This file is damaged and could not be read.",
  bomb: "This file unpacks to more than it says it holds, so it was not opened.",
  tooBig: "This workbook unpacks to more than 300 MB, too much for one browser tab.",
  tooManyCells:
    "A sheet in this file has more than 600,000 filled cells, too many to compare here.",
  empty: "This file has no filled cells.",
  tooLarge: (limit: string) => `This file is larger than ${limit}.`,
  failed: "The files could not be compared.",
} as const;

const extension = (name: string) => /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? "";

export function isCsv(name: string): boolean {
  return ["csv", "tsv", "txt"].includes(extension(name));
}

export function checkFile(file: { name: string; size: number }): string | null {
  const type = extension(file.name);
  if (type === "xls") return MESSAGES.oldExcel;
  if (type === "xlsb") return MESSAGES.binary;
  if (type !== "xlsx" && type !== "xlsm" && !isCsv(file.name)) return MESSAGES.notASheet;
  if (file.size > LIMITS.maxInputBytes) return MESSAGES.tooLarge(formatSize(LIMITS.maxInputBytes));
  return null;
}

/** Why a workbook could not be opened, in words. */
export function officeMessage(problem: OfficeProblem): string {
  switch (problem) {
    case "notZip":
      return MESSAGES.notExcel;
    case "protected":
    case "encrypted":
      return MESSAGES.oldExcel;
    case "bomb":
      return MESSAGES.bomb;
    case "tooBig":
    case "tooMany":
    case "zip64":
      return MESSAGES.tooBig;
    default:
      return MESSAGES.damaged;
  }
}

/** Bytes as the page shows them: "12.5 MB", "980 KB". */
export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} ${bytes === 1 ? "byte" : "bytes"}`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  const mb = kb / 1024;
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
}

export interface Pairs {
  pairs: [left: number, right: number][];
  onlyLeft: number[];
  onlyRight: number[];
}

/**
 * Which sheets belong together: those with the same name, and one that is left in each file, which
 * was renamed. A file with a single sheet, as every CSV is, goes with the first of the other.
 */
export function pairSheets(left: readonly string[], right: readonly string[]): Pairs {
  const key = (name: string) => name.trim().toLowerCase();
  const pairs: [number, number][] = [];
  const freeRight = new Set(right.keys());
  const freeLeft: number[] = [];
  for (const [index, name] of left.entries()) {
    const same = right.findIndex((other, at) => freeRight.has(at) && key(other) === key(name));
    if (same === -1) freeLeft.push(index);
    else {
      pairs.push([index, same]);
      freeRight.delete(same);
    }
  }
  const single = left.length === 1 || right.length === 1;
  const renamed = freeLeft.length === 1 && freeRight.size === 1;
  if (freeLeft.length > 0 && freeRight.size > 0 && (renamed || (single && pairs.length === 0))) {
    const [a = 0] = freeLeft.splice(0, 1);
    const [b = 0] = freeRight;
    pairs.push([a, b]);
    freeRight.delete(b);
  }
  return {
    pairs: pairs.sort((a, b) => a[1] - b[1]),
    onlyLeft: freeLeft,
    onlyRight: [...freeRight],
  };
}

/** The columns both files have, for choosing the one that holds the ID. */
export function sharedColumns(
  left: readonly SheetInfo[],
  right: readonly SheetInfo[],
  pairing: Pairing,
): string[] {
  const { pairs } =
    pairing.by === "choice"
      ? { pairs: [[pairing.left, pairing.right]] as const }
      : pairSheets(
          left.map((sheet) => sheet.name),
          right.map((sheet) => sheet.name),
        );
  const names = new Map<string, string>();
  for (const [a, b] of pairs) {
    const others = new Set(right[b]?.headers.map((name) => name.toLowerCase()));
    for (const name of left[a]?.headers ?? [])
      if (others.has(name.toLowerCase())) names.set(name.toLowerCase(), name);
  }
  return [...names.values()];
}

const rowText = (row: DiffRow) => {
  if (row.before === null || row.after === null || row.before === row.after)
    return String(row.after ?? row.before);
  return `${row.before} → ${row.after}`;
};

const wholeRow = (row: DiffRow, side: "before" | "after") =>
  row.cells
    .map((cell) => cell[side])
    .filter(Boolean)
    .join(" | ");

/** Every change of a sheet, one a cell, or one for a whole row that was added or removed. */
export function* changesOf(sheet: SheetDiff): Generator<Change> {
  for (const row of sheet.rows) {
    if (row.kind === "same") continue;
    const shared = { sheet: sheet.name, kind: row.kind, row: rowText(row), label: row.label };
    if (row.kind !== "changed") {
      yield {
        ...shared,
        column: "Whole row",
        before: row.kind === "removed" ? wholeRow(row, "before") : "",
        after: row.kind === "added" ? wholeRow(row, "after") : "",
      };
      continue;
    }
    for (const [index, cell] of row.cells.entries())
      if (cell.changed)
        yield {
          ...shared,
          column: sheet.columns[index]?.name ?? "",
          before: cell.before ?? "",
          after: cell.after ?? "",
        };
  }
}

/** What the page shows of a finished comparison. */
export function summarise(
  sheets: readonly SheetDiff[],
  onlyLeft: string[],
  onlyRight: string[],
): Comparison {
  const totals = { same: 0, added: 0, removed: 0, changed: 0, cells: 0 };
  const changes: Change[] = [];
  let changeCount = 0;
  for (const sheet of sheets) {
    for (const kind of ["same", "added", "removed", "changed"] as const)
      totals[kind] += sheet.counts[kind];
    totals.cells += sheet.changedCells;
    for (const change of changesOf(sheet)) {
      changeCount++;
      if (changes.length < LISTED) changes.push(change);
    }
  }
  return {
    sheets: sheets.map(({ rows: _, ...summary }) => summary),
    onlyLeft,
    onlyRight,
    totals,
    changes,
    changeCount,
  };
}

/** True when nothing differs: no row, no column and no sheet. */
export function isIdentical(comparison: Comparison): boolean {
  const { totals, sheets, onlyLeft, onlyRight } = comparison;
  return (
    totals.added + totals.removed + totals.changed === 0 &&
    onlyLeft.length + onlyRight.length === 0 &&
    sheets.every((sheet) => sheet.columns.every((column) => column.kind === "same"))
  );
}

export const KIND_NAMES: Record<RowKind, string> = {
  same: "Same",
  added: "Added",
  removed: "Removed",
  changed: "Changed",
};

const toneOf = (kind: RowKind): Tone => (kind === "same" ? "none" : kind);

/** A cell of the report: a plain number stays one, a change shows both values. */
function reportCell(cell: DiffCell, row: RowKind, column: "same" | "added" | "removed"): WriteCell {
  if (cell.changed)
    return { text: `${cell.before || "(empty)"} → ${cell.after || "(empty)"}`, tone: "changed" };
  const text = cell.after ?? cell.before ?? "";
  // In a changed row only the changed cells are coloured, so they stand out.
  const tone =
    row === "added" || row === "removed"
      ? toneOf(row)
      : column !== "same"
        ? toneOf(column)
        : "none";
  const plain = /^-?(?:0|[1-9]\d{0,14})(?:\.(\d{1,2}))?$/.exec(text);
  // Only the decimals a number format of the report can show: 0 or 2.
  return plain && plain[1]?.length !== 1
    ? {
        text,
        number: { value: Number(text), decimals: plain[1]?.length ?? 0, grouped: false },
        tone,
      }
    : { text, tone };
}

/** The most cells the report copies; past it, rows that are the same are left out. */
const MAX_REPORT_CELLS = 400_000;

/** The files of the report: a summary, every change, and each sheet with its changes in colour. */
export function reportFiles(
  sheets: readonly SheetDiff[],
  onlyLeft: readonly string[],
  onlyRight: readonly string[],
  names: { left: string; right: string },
): Record<string, string> {
  const head = (texts: readonly string[]) => ({
    cells: texts.map((text): WriteCell => ({ text, tone: "header" })),
  });
  const count = (value: number): WriteCell => ({
    text: String(value),
    number: { value, decimals: 0, grouped: false },
  });
  const cells = sheets.reduce((sum, sheet) => sum + sheet.rows.length * sheet.columns.length, 0);
  const onlyChanges = cells > MAX_REPORT_CELLS;
  const all = sheets.flatMap((sheet) => [...changesOf(sheet)]).slice(0, 500_000);

  const summary: WriteSheet = {
    name: "Summary",
    columns: 6,
    rows: [
      { cells: [{ text: "Before" }, { text: names.left }] },
      { cells: [{ text: "After" }, { text: names.right }] },
      ...(onlyChanges
        ? [{ cells: [{ text: "Rows that are the same are left out: the sheets are very large." }] }]
        : []),
      { cells: [] },
      head(["Sheet", "Added rows", "Removed rows", "Changed rows", "Changed cells", "Matched by"]),
      ...sheets.map((sheet) => ({
        cells: [
          { text: sheet.name },
          count(sheet.counts.added),
          count(sheet.counts.removed),
          count(sheet.counts.changed),
          count(sheet.changedCells),
          { text: sheet.idColumn ?? "Order of the rows" },
        ],
      })),
      ...onlyLeft.map((name) => ({
        cells: [{ text: name }, { text: "Sheet removed", tone: "removed" as const }],
      })),
      ...onlyRight.map((name) => ({
        cells: [{ text: name }, { text: "Sheet added", tone: "added" as const }],
      })),
    ],
  };
  const list: WriteSheet = {
    name: "Changes",
    columns: 7,
    frozenRows: 1,
    rows: [
      head(["Sheet", "Change", "Row", "Name", "Column", "Before", "After"]),
      ...all.map((change) => ({
        cells: [
          { text: change.sheet },
          { text: KIND_NAMES[change.kind], tone: toneOf(change.kind) },
          { text: change.row },
          { text: change.label },
          { text: change.column },
          { text: change.before },
          { text: change.after },
        ],
      })),
    ],
  };
  const copies = sheets.map(
    (sheet): WriteSheet => ({
      name: sheet.name,
      columns: sheet.columns.length + 3,
      frozenRows: 1,
      rows: [
        {
          cells: [
            ...head(["Change", "Row before", "Row after"]).cells,
            ...sheet.columns.map(
              (column): WriteCell => ({
                text: column.name,
                tone: column.kind === "same" ? "header" : column.kind,
              }),
            ),
          ],
        },
        ...sheet.rows
          .filter((row) => !onlyChanges || row.kind !== "same")
          .map((row) => ({
            cells: [
              { text: KIND_NAMES[row.kind], tone: toneOf(row.kind) },
              row.before === null ? { text: "" } : count(row.before),
              row.after === null ? { text: "" } : count(row.after),
              ...row.cells.map((cell, index) =>
                reportCell(cell, row.kind, sheet.columns[index]?.kind ?? "same"),
              ),
            ],
          })),
      ],
    }),
  );
  return workbookFiles([summary, list, ...copies]);
}

/** `prices-new.xlsx` becomes `prices-new-changes.xlsx`. */
export function outputName(name: string): string {
  return `${name.replace(/\.[a-z0-9]+$/i, "").trim() || "comparison"}-changes.xlsx`;
}
