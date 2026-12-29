// What a teacher works with: the tests, their answer keys, the sheets that were read, and the scores and
// statistics that follow. Answers are kept as text, one character for each question: its filled circles
// as bits (1 for A, 2 for B, 4 for C), written in base 32. Pure.

import { csvCell } from "@networksinsights/tool-sdk/csv-write";
import type { WriteCell, WriteSheet } from "@networksinsights/tool-sdk/xlsx-write";
import type { Reading } from "./reader";
import { LETTERS, SETS, type Spec, type Student, sameSpec } from "./sheet";

export const LIMITS = {
  tests: 30,
  title: 60,
  name: 60,
  students: 500,
  sheets: 500,
  marks: 100,
} as const;

/** In a key: this question counts for nobody. */
export const CANCELLED = "-";

export interface Sheet {
  id: number;
  /** With "?" for a digit that is not clear. */
  roll: string;
  /** Written by the teacher; the class list has the others. */
  name: string;
  /** 0 to 3 for sets A to D; -1 while it is not known, and always -1 in a test without sets. */
  set: number;
  answers: string;
  /** Questions the teacher still has to look at. */
  doubts: number[];
}

export interface Test {
  id: number;
  title: string;
  spec: Spec;
  /** One key, or four in a test with sets. "0" is a question without an answer yet. */
  keys: string[];
  right: number;
  /** Taken off for a wrong answer. */
  wrong: number;
  students: Student[];
  sheets: Sheet[];
}

export interface Work {
  tests: Test[];
  /** The id of the test that is open. */
  open: number;
}

export const newTest = (id: number): Test => ({
  id,
  title: "",
  spec: { questions: 20, choices: 4, digits: 3, sets: false },
  keys: ["0".repeat(20)],
  right: 1,
  wrong: 0,
  students: [],
  sheets: [],
});
export const emptyWork = (): Work => ({ tests: [newTest(1)], open: 1 });

export const titleOf = (test: Test): string => test.title.trim() || `Test ${test.id}`;

/** Another layout. Only a test without sheets can change; its key keeps the answers that still fit. */
export function changeSpec(test: Test, change: Partial<Spec>): Test {
  const spec = { ...test.spec, ...change };
  const all = 2 ** spec.choices;
  const keys = Array.from({ length: spec.sets ? 4 : 1 }, (_, set) =>
    [...(test.keys[set] ?? "").padEnd(spec.questions, "0").slice(0, spec.questions)]
      .map((mark) => (mark === CANCELLED || bitsOf(mark) < all ? mark : "0"))
      .join(""),
  );
  return { ...test, spec, keys };
}

export const bitsOf = (mark: string | null): number =>
  mark === null || mark === CANCELLED ? 0 : Number.parseInt(mark, 32) || 0;
export const packBits = (bits: readonly number[]): string =>
  bits.map((one) => one.toString(32)).join("");

/** "A", "AC", or nothing. */
export const lettersOf = (bits: number): string =>
  [...LETTERS].filter((_, index) => bits & (1 << index)).join("");

const replaceAt = (text: string, index: number, mark: string) =>
  text.slice(0, index) + mark + text.slice(index + 1);

// ---- The answer key -----------------------------------------------------------------------------

/** A key as a teacher types it: "ACBD(AC)-?". */
export const keyText = (key: string): string =>
  [...key]
    .map((mark) => {
      if (mark === CANCELLED) return CANCELLED;
      const letters = lettersOf(bitsOf(mark));
      return letters === "" ? "?" : letters.length > 1 ? `(${letters})` : letters;
    })
    .join("")
    .replace(/\?+$/, "")
    // In fives, so that a place is easy to find.
    .replace(/((?:\([A-E]+\)|[A-E?-]){5})(?=.)/g, "$1 ");

