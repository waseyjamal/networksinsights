import { decodeText } from "@networksinsights/tool-sdk/csv";
import { OfficeError, openOffice } from "@networksinsights/tool-sdk/office";
import { defineWorker, ToolError } from "@networksinsights/tool-sdk/worker";
import { Inflate } from "fflate";
import { packageMessage, scriptOf } from "./document";
import { ARCHIVE_LIMITS, fileProblem, type Job, type JobResult, LIMITS, MESSAGES } from "./logic";

// The Web Worker of "Teleprompter": it reads the words of a .txt or .docx file. A .docx is a ZIP, whose
// index is checked with the tool SDK before anything is unpacked (ADR 0064). Nothing leaves the device.

function wordScript(bytes: Uint8Array): string {
  try {
    const script = scriptOf(openOffice(bytes, ARCHIVE_LIMITS, Inflate).text);
    if (!script.ok) throw new ToolError(script.message);
    return script.text;
  } catch (caught) {
    if (caught instanceof OfficeError) throw new ToolError(packageMessage(caught.problem));
    throw caught;
  }
}

defineWorker<Job, JobResult>(async ({ file }) => {
  const problem = fileProblem(file);
  if (problem) throw new ToolError(problem);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const text = /\.docx$/i.test(file.name) ? wordScript(bytes) : decodeText(bytes);
  if (text.trim() === "") throw new ToolError(MESSAGES.empty);
  if (text.length > LIMITS.maxCharacters) throw new ToolError(MESSAGES.tooLong);
  return { text };
});
