import type { ListSheet } from "@networksinsights/tool-sdk/lists";
import type { DrawnPlan } from "./drawing";
import type { Plan } from "./plan";

// The parts of "Gantt Chart Maker" (ADR 0096): plan.ts holds the tasks and works out the dates,
// list.ts reads and writes spreadsheets, and drawing.ts draws the chart. This file names the jobs
// between the page and its worker. Pure: no DOM, no network, no top-level statements.

export { drawPlan, scaleFor } from "./drawing";
export * from "./list";
export * from "./plan";

export type Job =
  | { kind: "open"; file: File }
  | { kind: "preview" | "pdf" | "png" | "xlsx"; plan: Plan; today: string };

export type JobResult =
  | { kind: "open"; sheets: ListSheet[] }
  | {
      kind: "preview";
      picture: Blob | null;
      width: number;
      height: number;
      smallest: number | null;
      rows: DrawnPlan["rows"];
      missing: Record<string, number>;
    }
  | { kind: "pdf" | "xlsx"; bytes: Uint8Array<ArrayBuffer> }
  | { kind: "png"; picture: Blob };