/** Reads a typed key: letters in order, or with their numbers, as in "1. A 2. C". */
export function readKey(text: string, spec: Spec): { key: string; problem: string } {
  const key = Array.from({ length: spec.questions }, () => "0");
  let at = 0;
  let problem = "";
  const last = LETTERS[spec.choices - 1] ?? "";
  const tokens = text.matchAll(/(\d+)[.):-]?|\(([^)]*)\)|([a-z])|([-?])|([^\s,;])/gi);
  for (const [whole, number, several, letter, sign] of tokens) {
    if (number) {
      at = Number(number) - 1;
      if (at < 0 || at >= spec.questions) problem ||= `This test has no question ${number}.`;
      continue;
    }
    const letters = (several ?? letter ?? "").toUpperCase().replace(/[\s,/]/g, "");
    let bits = 0;
    for (const one of letters) {
      const choice = LETTERS.indexOf(one);
      if (choice < 0 || choice >= spec.choices)
        problem ||= `“${one}” is not an answer of this test. Its answers are A to ${last}.`;
      else bits |= 1 << choice;
    }
    if (letters === "" && !sign) problem ||= `“${whole}” is not an answer.`;
    if (at >= spec.questions) problem ||= `This is more than the ${spec.questions} questions.`;
    if (at >= 0 && at < spec.questions) key[at] = sign === "-" ? CANCELLED : bits.toString(32);
    at += 1;
  }
  return { key: key.join(""), problem };
}

export const withKey = (test: Test, set: number, key: string): Test => ({
  ...test,
  keys: test.keys.map((one, index) => (index === set ? key : one)),
});

/** The numbers of the questions that have no right answer yet. */
export const missingOf = (key: string): number[] =>
  [...key].flatMap((mark, index) => (mark === "0" ? [index + 1] : []));

/** The key from a sheet the teacher filled in, and the numbers of the questions to check. */
export function keyFrom(
  test: Test,
  reading: Reading,
  set: number,
): { test: Test; check: number[] } {
  const target = test.spec.sets ? (reading.set >= 0 ? reading.set : set) : 0;
  const before = test.keys[target] ?? "";
  // What was cancelled stays so.
  const key = [...packBits(reading.answers)]
    .map((mark, index) => (before[index] === CANCELLED ? CANCELLED : mark))
    .join("");
  // Two filled circles are two right answers here; a faint one is to be looked at.
  const check = reading.doubts.filter(
    (question) => lettersOf(reading.answers[question] ?? 0).length < 2,
  );
  return { test: withKey(test, target, key), check: check.map((question) => question + 1) };
}

// ---- Sheets -------------------------------------------------------------------------------------

const plain = (roll: string) =>
  roll
    .trim()
    .replace(/^0+(?=.)/, "")
    .toLowerCase();

/** The name for a roll number, with or without zeros in front. */
export const studentOf = (test: Test, roll: string): Student | null =>
  roll.includes("?") || roll === ""
    ? null
    : (test.students.find((student) => plain(student.roll) === plain(roll)) ?? null);

export const nameOf = (test: Test, sheet: Sheet): string =>
  sheet.name.trim() || studentOf(test, sheet.roll)?.name || "";

/** How a sheet is called where it has to be told from the others. */
export function labelOf(test: Test, sheet: Sheet): string {
  const roll = test.spec.digits > 0 ? `Roll ${sheet.roll}` : `Sheet ${sheet.id}`;
  const name = nameOf(test, sheet);
  return name === "" ? roll : `${roll}, ${name}`;
}

/** What a teacher still has to say about a sheet. */
export function needsOf(test: Test, sheet: Sheet): { roll: boolean; set: boolean; all: number } {
  const roll = test.spec.digits > 0 && sheet.roll.includes("?");
  const set = test.spec.sets && sheet.set < 0;
  return { roll, set, all: sheet.doubts.length + (roll ? 1 : 0) + (set ? 1 : 0) };
}

const nextSheet = (test: Test) => Math.max(0, ...test.sheets.map((sheet) => sheet.id)) + 1;

export const sheetFrom = (test: Test, reading: Reading): Sheet => ({
  id: nextSheet(test),
  roll: reading.roll,
  name: "",
  set: test.spec.sets ? reading.set : -1,
  answers: packBits(reading.answers),
  doubts: reading.doubts,
});

/** How many questions two readings answer differently. */
export const differences = (a: string, b: string): number =>
  [...a].filter((mark, index) => mark !== b[index]).length;

/**
 * Whether a new sheet is there already: "same" when it is the very sheet that was read before, "roll"
 * when its number is taken by a sheet with other answers, "answers" when a sheet without a number
 * looks exactly like the last one.
 */
