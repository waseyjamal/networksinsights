import { OfficeError, openOffice } from "@networksinsights/tool-sdk/office";
import { defineWorker, ToolError } from "@networksinsights/tool-sdk/worker";
import { Inflate, type Zippable, zipSync } from "fflate";
import {
  ARCHIVE_LIMITS,
  convertDocument,
  type Job,
  type JobResult,
  MESSAGES,
  packageMessage,
  run,
  scanFonts,
} from "./logic";

// The Web Worker of "Kruti Dev to Unicode Converter" (ADR 0064, ADR 0093). A .docx is a ZIP: its index
// is checked with the tool SDK before anything is unpacked. The parts with converted text are replaced
// and every other part goes into the new file as it came out of the old one. Nothing leaves the device.

/** Runs one step of reading the package, wording its problem for the visitor. */
function guard<T>(step: () => T): T {
  try {
    return step();
  } catch (caught) {
    if (caught instanceof OfficeError) throw new ToolError(packageMessage(caught.problem));
    throw caught;
  }
}

/** Kinds of part that are compressed already. */
const PACKED = /\.(?:png|jpe?g|gif|emz|wmz|mp4|zip|docx|xlsx|pptx)$/i;

defineWorker<Job, JobResult>(async (job, { progress, signal }) => {
  if (job.kind === "text") return { kind: "text", text: run(job.input) };
  const bytes = new Uint8Array(await job.file.arrayBuffer());
  const office = guard(() => openOffice(bytes, ARCHIVE_LIMITS, Inflate));
  const texts = new Map<string, string | null>();
  const part = (path: string): string | null => {
    let text = texts.get(path);
    if (text === undefined) {
      text = guard(() => office.text(path));
      texts.set(path, text);
    }
    return text;
  };
  const scan = scanFonts(part);
  if (!scan.ok)
    throw new ToolError(scan.problem === "notWord" ? MESSAGES.notDocx : MESSAGES.damaged);
  if (job.kind === "scan") return { kind: "scan", fonts: scan.fonts };
  signal.throwIfAborted();

  progress({ done: 1, total: 3, stage: "Converting the text" });
  const converted = convertDocument(part, {
    fonts: new Set(job.fonts.map((font) => font.toLowerCase())),
    font: job.font,
    hindiDigits: job.hindiDigits,
  });
  if (!converted) throw new ToolError(MESSAGES.damaged);
  signal.throwIfAborted();

  progress({ done: 2, total: 3, stage: "Writing the new file" });
  const encoder = new TextEncoder();
  const files: Zippable = {};
  for (const name of office.names) {
    if (name.endsWith("/")) continue;
    const changed = converted.parts.get(name);
    const data = changed === undefined ? guard(() => office.bytes(name)) : encoder.encode(changed);
    if (data) files[name] = [data, { level: PACKED.test(name) ? 0 : 6 }];
  }
  const after = scanFonts((path) => converted.parts.get(path) ?? part(path));
  const sample = after.ok
    ? (after.fonts.find((use) => use.font.toLowerCase() === job.font.toLowerCase())?.sample ?? "")
    : "";
  return {
    kind: "convert",
    bytes: zipSync(files) as Uint8Array<ArrayBuffer>,
    characters: converted.characters,
    sample,
  };
});
