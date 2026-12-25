import type { WriteCell, WriteSheet } from "@networksinsights/tool-sdk/xlsx-write";
import {
  dayOff,
  fromDay,
  LIMITS,
  link,
  MONTHS,
  nameOf,
  type Plan,
  type Schedule,
  type Task,
  toDay,
} from "./plan";

// A plan out of the rows of a spreadsheet, and back into one (ADR 0096). Dates such as 5/1/2026 mean
// two different days, so the list is asked which it uses, and the visitor when it does not say. Pure.

export const COLUMN_KINDS = [
  "name",
  "owner",
  "start",
  "end",
  "days",
  "done",
  "after",
  "number",
] as const;
export type ColumnKind = (typeof COLUMN_KINDS)[number];
/** Which column of a list holds what; -1 is none. */
export type Columns = Record<ColumnKind, number>;
export type DateOrder = "dmy" | "mdy";

const plain = (text: string) =>
  text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s._-]+/g, " ")
    .trim();

const HEADINGS: readonly (readonly [ColumnKind, RegExp])[] = [
  ["number", /^(?:task |wbs )?(?:id|no|number|#|sr no|s no|wbs)$/],
  [
    "name",
    /^(?:task|activity|milestone|item|work|काम|कार्य)(?: ?name)?s?$|^name$|^description$|^title$/,
  ],
  ["owner", /^(?:owner|assigned to|assignee|resource(?: names?)?|responsible|who|person|team)s?$/],
  ["start", /^(?:planned |actual )?(?:start|begin|from|start date|begins|starts)(?: ?date)?$/],
  ["end", /^(?:planned |actual )?(?:end|finish|to|due|until|deadline|ends)(?: ?date)?$/],
  ["days", /^(?:working |work )?(?:duration|days|length)(?: ?\(?(?:in )?(?:working )?days?\)?)?$/],
  [
    "done",
    /^(?:%|percent|% ?(?:done|complete(?:d)?)|percent (?:done|complete)|progress|done|done ?%|complete ?%|completion)$/,
  ],
  ["after", /^(?:predecessors?|depends? on|dependenc(?:y|ies)|after|starts after|waits for)$/],
];

/** Which column a heading names, or null. */
export const kindOf = (heading: string): ColumnKind | null =>
  HEADINGS.find(([, pattern]) => pattern.test(plain(heading)))?.[0] ?? null;

/** The columns by their headings; without headings, name, start, days and owner in turn. */
export function guessColumns(names: readonly string[]): Columns {
  const columns: Columns = {
    name: -1,
    owner: -1,
    start: -1,
    end: -1,
    days: -1,
    done: -1,
    after: -1,
    number: -1,
  };
  names.forEach((name, index) => {
    const kind = kindOf(name);
    if (kind && columns[kind] < 0) columns[kind] = index;
  });
  if (Object.values(columns).every((index) => index < 0))
    (["name", "start", "days", "owner"] as const).forEach((kind, index) => {
      if (index < names.length) columns[kind] = index;
    });
  return columns;
}

const NUMBERS = /^(\d{1,2})[/.\- ](\d{1,2})[/.\- ](\d{4}|\d{2})$/;
const bare = (text: string) =>
  text
    .trim()
    // "Mon 05/01/26", as project programs write it, and a time at the end.
    .replace(/^(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*\.?,?\s+/i, "")
    .replace(/[ T]\d{1,2}:\d{2}(?::\d{2})?(?:\.\d+)?Z?(?: ?[ap]m)?$/i, "");

const iso = (year: string, month: number, day: string) => {
  const full = year.length === 2 ? `20${year}` : year;
  const date = `${full}-${String(month).padStart(2, "0")}-${day.padStart(2, "0")}`;
  return toDay(date) === null ? null : date;
};

/** A date of a list as "2026-01-05", or null when it is none. */
export function readDate(text: string, order: DateOrder): string | null {
  const date = bare(text);
  const year = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(date);
  if (year) return iso(year[1] ?? "", Number(year[2]), year[3] ?? "");
  const numbers = NUMBERS.exec(date);
  if (numbers) {
    const [, one = "", two = "", last = ""] = numbers;
    return order === "dmy" ? iso(last, Number(two), one) : iso(last, Number(one), two);
  }
  const words =
    /^(\d{1,2})[ \-/]([a-z]{3,9})\.?,?[ \-/](\d{4}|\d{2})$/i.exec(date) ??
    // "Jan 5, 2026": the same three parts in another order.
    [...(/^([a-z]{3,9})\.? (\d{1,2}),? (\d{4}|\d{2})$/i.exec(date) ?? [])].map(
      (part, index, all) => (index === 1 ? (all[2] ?? "") : index === 2 ? (all[1] ?? "") : part),
    );
  const month = MONTHS.findIndex((name) =>
    (words[2] ?? "").toLowerCase().startsWith(name.toLowerCase()),
  );
  return month < 0 ? null : iso(words[3] ?? "", month + 1, words[1] ?? "");
}

/** What the dates of a list say about their order: null when every one could be either. */
export function dateOrder(dates: readonly string[]): DateOrder | null {
  for (const text of dates) {
    const numbers = NUMBERS.exec(bare(text));
    if (!numbers) continue;
    if (Number(numbers[1]) > 12) return "dmy";
    if (Number(numbers[2]) > 12) return "mdy";
  }
  return null;
}

/** The dates of the rows that could be read two ways, for the question to the visitor. */
export const unclearDate = (dates: readonly string[]): string | null =>
  dateOrder(dates) === null
    ? (dates.find((text) => {
        const numbers = NUMBERS.exec(bare(text));
        return numbers !== null && numbers[1] !== numbers[2];
      }) ?? null)
    : null;

export interface Imported {
  tasks: Task[];
  notes: string[];
}

const LISTED = 6;
const some = (names: readonly string[]) =>
  names.length <= LISTED
    ? names.join(", ")
    : `${names.slice(0, LISTED).join(", ")} and ${names.length - LISTED} more`;

/** Tasks out of the rows of a list, on the working days of a plan. */
export function tasksFrom(
  rows: readonly (readonly string[])[],
  columns: Columns,
  order: DateOrder,
  plan: Plan,
  today: string,
): Imported {
  const cell = (row: readonly string[], kind: ColumnKind) =>
    (columns[kind] >= 0 ? (row[columns[kind]] ?? "") : "").replace(/\s+/g, " ").trim();
  const isOff = dayOff(plan);
  const notes: string[] = [];
  const all = rows.filter((row) => cell(row, "name") !== "");
  if (all.length > LIMITS.tasks)
    notes.push(
      `The list has ${all.length.toLocaleString("en")} tasks. Only the first ${LIMITS.tasks} are in the chart.`,
    );
  const badDates: string[] = [];
  const undated: string[] = [];
  const kept = all.slice(0, LIMITS.tasks);
  let previous = today;
  let next: Plan = {
    ...plan,
    tasks: kept.map((row, index): Task => {
      const name = cell(row, "name").slice(0, LIMITS.name);
      const [from, to] = [cell(row, "start"), cell(row, "end")];
      const read = from === "" ? null : readDate(from, order);
      const last = to === "" ? null : readDate(to, order);
      if ((from !== "" && !read) || (to !== "" && !last)) badDates.push(name);
      const length = /^(\d+(?:\.\d+)?)\s*([a-z]*)/i.exec(cell(row, "days"));
      const unit = (length?.[2] ?? "").toLowerCase();
      const week = Math.max(1, plan.daysOff.filter((off) => !off).length);
      let days = length
        ? Number(length[1]) * (unit.startsWith("w") ? week : unit.startsWith("mo") ? 4 * week : 1)
        : -1;
      if (days < 0 && read && last) {
        const [one, two] = [toDay(read) ?? 0, toDay(last) ?? 0];
        days = 0;
        for (let day = one; day <= Math.min(two, one + LIMITS.years * 366); day++)
          if (!isOff(day)) days++;
        // Work that is all on days off still takes a day.
        days = Math.max(days, 1);
      }
      const start = read ?? (days >= 0 ? null : last);
      if (!start) undated.push(name);
      previous = start ?? previous;
      const done = Number.parseFloat(cell(row, "done").replace("%", ""));
      // Excel hands over 45% as "45%" or, without a format, as 0.45.
      const share = done > 0 && done < 1 && !cell(row, "done").includes("%") ? done * 100 : done;
      return {
        id: index + 1,
        name,
        owner: cell(row, "owner").slice(0, LIMITS.owner),
        start: previous,
        days: Math.min(LIMITS.days, days < 0 ? 1 : days > 0 ? Math.max(1, Math.round(days)) : 0),
        done: Number.isFinite(share) ? Math.min(100, Math.max(0, Math.round(share))) : 0,
        after: [],
      };
    }),
  };

  const byNumber = new Map<string, number>();
  const byName = new Map<string, number>();
  kept.forEach((row, index) => {
    const number = columns.number >= 0 ? cell(row, "number") : String(index + 1);
    if (number !== "" && !byNumber.has(plain(number))) byNumber.set(plain(number), index + 1);
    const name = plain(cell(row, "name"));
    if (!byName.has(name)) byName.set(name, index + 1);
  });
  const unknown = new Set<string>();
  const circles = new Set<string>();
  let lags = 0;
  kept.forEach((row, index) => {
    const text = cell(row, "after");
    if (text === "") return;
    const known = byName.get(plain(text));
    const { start } = next.tasks[index] ?? { start: "" };
    for (const part of known ? [text] : text.split(/[,;&]/)) {
      if (part.trim() === "" || /^[-–—]$/.test(part.trim())) continue;
      // "3FS+2 days": the task number, the kind of tie, and a delay.
      const tie = /^\s*([\d.]+)\s*(FS|SS|FF|SF)?\s*([+-]\s*\d.*)?$/i.exec(part);
      const id = byName.get(plain(part)) ?? byNumber.get(plain(tie?.[1] ?? part));
      if (!id) unknown.add(part.trim());
      else {
        if ((tie?.[2] && tie[2].toUpperCase() !== "FS") || tie?.[3]) lags++;
        const linked = link(next, index + 1, id);
        if (linked) next = linked;
        else if (!next.tasks[index]?.after.includes(id))
          circles.add(nameOf(next.tasks[index] as Task));
      }
    }
    // The date of the list stays as the earliest day, so a gap people planned is not lost.
    if (cell(row, "start") !== "")
      next = {
        ...next,
        tasks: next.tasks.map((task) => (task.id === index + 1 ? { ...task, start } : task)),
      };
  });
  const dated = undated.filter(
    (name) => !next.tasks.some((task) => task.name === name && task.after.length > 0),
  );
  if (badDates.length > 0) notes.push(`These dates could not be read: ${some(badDates)}.`);
  if (dated.length > 0 && dated.length > badDates.length)
    notes.push(`Without a start date, these begin with the task above them: ${some(dated)}.`);
  if (unknown.size > 0)
    notes.push(`These tasks to wait for are not in the list: ${some([...unknown])}.`);
  if (circles.size > 0)
    notes.push(
      `These tasks would have waited for themselves, so a tie was left out: ${some([...circles])}.`,
    );
  if (lags > 0)
    notes.push(
      `${lags} ${lags === 1 ? "tie has" : "ties have"} a delay or do not go from an end to a start. Here every task simply waits until the other ends.`,
    );
  return { tasks: next.tasks, notes };
}

// ---- Back into a workbook -----------------------------------------------------------------------

/** The day Excel counts from is 25,569 days before 1970. */
const EXCEL = 25_569;

export function planSheets(plan: Plan, { slots }: Schedule): WriteSheet[] {
  const head = (names: readonly string[]) => ({
    cells: names.map((text): WriteCell => ({ text, tone: "header" })),
  });
  const number = (value: number): WriteCell => ({
    text: String(value),
    number: { value, decimals: 0, grouped: false },
  });
  const date = (day: number): WriteCell => ({ text: fromDay(day), date: day + EXCEL });
  const rows = new Map(plan.tasks.map((task, index) => [task.id, index + 1]));
  const sheets: WriteSheet[] = [
    {
      name: "Plan",
      columns: 9,
      frozenRows: 1,
      rows: [
        head([
          "No",
          "Task",
          "Owner",
          "Start",
          "End",
          "Working days",
          "% done",
          "Starts after",
          "Can slip (days)",
        ]),
        ...plan.tasks.flatMap((task, index) => {
          const slot = slots.get(task.id);
          if (!slot) return [];
          return [
            {
              cells: [
                number(index + 1),
                { text: task.name },
                { text: task.owner },
                date(slot.start),
                date(slot.end),
                number(task.days),
                number(task.done),
                { text: task.after.map((id) => rows.get(id)).join(", ") },
                number(slot.slack),
              ],
            },
          ];
        }),
      ],
    },
  ];
  if (plan.holidays.length > 0)
    sheets.push({
      name: "Holidays",
      columns: 2,
      frozenRows: 1,
      rows: [
        head(["Date", "Holiday"]),
        ...plan.holidays.map((holiday) => ({
          cells: [date(toDay(holiday.date) ?? 0), { text: holiday.name }],
        })),
      ],
    });
  return sheets;
}
