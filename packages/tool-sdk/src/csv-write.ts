// Writing CSV files. Apart from csv.ts, which every tool page downloads as a part of "@ui".

/** A cell of a CSV file. One that a spreadsheet would run as a formula gets an apostrophe. */
export function csvCell(text: string): string {
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return /[",\n\r]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}
