// Reading comma, semicolon, tab and bar separated text the way spreadsheets write it (ADR 0090,
// ADR 0092): forgiving about quotes, because the text comes from other people's programs. Compare Two
// Excel Files, Barcode Generator, Address Label Maker and Bulk Certificate Maker share it. CSV to
// JSON Parser keeps its own strict reader, which names the line of every mistake. Pure.

/** A web API every runtime has (purity.ts allows it); the SDK compiles against plain ES. */
declare const TextDecoder: new (
  label: string,
  options?: { fatal: boolean },
) => { decode(bytes: Uint8Array): string };

/** The text of a file: UTF-8 or UTF-16 by its mark, or Windows Western when it is not UTF-8. */
export function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

/** The character between the fields: the one the first lines hold most evenly, outside quotes. */
export function findDelimiter(text: string): string {
  const lines: Record<string, number>[] = [{}];
  let quoted = false;
  for (let i = 0; i < Math.min(text.length, 20_000) && lines.length <= 10; i++) {
    const char = text[i] as string;
    if (char === '"') quoted = !quoted;
    else if (quoted) continue;
    else if (char === "\n") lines.push({});
    else if (",;\t|".includes(char)) {
      const line = lines[lines.length - 1] as Record<string, number>;
      line[char] = (line[char] ?? 0) + 1;
    }
  }
  const full = lines.filter((line) => Object.keys(line).length > 0);
  let best = ",";
  let most = 0;
  for (const char of [",", ";", "\t", "|"]) {
    const counts = full.map((line) => line[char] ?? 0);
    const lowest = Math.min(...counts);
    const score = counts.length === 0 ? 0 : lowest + (counts.every((n) => n === lowest) ? 0.5 : 0);
    if (lowest > 0 && score > most) {
      best = char;
      most = score;
    }
  }
  return best;
}

/** The rows of a delimited text, one at a time, each cell as it was written. Blank rows are kept. */
export function* csvRows(text: string, delimiter: string): Generator<string[]> {
  let cells: string[] = [];
  let at = 0;
  while (at < text.length) {
    let value = "";
    if (text[at] === '"') {
      at++;
      for (;;) {
        const quote = text.indexOf('"', at);
        if (quote === -1) {
          value += text.slice(at);
          at = text.length;
          break;
        }
        value += text.slice(at, quote);
        at = quote + 1;
        if (text[at] !== '"') break;
        value += '"';
        at++;
      }
    }
    const start = at;
    while (at < text.length && text[at] !== delimiter && text[at] !== "\n" && text[at] !== "\r")
      at++;
    cells.push(value + text.slice(start, at));
    if (text[at] === delimiter) {
      at++;
      if (at === text.length) cells.push("");
      continue;
    }
    if (text[at] === "\r" && text[at + 1] === "\n") at++;
    at++;
    yield cells;
    cells = [];
  }
  if (cells.length > 0) yield cells;
}

/** A cell of a CSV file. One that a spreadsheet would run as a formula gets an apostrophe. */
export function csvCell(text: string): string {
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return /[",\n\r]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}
