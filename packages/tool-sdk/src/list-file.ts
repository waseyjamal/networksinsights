// Opening a file that holds a list (ADR 0092): a CSV or text file, or an Excel workbook, whose index
// is checked before anything is unpacked (ADR 0064, ADR 0090). For a tool's worker.ts, which hands in
// fflate's inflater. Every sheet comes back as rows of texts, the way Excel shows them, except that a
// long number is written out in full: 8901234567894, never 8.90123E+12. Pure.

import { decodeText } from "./csv";
import { csvList, isTextFile, LIST_LIMITS, LIST_MESSAGES, type ListSheet, tidyRows } from "./lists";
import type { Region } from "./number-format";
import { type InflateClass, OfficeError, openOffice } from "./office";
import { openWorkbook, readSheet, showValue, XlsxError } from "./xlsx";

/** A problem of the file, with a message for the visitor. */
export class ListFileError extends Error {}

/** The message for a problem of the package or the workbook. */
function wordsFor(caught: unknown): string {
  if (caught instanceof XlsxError)
    return caught.problem === "tooManyCells" ? LIST_MESSAGES.tooBig : LIST_MESSAGES.damaged;
  if (!(caught instanceof OfficeError)) throw caught;
  switch (caught.problem) {
    case "protected":
    case "encrypted":
      return LIST_MESSAGES.oldExcel;
    case "notZip":
      return LIST_MESSAGES.notAList;
    case "tooBig":
    case "tooMany":
    case "zip64":
      return LIST_MESSAGES.tooBig;
    default:
      return LIST_MESSAGES.damaged;
  }
}

/**
 * The sheets of a file that hold anything; hidden sheets are left out. The region decides how Excel's
 * short dates are written.
 */
export function openListFile(
  name: string,
  bytes: Uint8Array,
  inflate: InflateClass,
  region: Region,
): ListSheet[] {
  let sheets: ListSheet[];
  if (isTextFile(name)) sheets = [{ name, rows: csvList(decodeText(bytes)) }];
  else {
    try {
      const office = openOffice(bytes, LIST_LIMITS, inflate);
      const book = openWorkbook((path) => office.text(path));
      const options = { region, date1904: book.date1904 };
      sheets = book.sheets.flatMap((sheet, index) => {
        if (sheet.hidden) return [];
        const rows = readSheet(book, index, true).rows.map(({ cells }) => {
          const row: string[] = [];
          for (const { col, value, style } of cells) {
            const format = book.styles[style]?.format ?? "General";
            row[col] =
              typeof value === "number" && Number.isSafeInteger(value) && format === "General"
                ? String(value)
                : showValue(value, format, options).text;
          }
          return Array.from(row, (cell) => cell ?? "");
        });
        return [{ name: sheet.name, rows: tidyRows(rows) }];
      });
    } catch (caught) {
      throw new ListFileError(wordsFor(caught));
    }
  }
  const filled = sheets.filter((sheet) => sheet.rows.length > 0);
  if (filled.length === 0) throw new ListFileError(LIST_MESSAGES.empty);
  return filled;
}
