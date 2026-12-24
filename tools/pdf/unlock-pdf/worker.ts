import { init, type WrappedPdfiumModule } from "@embedpdf/pdfium";
import {
  ERROR_PASSWORD,
  pdfiumLoader,
  savedCopy,
  withPdf,
} from "@networksinsights/tool-sdk/pdfium-worker";
import { type Reading, readTexts } from "@networksinsights/tool-sdk/pdfjs-worker";
import { defineWorker, ToolError } from "@networksinsights/tool-sdk/worker";
import { getDocument } from "pdfjs-dist";
// @ts-expect-error: pdfjs-dist ships no type declarations for its worker module.
import * as pdfjsWorker from "pdfjs-dist/build/pdf.worker.min.mjs";
import { type Job, type JobResult, MESSAGES, type ProtectionKind, verified } from "./logic";

// The Web Worker of "Unlock PDF" (ADR 0057, ADR 0062). PDFium, compiled to WebAssembly by
// @embedpdf/pdfium, opens the PDF with the password the visitor typed. It never tries another
// password. A PDF that asks for a password to open is opened with it; a PDF that opens freely
// but limits printing or changes must be given its owner password. PDFium then removes the
// protection and saves a copy. PDF.js opens that copy with no password and reads every page:
// the copy is given back only when its pages and text match the original's, read by PDF.js with
// the password. A PDF's own scripts never run.

(globalThis as { pdfjsWorker?: unknown }).pdfjsWorker = pdfjsWorker;

type Pdfium = WrappedPdfiumModule;

const pdfium = pdfiumLoader(init);

/** Opens the PDF with the typed password, removes its protection and saves a copy. */
function unlock(
  module: Pdfium,
  bytes: Uint8Array,
  password: string,
): { bytes: Uint8Array; kind: ProtectionKind; pages: number } {
  return withPdf(module, bytes, (open) => {
    // First without a password: a PDF that opens freely is either unprotected or owner-locked.
    let handle = open("");
    let kind: ProtectionKind;
    if (handle) {
      if (module.FPDF_GetSecurityHandlerRevision(handle) === -1) {
        throw new ToolError(MESSAGES.notProtected);
      }
      if (!module.EPDF_UnlockOwnerPermissions(handle, password)) {
        throw new ToolError(MESSAGES.wrongPassword);
      }
      kind = "owner";
    } else {
      const code = module.FPDF_GetLastError();
      if (code !== ERROR_PASSWORD) throw new ToolError(MESSAGES.unreadable);
      handle = open(password);
      if (!handle) {
        throw new ToolError(
          module.FPDF_GetLastError() === ERROR_PASSWORD
            ? MESSAGES.wrongPassword
            : MESSAGES.unreadable,
        );
      }
      kind = "open";
    }
    if (!module.EPDF_RemoveEncryption(handle)) throw new ToolError(MESSAGES.failed);
    const copy = savedCopy(module, handle);
    if (!copy) throw new ToolError(MESSAGES.failed);
    return { bytes: copy, kind, pages: module.FPDF_GetPageCount(handle) };
  });
}

defineWorker<Job, JobResult>(async (job, { progress, signal }) => {
  progress({ done: 0, total: 3, stage: "Opening" });
  const bytes = new Uint8Array(await job.file.arrayBuffer());
  const module = await pdfium();
  signal.throwIfAborted();
  const unlocked = unlock(module, bytes, job.password);
  progress({ done: 1, total: 3, stage: "Checking" });
  let original: Reading;
  let copy: Reading;
  try {
    original = await readTexts(getDocument, bytes, job.password);
    signal.throwIfAborted();
    progress({ done: 2, total: 3, stage: "Checking" });
    copy = await readTexts(getDocument, unlocked.bytes);
  } catch {
    throw new ToolError(MESSAGES.notVerified);
  }
  if (!verified(original, copy)) throw new ToolError(MESSAGES.notVerified);
  progress({ done: 3, total: 3 });
  return unlocked;
});
