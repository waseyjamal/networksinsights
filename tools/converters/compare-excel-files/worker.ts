import { OfficeError, openOffice } from "@networksinsights/tool-sdk/office";
import { defineWorker, ToolError } from "@networksinsights/tool-sdk/worker";
import { openWorkbook, type Workbook, XlsxError } from "@networksinsights/tool-sdk/xlsx";
import { Inflate, strToU8, zipSync } from "fflate";
import {
  ARCHIVE_LIMITS,
  type CompareJob,
  compareTables,
  csvTable,
  decodeCsv,
  headerNames,
  isCsv,
  type Job,
  type JobResult,
  MESSAGES,
  officeMessage,
  pairSheets,
  reportFiles,
  type SheetDiff,
  type Source,
  sheetTable,
  summarise,
  type Table,
} from "./logic";

// The Web Worker of "Compare Two Excel Files" (ADR 0051, ADR 0064, ADR 0090). It checks the index of
// a workbook before unpacking anything, reads the sheets, compares them and zips the report with
// fflate. The two files in use stay open here, so changing an option does not read them again.

interface Opened {
  names: string[];
  table(index: number): Table;
}

const opened = new Map<number, Opened>();

/** Runs one step, wording its problem for the visitor. */
function guard<T>(step: () => T): T {
  try {
    return step();
  } catch (caught) {
    if (caught instanceof OfficeError) throw new ToolError(officeMessage(caught.problem));
    if (caught instanceof XlsxError) throw new ToolError(MESSAGES[caught.problem]);
    throw caught;
  }
}

function openBook(bytes: Uint8Array): Opened {
  const office = openOffice(bytes, ARCHIVE_LIMITS, Inflate);
  if (office.names.includes("xl/workbook.bin")) throw new ToolError(MESSAGES.binary);
  const book: Workbook = openWorkbook((path) => office.text(path));
  const tables = new Map<number, Table>();
  return {
    names: book.sheets.map((sheet) => sheet.name),
    table(index) {
      const known = tables.get(index);
      if (known) return known;
      const table = guard(() => sheetTable(book, index, { region: "us", date1904: book.date1904 }));
      tables.set(index, table);
      return table;
    },
  };
}

async function open({ id, file }: Source): Promise<Opened> {
  const known = opened.get(id);
  if (known) return known;
  const bytes = new Uint8Array(await file.arrayBuffer());
  let result: Opened;
  if (isCsv(file.name)) {
    const table = csvTable(file.name.replace(/\.[a-z]+$/i, ""), decodeCsv(bytes));
    if (table === "tooManyCells") throw new ToolError(MESSAGES.tooManyCells);
    result = { names: [table.name], table: () => table };
  } else result = guard(() => openBook(bytes));
  // Two files are compared at a time; the last ones opened are the ones in use.
  for (const old of [...opened.keys()].slice(0, Math.max(0, opened.size - 1))) opened.delete(old);
  opened.set(id, result);
  return result;
}

async function compare(job: CompareJob, step: (done: number, total: number) => void) {
  const left = await open(job.left);
  const right = await open(job.right);
  const { pairs, onlyLeft, onlyRight } =
    job.pairing.by === "choice"
      ? { pairs: [[job.pairing.left, job.pairing.right] as const], onlyLeft: [], onlyRight: [] }
      : pairSheets(left.names, right.names);
  const sheets: SheetDiff[] = [];
  for (const [index, [a, b]] of pairs.entries()) {
    step(index, pairs.length);
    sheets.push(compareTables(left.table(a), right.table(b), job.options));
  }
  return {
    sheets,
    onlyLeft: onlyLeft.map((index) => left.names[index] ?? ""),
    onlyRight: onlyRight.map((index) => right.names[index] ?? ""),
  };
}

defineWorker<Job, JobResult>(async (job, { progress, signal }) => {
  if (job.kind === "open") {
    const file = await open(job.source);
    const sheets = file.names.map((name, index) => {
      const table = file.table(index);
      return { name, rows: table.rows.length, headers: headerNames(table) };
    });
    if (sheets.every((sheet) => sheet.rows === 0)) throw new ToolError(MESSAGES.empty);
    return { kind: "open", sheets };
  }
  const { sheets, onlyLeft, onlyRight } = await compare(job, (done, total) => {
    signal.throwIfAborted();
    progress({ done, total });
  });
  if (job.kind === "compare")
    return { kind: "compare", comparison: summarise(sheets, onlyLeft, onlyRight) };
  const names = { left: job.left.file.name, right: job.right.file.name };
  const files: Record<string, Uint8Array> = {};
  for (const [path, text] of Object.entries(reportFiles(sheets, onlyLeft, onlyRight, names)))
    files[path] = strToU8(text);
  // fflate always makes a new, plain ArrayBuffer.
  return { kind: "report", bytes: zipSync(files, { level: 6 }) as Uint8Array<ArrayBuffer> };
});
