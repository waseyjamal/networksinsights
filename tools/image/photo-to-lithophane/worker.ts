import { defineWorker, ToolError } from "@networksinsights/tool-sdk/worker";
import { checkSettings, makeStl, type Plan, type Settings } from "./logic";

// The Web Worker of "Photo to Lithophane STL" (ADR 0099): it turns the photo's pixels into a closed
// solid and writes it as a binary STL file. Nothing leaves the device.

export interface Job {
  photo: { data: Uint8ClampedArray; width: number; height: number };
  settings: Settings;
}
export interface JobResult {
  bytes: Uint8Array<ArrayBuffer>;
  plan: Plan;
}

defineWorker<Job, JobResult>(async ({ photo, settings }, { signal }) => {
  const { problems } = checkSettings(settings, photo);
  const [problem] = Object.values(problems);
  if (problem) throw new ToolError(problem);
  signal.throwIfAborted();
  return makeStl(photo, settings);
});