export function clashOf(
  test: Test,
  sheet: Sheet,
): { kind: "same" | "roll" | "answers"; other: Sheet } | null {
  if (test.spec.digits > 0) {
    if (sheet.roll.includes("?")) return null;
    const other = test.sheets.find((one) => plain(one.roll) === plain(sheet.roll));
    if (!other) return null;
    const near = differences(other.answers, sheet.answers) <= other.doubts.length;
    return { kind: near ? "same" : "roll", other };
  }
  const last = test.sheets.at(-1);
  return last && last.answers === sheet.answers ? { kind: "answers", other: last } : null;
}

export const addSheet = (test: Test, sheet: Sheet): Test => ({
  ...test,
  sheets: [...test.sheets, { ...sheet, id: nextSheet(test) }],
});
export const replaceSheet = (test: Test, id: number, sheet: Sheet): Test => ({
  ...test,
  sheets: test.sheets.map((one) => (one.id === id ? { ...sheet, id, name: one.name } : one)),
});
export const changeSheet = (test: Test, id: number, change: Partial<Sheet>): Test => ({
  ...test,
  sheets: test.sheets.map((one) => (one.id === id ? { ...one, ...change } : one)),
});
export const removeSheet = (test: Test, id: number): Test => ({
  ...test,
  sheets: test.sheets.filter((one) => one.id !== id),
});

/** The teacher's word on one question of a sheet. */
export const setAnswer = (sheet: Sheet, question: number, bits: number): Partial<Sheet> => ({
  answers: replaceAt(sheet.answers, question, bits.toString(32)),
  doubts: sheet.doubts.filter((one) => one !== question),
});

// ---- Scores -------------------------------------------------------------------------------------

export type Verdict = "right" | "wrong" | "empty" | "open" | "off";

/** What became of each question of a sheet. "off": it does not count. "open": not decided yet. */
export function verdictsOf(test: Test, sheet: Sheet): Verdict[] {
  const key = test.keys[test.spec.sets ? sheet.set : 0];
  return [...sheet.answers].map((mark, question) => {
    const right = key?.[question] ?? "0";
    if (right === CANCELLED || right === "0") return "off";
    if (sheet.doubts.includes(question)) return "open";
    const bits = bitsOf(mark);
    if (bits === 0) return "empty";
    // One answer is asked for: any one of the right ones, and no second.
    const single = (bits & (bits - 1)) === 0;
    return single && (bits & bitsOf(right)) !== 0 ? "right" : "wrong";
  });
}

export interface Score {
  right: number;
  wrong: number;
  empty: number;
  /** Null until everything on the sheet is decided. */
  marks: number | null;
  most: number;
}

const tidy = (value: number) => Math.round(value * 100) / 100;

export function scoreOf(test: Test, sheet: Sheet): Score {
  const verdicts = verdictsOf(test, sheet);
  const count = (kind: Verdict) => verdicts.filter((one) => one === kind).length;
  const [right, wrong, empty] = [count("right"), count("wrong"), count("empty")];
  const counted = verdicts.length - count("off");
  const { all } = needsOf(test, sheet);
  return {
    right,
    wrong,
    empty,
    marks: all > 0 || counted === 0 ? null : tidy(right * test.right - wrong * test.wrong),
    most: tidy(counted * test.right),
  };
}

export const percentOf = ({ marks, most }: Score): number | null =>
  marks === null || most === 0 ? null : Math.round((marks / most) * 1000) / 10;

/** The sheets as a list: by roll number, or in the order they were read. */
export const inOrder = (test: Test): Sheet[] =>
  test.spec.digits === 0
    ? test.sheets
    : [...test.sheets].sort((a, b) => a.roll.localeCompare(b.roll) || a.id - b.id);

export interface Summary {
  finished: number;
  open: number;
  average: number | null;
  best: number | null;
  lowest: number | null;
  /** Students of the class list without a sheet. */
  absent: Student[];
}

export function summaryOf(test: Test): Summary {
  const marks = test.sheets.flatMap((sheet) => {
    const score = scoreOf(test, sheet).marks;
    return score === null ? [] : [score];
  });
  const seen = new Set(test.sheets.map((sheet) => plain(sheet.roll)));
  return {
    finished: marks.length,
    open: test.sheets.length - marks.length,
    average:
      marks.length === 0 ? null : tidy(marks.reduce((sum, one) => sum + one, 0) / marks.length),
    best: marks.length === 0 ? null : Math.max(...marks),
    lowest: marks.length === 0 ? null : Math.min(...marks),
    absent: test.spec.digits === 0 ? [] : test.students.filter((one) => !seen.has(plain(one.roll))),
  };
}

