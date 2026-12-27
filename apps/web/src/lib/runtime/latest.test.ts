import { describe, expect, it, vi } from "vitest";
import { createLatest } from "./latest";
import { STOPPED_INFO, WorkerJobError } from "./worker-client";

/** Jobs that end when the test says so. */
function jobs() {
  const started: string[] = [];
  const ends: { resolve: (text: string) => void; reject: (error: unknown) => void }[] = [];
  const run = (input: string) => {
    started.push(input);
    return new Promise<string>((resolve, reject) => ends.push({ resolve, reject }));
  };
  const done = vi.fn();
  const failed = vi.fn();
  return { started, ends, done, failed, latest: createLatest(run, done, failed) };
}
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("createLatest", () => {
  it("runs one job at a time, and of those asked for meanwhile only the newest", async () => {
    const { started, ends, done, latest } = jobs();
    latest.ask("a");
    latest.ask("ab");
    latest.ask("abc");
    expect(started).toEqual(["a"]);
    ends[0]?.resolve("A");
    await settled();
    // The answer for "a" is old: nobody hears it.
    expect(done).not.toHaveBeenCalled();
    expect(started).toEqual(["a", "abc"]);
    ends[1]?.resolve("ABC");
    await settled();
    expect(done.mock.calls).toEqual([["ABC"]]);
    latest.ask("next");
    expect(started).toEqual(["a", "abc", "next"]);
  });

  it("starts again when the worker was stopped for another job", async () => {
    const { started, ends, done, failed, latest } = jobs();
    latest.ask("a");
    ends[0]?.reject(new WorkerJobError(STOPPED_INFO));
    await settled();
    expect(started).toEqual(["a", "a"]);
    ends[1]?.resolve("A");
    await settled();
    expect(done).toHaveBeenCalledWith("A");
    expect(failed).not.toHaveBeenCalled();
  });

  it("gives up after three tries, and tells any other failure at once", async () => {
    const { started, ends, failed, latest } = jobs();
    latest.ask("a");
    for (let at = 0; at < 3; at++) {
      ends[at]?.reject(new WorkerJobError(STOPPED_INFO));
      await settled();
    }
    expect(started).toHaveLength(3);
    expect(failed).toHaveBeenCalledTimes(1);
    latest.ask("b");
    ends[3]?.reject(new Error("broken"));
    await settled();
    expect(started).toHaveLength(4);
    expect(failed).toHaveBeenCalledTimes(2);
  });

  it("forgets", async () => {
    const { ends, done, failed, latest } = jobs();
    latest.ask("a");
    latest.forget();
    ends[0]?.resolve("A");
    await settled();
    expect(done).not.toHaveBeenCalled();
    expect(failed).not.toHaveBeenCalled();
  });
});
