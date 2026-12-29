// Pure logic of "Test Paper Checker" (ADR 0104): the sheet and how it is drawn (sheet.ts), reading it
// from a picture (reader.ts), reading it from a camera (live.ts), keys, scores and files (marking.ts),
// and the kept work. No DOM, no network and no top-level statements (docs/tool-contract.md).

import type { ListSheet } from "@networksinsights/tool-sdk/lists";
import {
  asFlag,
  asList,
  asNumber,
  asRecord,
  asText,
  asWhole,
  BadWork,
  MAX_ID,
  uniqueIds,
} from "@networksinsights/tool-sdk/saved-work";
import { LIMITS, type Sheet, type Test, type Work } from "./marking";
import type { Gray, Reading } from "./reader";
import {
  CHOICES,
  DIGITS,
  type Paper,
  QUESTIONS,
  type Spec,
  type Spot,
  type Student,
} from "./sheet";

export * from "./live";
export * from "./marking";
export * from "./reader";
export * from "./sheet";

/** What the tool accepts. Keep it in step with `input` in tool.config.ts. */
export interface Input {
  title: string;
  questions: number;
  choices: number;
  students: { roll: string; name: string }[];
}

export interface Pixels {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

/** A sheet that counts, with its straightened picture. */
export interface ReadSheet {
  reading: Reading;
  flat: Gray;
}

export type Job =
  /** A photo, or a picture of the camera; `fresh` is the first one since it started. */
  | { kind: "read"; image: Pixels; from: "photo" | "camera"; fresh?: boolean }
  | { kind: "print"; spec: Spec; paper: Paper; title: string; students: Student[] }
  | { kind: "results"; test: Test; as: "xlsx" | "csv" }
  | { kind: "class"; rows: string[][]; names: string[]; digits: number }
  | { kind: "list"; file: File };

export type JobResult =
  | { kind: "read"; corners: Spot[] | null; sheet: ReadSheet | null }
  | { kind: "print" | "results"; bytes: Uint8Array<ArrayBuffer> }
  | { kind: "class"; students: Student[]; problems: string[] }
  | { kind: "list"; sheets: ListSheet[] };

export const VERSION = 1;

/** The longest side of a picture that is read: more is slower and reads no better. */
export const READ_SIDE = { camera: 1280, photo: 1800 } as const;

const asOneOfNumbers = <T extends number>(value: unknown, options: readonly T[]): T => {
  const found = options.find((one) => one === value);
  if (typeof found === "undefined") throw new BadWork();
  return found;
};

const asMarks = (value: unknown, length: number, allowed: RegExp): string => {
  const marks = asText(value, length);
  if (marks.length !== length || !allowed.test(marks)) throw new BadWork();
  return marks;
};

function readTest(value: unknown): Test {
  const test = asRecord<Test>(value);
  const raw = asRecord<Spec>(test.spec);
  const spec: Spec = {
    questions: asOneOfNumbers(raw.questions, QUESTIONS),
    choices: asOneOfNumbers(raw.choices, CHOICES),
    digits: asOneOfNumbers(raw.digits, DIGITS),
    sets: asFlag(raw.sets),
  };
  const marks = spec.choices === 4 ? "0-9a-f" : "0-9a-v";
  const keys = asList(test.keys, 4, (key) =>
    asMarks(key, spec.questions, new RegExp(`^[${marks}-]*$`)),
  );
  if (keys.length !== (spec.sets ? 4 : 1)) throw new BadWork();
  return {
    id: asWhole(test.id, 1, MAX_ID),
    title: asText(test.title, LIMITS.title),
    spec,
    keys,
    right: asNumber(test.right, 0.25, LIMITS.marks),
    wrong: asNumber(test.wrong, 0, LIMITS.marks),
    students: asList(test.students, LIMITS.students, (item) => {
      const student = asRecord<Student>(item);
      return { roll: asText(student.roll, 6), name: asText(student.name, LIMITS.name) };
    }),
    sheets: uniqueIds(
      asList(test.sheets, LIMITS.sheets, (item) => {
        const sheet = asRecord<Sheet>(item);
        return {
          id: asWhole(sheet.id, 1, MAX_ID),
          roll: asRoll(sheet.roll, spec.digits),
          name: asText(sheet.name, LIMITS.name),
          set: asWhole(sheet.set, -1, spec.sets ? 3 : -1),
          answers: asMarks(sheet.answers, spec.questions, new RegExp(`^[${marks}]*$`)),
          doubts: [
            ...new Set(
              asList(sheet.doubts, spec.questions, (one) => asWhole(one, 0, spec.questions - 1)),
            ),
          ],
        };
      }),
    ),
  };
}

const asRoll = (value: unknown, digits: number): string => {
  const roll = asText(value, digits);
  if (roll.length !== digits || !/^[\d?]*$/.test(roll)) throw new BadWork();
  return roll;
};

/** The kept work, field by field; anything wrong refuses it whole. */
export function readWork(data: unknown): Work {
  const work = asRecord<Work>(data);
  const tests = uniqueIds(asList(work.tests, LIMITS.tests, readTest));
  const open = asWhole(work.open, 1, MAX_ID);
  if (!tests.some((test) => test.id === open)) throw new BadWork();
  return { tests, open };
}
