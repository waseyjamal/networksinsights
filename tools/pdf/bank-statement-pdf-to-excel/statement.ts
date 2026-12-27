// The reading half of "Bank Statement PDF to Excel": the words of a statement become transactions.
// The header line ("Date, Narration, Withdrawal, Deposit, Balance") names the columns; a statement
// without one is read by what its columns hold. A row starts at a date, or at an amount under the
// same day; lines of text below it continue its description. The printed balances then settle what
// the page alone cannot: which way a plain amount went, whether the newest row comes first, and
// whether every row was read, because each balance must be the one before it plus and minus the
// amounts between them. Pure, and it never guesses in silence: a row that does not add up says so.

import {
  columnOf,
  findColumns,
  type Line,
  type PageWords,
  type Phrase,
  pageLines,
  parseNumber,
} from "@networksinsights/tool-sdk/pdf-table";

/** What a column of a statement holds. */
export type Role =
  | "date"
  | "description"
  | "reference"
  | "debit"
  | "credit"
  | "amount"
  | "type"
  | "balance"
  | "skip";

export interface StatementColumn {
  x0: number;
  x1: number;
  role: Role;
  /** The words of the header over it, when there is one. */
  header: string;
  /** What its first filled cells hold, for choosing its role by hand. */
  sample: string;
}

/** One PDF's transactions table, before its rows are read. */
export interface Statement {
  name: string;
  lines: Line[];
  columns: StatementColumn[];
  headerFound: boolean;
  /** The last day the text above the table names, for dates printed without a year. */
  end: Day | null;
}

export interface Day {
  year: number;
  month: number;
  day: number;
}

export type DateOrder = "auto" | "dmy" | "mdy";

export interface ReadOptions {
  order: DateOrder;
  /** The year of the statement's last day, for dates printed without one, when the PDF has none. */
  year: number | null;
}

export type Check = "ok" | "off" | "first" | "none";

export interface Transaction {
  page: number;
  date: Day | null;
  /** The date as printed, kept when it could not be read as one. */
  dateText: string;
  description: string;
  reference: string;
  debit: number | null;
  credit: number | null;
  balance: number | null;
  check: Check;
  /** The printed balance minus the expected one, when they differ. */
  difference: number;
  /** An opening or closing balance line, not a payment. */
  marker: boolean;
}

export interface ReadStatement {
  name: string;
  rows: Transaction[];
  /** The balance before the first transaction and after the last one. */
  opening: number | null;
  closing: number | null;
  /** Dates in the PDF have no year, and nothing in it says which. */
  needsYear: boolean;
  /** Every numeric date could be read day first or month first. */
  unclearOrder: boolean;
}

// ---- Header and columns -----------------------------------------------------------------------

const plain = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/** The role a header's words name, or null when they are not a header. */
export function roleOf(header: string): Role | null {
  const text = plain(header);
  if (text === "") return null;
  if (
    /^(?:type|dr cr|cr dr|d c|c d|debit credit|credit debit|transaction type|dr or cr)$/.test(text)
  )
    return "type";
  if (/\bbal(?:ance)?\b/.test(text)) return "balance";
  if (/\bdate\b|^(?:date|day)$|^dt$/.test(text)) return "date";
  if (
    /\bref(?:erence)?\b|\bchq\b|\bcheque\b|\bcheck no\b|\binstrument\b|\butr\b|\b(?:txn|tran|transaction) id\b/.test(
      text,
    )
  )
    return "reference";
  if (
    /\bdebits?\b|withdraw|\bpaid out\b|\bmoney out\b|^payments?(?: out)?$|^dr\b|\bspent\b/.test(
      text,
    )
  )
    return "debit";
  if (
    /\bcredits?\b|\bdeposits?\b|\bpaid in\b|\bmoney in\b|^receipts?$|^cr\b|\blodgements?\b/.test(
      text,
    )
  )
    return "credit";
  if (/\bamounts?\b|^amt\b|^value$/.test(text)) return "amount";
  if (
    /description|particular|narration|details?\b|remarks?\b|transactions?\b|payee|memo/.test(text)
  )
    return "description";
  return null;
}

