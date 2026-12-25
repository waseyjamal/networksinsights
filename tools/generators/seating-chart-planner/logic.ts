import type { ListSheet } from "@networksinsights/tool-sdk/lists";
import type { Plan } from "./seating";

// The parts of "Seating Chart Planner" (ADR 0096): seating.ts holds the room, the guests and the rules,
// fill.ts seats everyone, and drawing.ts draws the room and the lists. This file names the jobs between
// the page and its worker. Pure: no DOM, no network, no top-level statements.

export * from "./drawing";
export * from "./fill";
export * from "./seating";

export type Job =
  | { kind: "open"; file: File }
  | { kind: "fill"; plan: Plan; seed: number }
  | { kind: "preview" | "pdf" | "png"; plan: Plan };

export type JobResult =
  | { kind: "open"; sheets: ListSheet[] }
  | { kind: "fill"; plan: Plan; left: number[] }
  | {
      kind: "preview";
      picture: Blob | null;
      width: number;
      height: number;
      smallest: number | null;
      left: number;
      top: number;
      missing: Record<string, number>;
    }
  | { kind: "pdf"; bytes: Uint8Array<ArrayBuffer>; pages: number }
  | { kind: "png"; picture: Blob };
