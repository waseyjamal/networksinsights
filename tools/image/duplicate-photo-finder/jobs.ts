// What ui.tsx asks worker.ts to do, and what comes back.

import type { Print } from "./logic";

export interface Job {
  file: File;
  /** Whether to read the whole file for a digest: only files of one size can be the same. */
  digest: boolean;
}

export interface JobResult {
  print: Print;
  /** A small JPG to show. */
  picture: Blob;
  /** SHA-256 in hex, or "". */
  digest: string;
}