const MONEY: readonly Role[] = ["debit", "credit", "amount", "balance"];

/** A header names a date and money, and at least three different things. */
function isHeader(line: Line): boolean {
  const roles = new Set(line.phrases.map((phrase) => roleOf(phrase.text)).filter(Boolean));
  if (!roles.has("date") || !MONEY.some((role) => roles.has(role))) return false;
  return roles.size >= 3 && !line.phrases.some((phrase) => parseAmount(phrase.text));
}

const HEADER_WORDS =
  /^(?:date|amt|amount|no|number|balance|rs|inr|usd|gbp|eur|details?|value|txn|transaction|ref|chq|cheque|out|in|dr|cr|debit|credit|description|and|of|the|id|branch|code)$/;

const lineText = (line: Line) => line.phrases.map((phrase) => phrase.text).join(" ");

/** A second line of the header ("Withdrawal" over "Amt."): every word is a header's word. */
const continuesHeader = (line: Line | undefined, above: Line) =>
  !!line &&
  line.y - above.y < 2.5 * above.height &&
  plain(lineText(line))
    .split(" ")
    .every((word) => HEADER_WORDS.test(word));

const overlaps = (a: Phrase, b: Phrase) => Math.min(a.x1, b.x1) > Math.max(a.x0, b.x0);

interface Header {
  phrases: Phrase[];
}

/** The header's phrases, each with the words printed under it on its second line. */
function headerPhrases(lines: readonly Line[]): Header {
  const phrases = (lines[0]?.phrases ?? []).map((phrase) => ({ ...phrase }));
  for (const line of lines.slice(1))
    for (const more of line.phrases) {
      const over = phrases.find((phrase) => overlaps(phrase, more));
      if (over) {
        over.text += ` ${more.text}`;
        over.x0 = Math.min(over.x0, more.x0);
        over.x1 = Math.max(over.x1, more.x1);
      } else phrases.push({ ...more });
    }
  return { phrases: phrases.sort((a, b) => a.x0 - b.x0) };
}

/** Finds the transactions table of a statement and what each of its columns holds. */
export function findStatement(name: string, pages: readonly PageWords[]): Statement {
  const body: Line[] = [];
  const before: Line[] = [];
  let header: Header | null = null;
  let headerLines: Line[] = [];
  for (const page of pages) {
    const lines = pageLines(page);
    const at = lines.findIndex(isHeader);
    if (at === -1) {
      (header ? body : before).push(...lines);
      continue;
    }
    const first = lines[at] as Line;
    let after = at + 1;
    while (after < at + 3 && continuesHeader(lines[after], first)) after++;
    if (!header) {
      headerLines = lines.slice(at, after);
      header = headerPhrases(headerLines);
      before.push(...lines.slice(0, at));
    }
    body.push(...lines.slice(after));
  }
  const lines = header ? body : before;
  const end = lastDay(header ? before : before.filter((line) => !startsWithDate(line)));
  // Only lines that look like rows say where the columns are; letters and notices would blur them.
  const rows = lines.filter(
    (line) => line.phrases.length >= 2 && line.phrases.some((phrase) => parseAmount(phrase.text)),
  );
  const found = findColumns([...headerLines, ...rows]);
  const columns = header ? withHeader(found, header, rows) : byContent(found, rows);
  return { name, lines, columns, headerFound: header !== null, end };
}

const startsWithDate = (line: Line) => readDate(line.phrases[0]?.text ?? "") !== null;

function samples(rows: readonly Line[], columns: readonly { x0: number; x1: number }[]) {
  const texts = columns.map(() => [] as string[]);
  for (const row of rows)
    for (const phrase of row.phrases) texts[columnOf(phrase, columns)]?.push(phrase.text);
  return texts;
}

const share = (texts: readonly string[], test: (text: string) => boolean) =>
  texts.length === 0 ? 0 : texts.filter(test).length / texts.length;

