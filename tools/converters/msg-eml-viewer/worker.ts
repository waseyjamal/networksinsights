// fontkit's Indic shaper uses regenerator-runtime's generators: it must load first (ADR 0087).
import "regenerator-runtime/runtime.js";
import { documentToPdf, embedPicture } from "@networksinsights/tool-sdk/doc-worker";
import { HtmlTooLarge } from "@networksinsights/tool-sdk/html";
import { defineWorker, ToolError } from "@networksinsights/tool-sdk/worker";
import {
  composeEmail,
  type Email,
  EmailProblem,
  emailAt,
  type Job,
  type JobResult,
  LIMITS,
  MESSAGES,
  notesFor,
  problemMessage,
  readEmail,
  showEmail,
} from "./logic";

// The Web Worker of "Outlook MSG and EML Viewer" (ADR 0094). It reads the file and makes the safe view of
// it; nothing named in the email is ever fetched. pdf-lib and fontkit load only when an email is saved as
// a PDF, with the Noto fonts this site serves.

function read(bytes: Uint8Array): Email {
  try {
    return readEmail(bytes);
  } catch (caught) {
    if (caught instanceof EmailProblem) throw new ToolError(problemMessage(caught.problem));
    if (caught instanceof RangeError) throw new ToolError(MESSAGES.damaged);
    throw caught;
  }
}

/** The last email read: saving it as a PDF does not read it again. */
let kept: { key: string; email: Email } | null = null;

async function open(file: File): Promise<Email> {
  const key = `${file.name}/${file.size}/${file.lastModified}`;
  if (kept?.key !== key) kept = { key, email: read(new Uint8Array(await file.arrayBuffer())) };
  return kept.email;
}

defineWorker<Job, JobResult>(async (job, { progress, signal }) => {
  const email = await open(job.file);
  signal.throwIfAborted();
  try {
    if (job.kind === "read") return { kind: "read", email: showEmail(email) };
    const chosen = emailAt(email, job.path);
    if (!chosen) throw new ToolError(MESSAGES.pdfFailed);
    const [lib, { default: fontkit }] = await Promise.all([
      import("pdf-lib"),
      import("@pdf-lib/fontkit"),
    ]);
    const composed = composeEmail(chosen, job);
    const made = await documentToPdf(
      lib,
      async () => {
        const pdf = await lib.PDFDocument.create();
        pdf.registerFontkit(fontkit);
        return pdf;
      },
      composed.document,
      {
        title: composed.document.title,
        maxPages: LIMITS.maxPages,
        async pictures(pdf) {
          const images = new Map<string, Awaited<ReturnType<typeof embedPicture>>>();
          for (const [target, index] of composed.pictures) {
            const file = chosen.attachments[index];
            images.set(target, file ? await embedPicture(pdf, file.bytes) : null);
          }
          return images;
        },
      },
      { progress, signal },
    );
    return {
      kind: "pdf",
      bytes: made.bytes,
      pages: made.pages,
      notes: notesFor({ blocked: composed.blocked, cut: made.cut, missing: made.missing }),
    };
  } catch (caught) {
    if (caught instanceof HtmlTooLarge) throw new ToolError(MESSAGES.tooMany);
    throw caught;
  }
});
