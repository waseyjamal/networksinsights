import type { Timetable, View } from "./timetable";

// The parts of "School Timetable Maker" (ADR 0096): timetable.ts holds the week, reads the timetables
// of teachers and rooms out of it and finds the clashes; drawing.ts draws one and writes the workbook.
// This file names the jobs between the page and its worker. Pure: no DOM, no network, no top-level
// statements.

export * from "./drawing";
export * from "./timetable";

/** What a file holds: the timetable shown, or all of one kind. */
export const PRINTS = ["shown", "class", "teacher", "room"] as const;
export type Print = (typeof PRINTS)[number];

export type Job =
  | { kind: "preview" | "png"; table: Timetable; view: View }
  | { kind: "pdf"; table: Timetable; views: View[] }
  | { kind: "xlsx"; table: Timetable };

export type JobResult =
  | {
      kind: "preview";
      picture: Blob | null;
      width: number;
      height: number;
      smallest: number | null;
      missing: Record<string, number>;
    }
  | { kind: "pdf" | "xlsx"; bytes: Uint8Array<ArrayBuffer> }
  | { kind: "png"; picture: Blob };