export interface QuestionFacts {
  set: number;
  question: number;
  key: string;
  /** Sheets with a decided answer to it. */
  sheets: number;
  right: number;
  empty: number;
  /** How often each letter was filled. */
  chosen: number[];
}

/** What the class made of each question; each set on its own, for its questions stand in another order. */
export function questionFacts(test: Test): QuestionFacts[] {
  const read = test.sheets.map((sheet) => ({ sheet, verdicts: verdictsOf(test, sheet) }));
  return test.keys.flatMap((key, set) => {
    const mine = read.filter(({ sheet }) => !test.spec.sets || sheet.set === set);
    if (test.spec.sets && mine.length === 0) return [];
    return [...key].map((mark, question) => {
      const decided = mine.filter(({ sheet }) => !sheet.doubts.includes(question));
      const verdict = (kind: Verdict) =>
        decided.filter(({ verdicts }) => verdicts[question] === kind).length;
      return {
        set: test.spec.sets ? set : -1,
        question,
        key: mark,
        sheets: decided.length,
        right: verdict("right"),
        empty: decided.filter(({ sheet }) => bitsOf(sheet.answers[question] ?? "0") === 0).length,
        chosen: Array.from(
          { length: test.spec.choices },
          (_, choice) =>
            decided.filter(({ sheet }) => bitsOf(sheet.answers[question] ?? "0") & (1 << choice))
              .length,
        ),
      };
    });
  });
}

/** The questions most students got wrong, the hardest first. */
export const hardest = (facts: readonly QuestionFacts[], most = 10): QuestionFacts[] =>
  facts
    .filter((one) => bitsOf(one.key) !== 0 && one.sheets > 0 && one.right < one.sheets)
    .sort((a, b) => a.right / a.sheets - b.right / b.sheets || a.question - b.question)
    .slice(0, most);

export const setName = (set: number): string => SETS[set] ?? "";

// ---- Files --------------------------------------------------------------------------------------

const text = (value: string, tone: WriteCell["tone"] = "none"): WriteCell => ({
  text: value,
  tone,
});
const number = (value: number | null): WriteCell =>
  value === null
    ? text("To check", "warning")
    : {
        text: String(value),
        number: {
          value,
          decimals: Number.isInteger(value)
            ? 0
            : Math.min(2, String(value).split(".")[1]?.length ?? 0),
          grouped: false,
        },
      };
const sheetOf = (name: string, heads: string[], rows: WriteCell[][]): WriteSheet => ({
  name,
  rows: [{ cells: heads.map((head) => text(head, "header")) }, ...rows.map((cells) => ({ cells }))],
  columns: heads.length,
  frozenRows: 1,
});

const resultHeads = (test: Test) => [
  test.spec.digits > 0 ? "Roll number" : "Sheet",
  "Name",
  ...(test.spec.sets ? ["Set"] : []),
  "Right",
  "Wrong",
  "Empty",
  "Marks",
  "Out of",
  "Percent",
];

const resultCells = (test: Test, sheet: Sheet): WriteCell[] => {
  const score = scoreOf(test, sheet);
  return [
    // As text: a roll number keeps its zeros.
    text(test.spec.digits > 0 ? sheet.roll : String(sheet.id)),
    text(nameOf(test, sheet)),
    ...(test.spec.sets ? [text(setName(sheet.set) || "?")] : []),
    number(score.right),
    number(score.wrong),
    number(score.empty),
    number(score.marks),
    number(score.most),
    score.marks === null ? text("") : number(percentOf(score)),
  ];
};

