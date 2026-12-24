// Work that follows what a visitor types, such as a preview made in a worker (ADR 0092). Cancelling
// the last preview for each new one is a trap: a worker that is still loading its fonts does not answer
// in time, the worker client then terminates it, and the new preview stops with it. So one job runs at
// a time, nothing is cancelled, and of the jobs asked for meanwhile only the newest runs.

import { STOPPED_INFO, WorkerJobError } from "./worker-client";

export interface Latest<Input> {
  /** Asks for this job. The answer of an older one is thrown away. */
  ask(input: Input): void;
  /** Wants no answer any more. */
  forget(): void;
}

const wasStopped = (error: unknown) =>
  error instanceof WorkerJobError && error.causeName === STOPPED_INFO.name;

export function createLatest<Input, Output>(
  run: (input: Input) => Promise<Output>,
  done: (output: Output) => void,
  failed: (error: unknown) => void,
): Latest<Input> {
  let wanted: { input: Input; tries: number } | null = null;
  let running = false;

  const work = async () => {
    running = true;
    while (wanted) {
      const job = wanted;
      job.tries++;
      try {
        const output = await run(job.input);
        if (wanted !== job) continue;
        wanted = null;
        done(output);
      } catch (error) {
        if (wanted !== job) continue;
        // Another job was cancelled and took the worker with it: a new worker starts for this one.
        if (wasStopped(error) && job.tries < 3) continue;
        wanted = null;
        failed(error);
      }
    }
    running = false;
  };

  return {
    ask(input) {
      wanted = { input, tries: 0 };
      if (!running) void work();
    },
    forget() {
      wanted = null;
    },
  };
}