function withHeader(
  found: readonly { x0: number; x1: number }[],
  header: Header,
  rows: readonly Line[],
): StatementColumn[] {
  // Two header words over one stretch of the page: cut it in the gap between them.
  const cut: { x0: number; x1: number; header: string; role: Role | null }[] = [];
  const over = found.map(() => [] as Phrase[]);
  for (const phrase of header.phrases) over[columnOf(phrase, found)]?.push(phrase);
  for (const [index, column] of found.entries()) {
    const phrases = over[index] ?? [];
    if (phrases.length < 2) {
      const text = phrases[0]?.text ?? "";
      cut.push({ ...column, header: text, role: roleOf(text) });
      continue;
    }
    for (const [i, phrase] of phrases.entries()) {
      const previous = phrases[i - 1];
      const next = phrases[i + 1];
      cut.push({
        x0: previous ? (previous.x1 + phrase.x0) / 2 : column.x0,
        x1: next ? (phrase.x1 + next.x0) / 2 : column.x1,
        header: phrase.text,
        role: roleOf(phrase.text),
      });
    }
  }
  const texts = samples(rows, cut);
  const columns: StatementColumn[] = [];
  for (const [index, column] of cut.entries()) {
    const cells = texts[index] ?? [];
    const previous = columns.at(-1);
    if (column.header === "" && previous) {
      // Cr and Dr printed apart from their amount belong to it; stray text to the description.
      const marks = cells.length > 0 && share(cells, (text) => MARK.test(text)) > 0.8;
      if ((marks && MONEY.includes(previous.role)) || previous.role === "description") {
        previous.x1 = column.x1;
        continue;
      }
    }
    columns.push({
      x0: column.x0,
      x1: column.x1,
      role: column.role ?? "skip",
      header: column.header,
      sample: cells.slice(0, 2).join(", "),
    });
  }
  return oneOfEach(columns);
}

/** Keeps one column a role: the transaction date over the value date, the first of the others. */
function oneOfEach(columns: StatementColumn[]): StatementColumn[] {
  const dates = columns.filter((column) => column.role === "date");
  const date = dates.find((column) => !/value|post/i.test(column.header)) ?? dates[0];
  const seen = new Set<Role>();
  for (const column of columns) {
    if (column.role === "skip") continue;
    if (seen.has(column.role) || (column.role === "date" && column !== date)) column.role = "skip";
    else seen.add(column.role);
  }
  // A plain amount beside debit and credit columns repeats them.
  if (seen.has("debit") && seen.has("credit"))
    for (const column of columns) if (column.role === "amount") column.role = "skip";
  return columns;
}

/** Columns with no header over them: told apart by what they hold in the rows with a date. */
function byContent(
  found: readonly { x0: number; x1: number }[],
  rows: readonly Line[],
): StatementColumn[] {
  const dated = rows.filter(startsWithDate);
  const texts = samples(dated, found);
  const columns = found.map((column, index): StatementColumn => {
    const cells = texts[index] ?? [];
    const role: Role =
      share(cells, (text) => readDate(text) !== null) > 0.6
        ? "date"
        : share(cells, (text) => parseAmount(text) !== null) > 0.6
          ? "amount"
          : cells.length > 0
            ? "description"
            : "skip";
    return { ...column, role, header: "", sample: cells.slice(0, 2).join(", ") };
  });
  // The last columns of figures are, from the right, the balance, the money in and the money out.
  const figures = columns.filter((column) => column.role === "amount");
  for (const figure of figures.slice(0, -3)) figure.role = "skip";
  const last = figures.slice(-3);
  const roles: Role[] =
    last.length === 3
      ? ["debit", "credit", "balance"]
      : last.length === 2
        ? ["amount", "balance"]
        : ["amount"];
  for (const [index, figure] of last.entries()) figure.role = roles[index] ?? "skip";
  // The widest text is the description.
  const words = columns.filter((column) => column.role === "description");
  const widest = [...words].sort((a, b) => b.x1 - b.x0 - (a.x1 - a.x0))[0];
  for (const column of words) if (column !== widest) column.role = "reference";
  return oneOfEach(columns);
}