export function workbookOf(test: Test): WriteSheet[] {
  const sheets = inOrder(test);
  const heads = resultHeads(test);
  const who = heads.slice(0, test.spec.sets ? 3 : 2);
  return [
    sheetOf(
      "Results",
      heads,
      sheets.map((sheet) => resultCells(test, sheet)),
    ),
    sheetOf(
      "Answers",
      [...who, ...Array.from({ length: test.spec.questions }, (_, index) => `Q${index + 1}`)],
      sheets.map((sheet) => {
        const verdicts = verdictsOf(test, sheet);
        return [
          ...resultCells(test, sheet).slice(0, who.length),
          ...[...sheet.answers].map((mark, question) =>
            sheet.doubts.includes(question)
              ? text(`${lettersOf(bitsOf(mark))}?`, "warning")
              : text(
                  lettersOf(bitsOf(mark)),
                  verdicts[question] === "right"
                    ? "added"
                    : verdicts[question] === "wrong"
                      ? "removed"
                      : "none",
                ),
          ),
        ];
      }),
    ),
    sheetOf(
      "Questions",
      [
        ...(test.spec.sets ? ["Set"] : []),
        "Question",
        "Right answer",
        "Sheets",
        "Right",
        "Right, percent",
        ...[...LETTERS].slice(0, test.spec.choices).map((letter) => `Chose ${letter}`),
        "Empty",
      ],
      questionFacts(test).map((one) => [
        ...(test.spec.sets ? [text(setName(one.set))] : []),
        number(one.question + 1),
        text(one.key === CANCELLED ? "Cancelled" : lettersOf(bitsOf(one.key)) || "Not given"),
        number(one.sheets),
        number(one.right),
        one.sheets === 0 || bitsOf(one.key) === 0
          ? text("")
          : number(Math.round((one.right / one.sheets) * 1000) / 10),
        ...one.chosen.map(number),
        number(one.empty),
      ]),
    ),
  ];
}

/** The results alone, for programs that read CSV. */
export const resultsCsv = (test: Test): string =>
  `\uFEFF${[
    resultHeads(test),
    ...inOrder(test).map((sheet) => resultCells(test, sheet).map((cell) => cell.text)),
  ]
    .map((row) => row.map(csvCell).join(","))
    .join("\r\n")}\r\n`;

// ---- The class list -----------------------------------------------------------------------------

const ROLL =
  /^(?:roll|roll\s*(?:no|number|num)\.?|no\.?|number|id|student\s*id|s\.?\s*no\.?|रोल|क्रमांक)$/i;
const NAME = /^(?:names?|student|student\s*name|full\s*name|नाम)$/i;
export const isClassColumn = (cell: string): boolean => ROLL.test(cell) || NAME.test(cell);

/** The students of a list; `problems` says what was left out. */
export function studentsFrom(
  rows: readonly (readonly string[])[],
  names: readonly string[],
  digits: number,
): { students: Student[]; problems: string[] } {
  const find = (one: RegExp) => names.findIndex((name) => one.test(name.trim()));
  const [roll, name] = find(ROLL) >= 0 || find(NAME) >= 0 ? [find(ROLL), find(NAME)] : [0, 1];
  const students: Student[] = [];
  const seen = new Set<string>();
  const twice: string[] = [];
  const unfit: string[] = [];
  let left = 0;
  for (const row of rows) {
    const student = {
      roll: (row[roll] ?? "").trim(),
      name: (row[name] ?? "").trim().slice(0, LIMITS.name),
    };
    if (student.roll === "") {
      if (student.name !== "") left += 1;
      continue;
    }
    if (!/^\d+$/.test(student.roll) || plain(student.roll).length > digits)
      unfit.push(student.roll);
    else if (seen.has(plain(student.roll))) twice.push(student.roll);
    else if (students.length >= LIMITS.students) left += 1;
    else {
      seen.add(plain(student.roll));
      students.push({ ...student, roll: plain(student.roll).padStart(digits, "0") });
    }
  }
  const some = (list: string[]) =>
    `${list.slice(0, 5).join(", ")}${list.length > 5 ? ` and ${list.length - 5} more` : ""}`;
  const problems: string[] = [];
  if (unfit.length > 0)
    problems.push(
      `Left out, because the sheet has room for roll numbers of up to ${digits} digits: ${some(unfit)}.`,
    );
  if (twice.length > 0) problems.push(`More than once in the list, taken once: ${some(twice)}.`);
  if (left > 0)
    problems.push(
      `${left} ${left === 1 ? "row" : "rows"} left out: without a roll number, or past ${LIMITS.students} students.`,
    );
  return { students, problems };
}

export const specText = (spec: Spec): string =>
  [
    `${spec.questions} questions`,
    `${spec.choices} choices`,
    spec.digits > 0 ? `${spec.digits} digits for the roll number` : "no roll number",
    spec.sets ? "sets A to D" : "one set",
  ].join(", ");

/** Why a sheet does not belong to this test, or nothing. */
export const wrongSheet = (test: Test, spec: Spec): string =>
  sameSpec(test.spec, spec)
    ? ""
    : `This sheet belongs to another test. It has ${specText(spec)}; the open test has ${specText(test.spec)}.`;
