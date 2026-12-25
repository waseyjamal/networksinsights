import type { DrawnTournament } from "./drawing";
import type { Tournament } from "./tournament";

// The parts of "Tournament Bracket Maker" (ADR 0096): tournament.ts makes the matches out of the teams
// and moves the winners on; drawing.ts draws the bracket or the league. This file names the jobs
// between the page and its worker. Pure: no DOM, no network, no top-level statements.

export * from "./drawing";
export * from "./tournament";

export interface Job {
  kind: "preview" | "pdf" | "png";
  tournament: Tournament;
}

export type JobResult =
  | {
      kind: "preview";
      picture: Blob | null;
      width: number;
      height: number;
      smallest: number | null;
      matches: DrawnTournament["matches"];
      missing: Record<string, number>;
    }
  | { kind: "pdf"; bytes: Uint8Array<ArrayBuffer> }
  | { kind: "png"; picture: Blob };
