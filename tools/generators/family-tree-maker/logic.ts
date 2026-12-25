import type { DrawnFamily } from "./drawing";
import type { Family, Person } from "./family";
import type { Read } from "./gedcom";

// The parts of "Family Tree Maker" (ADR 0096): family.ts holds the people and their ties, gedcom.ts
// reads and writes GEDCOM files, and drawing.ts draws the tree. This file names the jobs between the
// page and its worker. Pure: no DOM, no network, no top-level statements.

export { drawFamily, labelOf, TooMany } from "./drawing";
export * from "./family";
export * from "./gedcom";

export const PHOTO_LIMITS = {
  /** The largest photo opened, in bytes. */
  bytes: 30 * 1024 * 1024,
  /** The side of the small square kept of it, in pixels: 0.7 inches at 300 dots an inch. */
  side: 200,
} as const;

export const MESSAGES = {
  photo: "This photo could not be read. Use a JPG, PNG or WebP picture.",
  photoSize: "This photo is larger than 30 MB. Choose a smaller one.",
} as const;

/** A name for the files, from the title or the person in the middle. */
export function fileName(family: Family, center: Person | null): string {
  return (
    family.heading.trim() ||
    (center?.surname.trim() ? `${center.surname.trim()} family tree` : "family-tree")
  );
}

export type Job =
  | { kind: "gedcom"; file: File }
  | { kind: "photo"; file: File }
  | { kind: "preview" | "pdf" | "png" | "write"; family: Family; year: number };

export type JobResult =
  | ({ kind: "gedcom" } & Read)
  | { kind: "photo"; photo: string }
  | { kind: "write"; text: string }
  | {
      kind: "preview";
      picture: Blob | null;
      width: number;
      height: number;
      smallest: number | null;
      cards: DrawnFamily["cards"];
      shown: number;
      missing: Record<string, number>;
    }
  | { kind: "pdf"; bytes: Uint8Array<ArrayBuffer> }
  | { kind: "png"; picture: Blob };
