import { listFrom } from "@networksinsights/tool-sdk/chart-worker";
import { defineWorker } from "@networksinsights/tool-sdk/worker";
import { Inflate } from "fflate";
import type { Job, JobResult } from "./logic";

// The Web Worker of "Quiz Board with Scores and Buzzer": it opens an Excel or CSV file of questions.
// Nothing leaves the device.

defineWorker<Job, JobResult>(async ({ file }) => ({ sheets: await listFrom(file, Inflate) }));
