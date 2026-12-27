// What ui.tsx asks worker.ts to do, and what comes back.

import type { ListSheet } from "@networksinsights/tool-sdk/lists";
import type { ChartOptions } from "./chart";
import type { Pattern, Settings, Thread } from "./logic";

export type Job =
  | { kind: "open"; file: File }
  | {
      kind: "pattern";
      /** One pixel for each stitch. */
      photo: { data: Uint8ClampedArray; width: number; height: number };
      settings: Settings;
      threads: readonly Thread[] | null;
    }
  | { kind: "pdf"; pattern: Pattern; options: ChartOptions };

export type JobResult =
  | { kind: "open"; sheets: ListSheet[] }
  | { kind: "pattern"; pattern: Pattern }
  | {
      kind: "pdf";
      bytes: Uint8Array<ArrayBuffer>;
      pages: number;
      /** Letters no font here has, by script. */
      missing: Readonly<Record<string, number>>;
    };