// ---- Amounts ----------------------------------------------------------------------------------

const MARK = /^(?:cr|dr|c|d|od)\.?$/i;

export interface Amount {
  value: number;
  mark: "cr" | "dr" | null;
}

/** An amount with its Cr or Dr, read as 1,234.56, 1,23,456.78, 1.234,56, (12.00), -12.00 or +12.00. */
export function parseAmount(text: string): Amount | null {
  let s = text.trim();
  let mark: Amount["mark"] = null;
  const tail = /\s*\(?\b(cr|dr|od|c|d)\b\.?\)?$/i.exec(s) ?? /(cr|dr)\.?$/i.exec(s);
  const head = /^(cr|dr)\b\.?\s*/i.exec(s);
  const found = tail ?? head;
  if (found) {
    mark = found[1]?.toLowerCase().startsWith("c") ? "cr" : "dr";
    s = tail ? s.slice(0, tail.index) : s.slice(found[0].length);
  }
  s = s.replace(/^(?:INR|USD|GBP|EUR|AUD|CAD|AED|SGD)\s*/i, "").trim();
  if (s.startsWith("+")) {
    mark ??= "cr";
    s = s.slice(1);
  }
  if (!/\d/.test(s)) return null;
  const european = /^[-(\s€$£₹]*\d{1,3}(?:[.\s'’]\d{3})*,\d{2}[-)\s€$£₹]*$/.test(s);
  const parsed = parseNumber(european ? s.replace(/[.\s'’](?=\d{3})/g, "").replace(",", ".") : s);
  return parsed ? { value: parsed.value, mark } : null;
}

const cents = (value: number) => Math.round(value * 100) / 100;

// ---- Dates ------------------------------------------------------------------------------------

const MONTHS = "jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec";

interface RawDate {
  /** The two numbers of a numeric date in the order printed, or a day and a month. */
  a: number;
  b: number;
  year: number | null;
  numeric: boolean;
  /** How much of the text the date took. */
  length: number;
}

const fullYear = (text: string | undefined) => {
  if (!text) return null;
  const year = Number(text);
  return text.length === 2 ? (year < 70 ? 2000 + year : 1900 + year) : year;
};

/** The date a text starts with, or null. */
export function readDate(text: string): RawDate | null {
  let match = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?!\d)/.exec(text);
  if (match)
    return valid({
      a: Number(match[3]),
      b: Number(match[2]),
      year: Number(match[1]),
      numeric: false,
      length: match[0].length,
    });
  match = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})(?!\d)/.exec(text);
  if (match)
    return valid({
      a: Number(match[1]),
      b: Number(match[2]),
      year: fullYear(match[3]),
      numeric: true,
      length: match[0].length,
    });
  const month = (name: string | undefined) =>
    MONTHS.split("|").indexOf((name ?? "").slice(0, 3).toLowerCase()) + 1;
  const day = new RegExp(
    `^(\\d{1,2})(?:st|nd|rd|th)?[-/ .]*(${MONTHS})[a-z]*(?:[-/ .,']*(\\d{4})(?!\\d)|[-/'](\\d{2})(?!\\d)|[ ](\\d{2})$)?`,
    "i",
  );
  match = day.exec(text);
  if (match)
    return valid({
      a: Number(match[1]),
      b: month(match[2]),
      year: fullYear(match[3] ?? match[4] ?? match[5]),
      numeric: false,
      length: match[0].length,
    });
  match = new RegExp(
    `^(${MONTHS})[a-z]*[ .-]*(\\d{1,2})(?!\\d)(?:st|nd|rd|th)?(?:,?\\s*(\\d{4})(?!\\d))?`,
    "i",
  ).exec(text);
  if (match)
    return valid({
      a: Number(match[2]),
      b: month(match[1]),
      year: fullYear(match[3]),
      numeric: false,
      length: match[0].length,
    });
  match = /^(\d{1,2})[/-](\d{1,2})(?![\d/.-])/.exec(text);
  if (match)
    return valid({
      a: Number(match[1]),
      b: Number(match[2]),
      year: null,
      numeric: true,
      length: match[0].length,
    });
  return null;
}

function valid(date: RawDate): RawDate | null {
  const { a, b, numeric } = date;
  const fits = (day: number, month: number) => day >= 1 && day <= 31 && month >= 1 && month <= 12;
  return fits(a, b) || (numeric && fits(b, a)) ? date : null;
}

/** Days since 1970, to compare dates. */
export const dayNumber = (day: Day) => Date.UTC(day.year, day.month - 1, day.day) / 86_400_000;

/** The latest full date in the text above the table: the statement's own date or period. */
function lastDay(lines: readonly Line[]): Day | null {
  let last: Day | null = null;
  const shapes = new RegExp(
    `\\d{4}-\\d{1,2}-\\d{1,2}|\\d{1,2}[-/.]\\d{1,2}[-/.]\\d{4}|\\d{1,2}(?:st|nd|rd|th)?[-/ .]*(?:${MONTHS})[a-z]*[-/ .,']*\\d{4}|(?:${MONTHS})[a-z]*[ .-]*\\d{1,2}(?:st|nd|rd|th)?,?\\s*\\d{4}`,
    "gi",
  );
  for (const line of lines)
    for (const [text] of lineText(line).matchAll(shapes)) {
      const raw = readDate(text);
      if (!raw || raw.year === null || raw.year < 1990 || raw.year > 2100) continue;
      const day = raw.b > 12 ? { month: raw.a, day: raw.b } : { month: raw.b, day: raw.a };
      const found = { year: raw.year, ...day };
      if (!last || dayNumber(found) > dayNumber(last)) last = found;
    }
  return last;
}

// ---- Rows -------------------------------------------------------------------------------------

interface Draft {
  page: number;
  raw: RawDate | null;
  dateText: string;
  description: string;
  reference: string;
  debit: number;
  credit: number;
  /** An amount whose direction the row itself does not say. */
  open: number;
  balance: number | null;
  marker: boolean;
  lastLine: Line;
}

const MARKER =
  /^(?:opening|closing)\b.*\bbal|\bbalance (?:brought|carried)\b|\b(?:brought|carried) forward\b|^balance (?:b|c)\/?f\b|^(?:b|c)\/f\b|^(?:opening|closing|previous|start|end) balance/i;
const FOOTER =
  /^(?:page\s*(?:no\.?\s*)?:?\s*\d|(?:grand |sub ?)?totals?\b|statement summary|summary\b|end of (?:the )?statement|\*{2,}|-{3,}|this is a|computer generated|continued\b|total (?:debits?|credits?|withdrawals?|deposits?))/i;
const TIME = /^\s*\d{1,2}:\d{2}(?::\d{2})?(?:\s*[ap]m)?/i;

/** Reads the rows of a statement, with the roles its columns have now. */
export function readStatement(statement: Statement, options: ReadOptions): ReadStatement {
  const { columns } = statement;
  const at = (role: Role) => columns.findIndex((column) => column.role === role);
  const places = {
    date: at("date"),
    description: at("description"),
    reference: at("reference"),
    debit: at("debit"),
    credit: at("credit"),
    amount: at("amount"),
    type: at("type"),
    balance: at("balance"),
  };
  const drafts: Draft[] = [];
  let current: Draft | null = null;
  for (const line of statement.lines) {
    const cells = columns.map(() => "");
    for (const phrase of line.phrases) {
      const index = columnOf(phrase, columns);
      cells[index] = cells[index] ? `${cells[index]} ${phrase.text}` : phrase.text;
    }
    const cell = (place: number) => (place === -1 ? "" : (cells[place] ?? ""));
    const text = lineText(line);
    if (FOOTER.test(text)) {
      current = null;
      continue;
    }
    const dateCell = cell(places.date);
    const raw = readDate(dateCell);
    let rest = raw ? dateCell.slice(raw.length).replace(TIME, "").trim() : "";
    // A value date printed close to the first one is not part of the description.
    const second = rest === "" ? null : readDate(rest);
    if (second) rest = rest.slice(second.length).replace(TIME, "").trim();
    const description = [rest, cell(places.description)].filter(Boolean).join(" ");

    let debit = 0;
    let credit = 0;
    let open = 0;
    const out = parseAmount(cell(places.debit));
    if (out) debit += Math.abs(out.value);
    const into = parseAmount(cell(places.credit));
    if (into) {
      if (into.value < 0) debit -= into.value;
      else credit += into.value;
    }
    const amount = parseAmount(cell(places.amount));
    if (amount && amount.value !== 0) {
      const size = Math.abs(amount.value);
      const type = plain(cell(places.type));
      if (amount.mark === "dr" || amount.value < 0 || /^(?:d|w)/.test(type)) debit += size;
      else if (amount.mark === "cr" || /^(?:c|deposit)/.test(type)) credit += size;
      else open += size;
    }
    const printed = parseAmount(cell(places.balance));
    const balance = printed
      ? printed.mark === "dr"
        ? -Math.abs(printed.value)
        : printed.value
      : null;
    const money = debit !== 0 || credit !== 0 || open !== 0;
    const marker = !money && MARKER.test(description || text);

    if (raw || (current === null && marker && balance !== null)) {
      current = {
        page: line.page,
        raw,
        dateText: raw ? dateCell.slice(0, raw.length) : "",
        description,
        reference: cell(places.reference),
        debit,
        credit,
        open,
        balance,
        marker,
        lastLine: line,
      };
      drafts.push(current);
      continue;
    }
    if (!current) {
      // Amounts under a day that was cut off by the end of a page go on under that day.
      const last = drafts.at(-1);
      if (!last || !money || dateCell !== "") continue;
      current = last;
    }
    if (dateCell !== "" && (money || balance !== null)) continue;
    if (money && (current.debit || current.credit || current.open || current.marker)) {
      // Another payment on the same day, printed without repeating the date.
      current = {
        page: line.page,
        raw: current.raw,
        dateText: current.dateText,
        description,
        reference: cell(places.reference),
        debit,
        credit,
        open,
        balance,
        marker: false,
        lastLine: line,
      };
      drafts.push(current);
      continue;
    }
    if (money || balance !== null) {
      if (balance !== null && current.balance !== null && !money) continue;
      current.debit += debit;
      current.credit += credit;
      current.open += open;
      current.balance ??= balance;
    } else {
      // Only text: it goes on with the row above when it is close under it, on the same page.
      const gap = line.y - current.lastLine.y;
      const near = line.page === current.lastLine.page && gap > 0 && gap <= 2.6 * line.height;
      const inPlace = line.phrases.every((phrase) => {
        const role = columns[columnOf(phrase, columns)]?.role;
        return role === "description" || role === "reference" || role === "date";
      });
      if (!near || !inPlace) {
        current = null;
        continue;
      }
    }
    const more = dateCell === "" ? description : [dateCell, description].filter(Boolean).join(" ");
    current.description = [current.description, more].filter(Boolean).join(" ");
    current.reference = [current.reference, cell(places.reference)].filter(Boolean).join(" ");
    current.lastLine = line;
  }
  return settle(statement, drafts, options);
}

/** Settles the dates, the order of the rows and the direction of plain amounts; checks balances. */
function settle(
  statement: Statement,
  drafts: readonly Draft[],
  options: ReadOptions,
): ReadStatement {
  const numeric = drafts.filter((draft) => draft.raw?.numeric).map((draft) => draft.raw as RawDate);
  const dayFirst = numeric.some((raw) => raw.a > 12);
  const monthFirst = numeric.some((raw) => raw.b > 12);
  const order =
    options.order === "auto" ? (monthFirst && !dayFirst ? "mdy" : "dmy") : options.order;
  const end = options.year === null ? statement.end : { year: options.year, month: 12, day: 31 };
  let needsYear = false;
  const dates = drafts.map((draft): Day | null => {
    const { raw } = draft;
    if (!raw) return null;
    const swap = raw.numeric && order === "mdy";
    const day = swap ? raw.b : raw.a;
    const month = swap ? raw.a : raw.b;
    if (month > 12 || day > 31) return null;
    let { year } = raw;
    if (year === null) {
      if (!end) {
        needsYear = true;
        return null;
      }
      year = end.year;
      if (dayNumber({ year, month, day }) > dayNumber(end)) year--;
    }
    // 31 February and the like are misread, not dates.
    const real = new Date(Date.UTC(year, month - 1, day));
    return real.getUTCMonth() === month - 1 ? { year, month, day } : null;
  });

  const known = dates.filter((date) => date !== null).map(dayNumber);
  const falls = known.filter((day, i) => i > 0 && day < (known[i - 1] ?? 0)).length;
  const rises = known.filter((day, i) => i > 0 && day > (known[i - 1] ?? 0)).length;
  // What a plain amount means when no balance tells: the opposite of the marked ones.
  const marked = drafts.some((draft) => draft.credit > 0 && draft.open === 0);
  const minus = drafts.some((draft) => draft.debit > 0 && draft.open === 0);
  const plainIsCredit = minus && !marked;

  const attempt = (reversed: boolean, owed: boolean) => {
    const order = drafts.map((_, index) => index);
    if (reversed) order.reverse();
    let previous: number | null = null;
    let sum = 0;
    let ok = 0;
    let opening: number | null = null;
    const rows = order.map((index): Transaction => {
      const draft = drafts[index] as Draft;
      let { debit, credit } = draft;
      const sign = owed ? -1 : 1;
      if (draft.open > 0) {
        const without = sum + sign * (credit - debit);
        const left =
          previous === null || draft.balance === null ? null : draft.balance - previous - without;
        const up = left !== null && Math.abs(left - draft.open) < 0.006;
        const down = left !== null && Math.abs(left + draft.open) < 0.006;
        const isCredit = up ? !owed : down ? owed : plainIsCredit;
        if (isCredit) credit += draft.open;
        else debit += draft.open;
      }
      sum = cents(sum + sign * (credit - debit));
      let check: Check = "none";
      let difference = 0;
      if (draft.balance !== null) {
        if (previous === null) {
          check = "first";
          opening = cents(draft.balance - sum);
        } else {
          difference = cents(draft.balance - previous - sum);
          check = Math.abs(difference) < 0.005 ? "ok" : "off";
          if (check === "ok") ok++;
        }
        previous = draft.balance;
        sum = 0;
      }
      return {
        page: draft.page,
        date: dates[index] ?? null,
        dateText: draft.dateText,
        description: draft.description.replace(/\s+/g, " ").trim(),
        reference: draft.reference.trim(),
        debit: debit === 0 ? null : cents(debit),
        credit: credit === 0 ? null : cents(credit),
        balance: draft.balance,
        check,
        difference,
        marker: draft.marker,
      };
    });
    return { rows, ok, opening, closing: previous };
  };

  const newestFirst = falls > rises;
  let best = attempt(newestFirst, false);
  // A card or a loan prints what is owed, which grows with every payment.
  const owed = attempt(newestFirst, true);
  if (owed.ok > best.ok) best = owed;
  // With no dates to go by, the balances alone say which row comes first.
  if (falls === 0 && rises === 0)
    for (const isOwed of [false, true]) {
      const other = attempt(!newestFirst, isOwed);
      if (other.ok > best.ok) best = other;
    }
  return {
    name: statement.name,
    rows: best.rows,
    opening: best.opening,
    closing: best.closing,
    needsYear,
    unclearOrder:
      options.order === "auto" &&
      numeric.length > 0 &&
      !dayFirst &&
      !monthFirst &&
      numeric.some((raw) => raw.a !== raw.b),
  };
}
