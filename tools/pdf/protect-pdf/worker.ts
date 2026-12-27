import { init, type WrappedPdfiumModule } from "@embedpdf/pdfium";
import {
  ERROR_PASSWORD,
  pdfiumLoader,
  savedCopy,
  withPdf,
} from "@networksinsights/tool-sdk/pdfium-worker";
import { type Reading, readTexts, sameReading } from "@networksinsights/tool-sdk/pdfjs-worker";
import { defineWorker, ToolError } from "@networksinsights/tool-sdk/worker";
import { getDocument } from "pdfjs-dist";
// @ts-expect-error: pdfjs-dist ships no type declarations for its worker module.
import * as pdfjsWorker from "pdfjs-dist/build/pdf.worker.min.mjs";
import {
  type Job,
  type JobResult,
  type Lock,
  MESSAGES,
  passwordsOf,
  permissionBits,
} from "./logic";

// The Web Worker of "Protect PDF with Password" (ADR 0090, ADR 0094). PDFium, compiled to WebAssembly,
// encrypts the PDF with AES-256 and saves a copy. The copy is given back only after three checks: PDFium
// opens it with the password and finds the limits asked for, PDF.js is refused without the password, and
// PDF.js reads the same text on every page as in the original. Passwords are kept nowhere.

(globalThis as { pdfjsWorker?: unknown }).pdfjsWorker = pdfjsWorker;

const pdfium = pdfiumLoader(init);

/** Opens the PDF with no password, or says why it does not open. */
function opened(module: WrappedPdfiumModule, handle: number): number {
  if (handle) return handle;
  throw new ToolError(
    module.FPDF_GetLastError() === ERROR_PASSWORD ? MESSAGES.alreadyOpen : MESSAGES.unreadable,
  );
}

function lockCopy(module: WrappedPdfiumModule, bytes: Uint8Array, lock: Lock) {
  const { user, owner } = passwordsOf(lock);
  const bits = permissionBits(lock.allowed);
  const made = withPdf(module, bytes, (open) => {
    const handle = opened(module, open(""));
    if (module.EPDF_IsEncrypted(handle)) throw new ToolError(MESSAGES.alreadyLimits);
    const pages = module.FPDF_GetPageCount(handle);
    if (!module.EPDF_SetEncryption(handle, user, owner, bits)) throw new ToolError(MESSAGES.failed);
    const copy = savedCopy(module, handle);
    if (!copy) throw new ToolError(MESSAGES.failed);
    return { copy, pages };
  });
  const right = withPdf(module, made.copy, (open) => {
    if (user !== "" && open("")) return false;
    const handle = open(user);
    return (
      handle !== 0 &&
      // Revision 6 is AES-256 as ISO 32000-2 defines it.
      module.FPDF_GetSecurityHandlerRevision(handle) === 6 &&
      (module.FPDF_GetDocUserPermissions(handle) | 0) === bits
    );
  });
  if (!right) throw new ToolError(MESSAGES.notVerified);
  return made;
}

defineWorker<Job, JobResult>(async (job, { progress, signal }) => {
  progress({ done: 0, total: 3, stage: "Opening" });
  const bytes = new Uint8Array(await job.file.arrayBuffer());
  const module = await pdfium();
  signal.throwIfAborted();
  if (job.kind === "inspect")
    return withPdf(module, bytes, (open) => {
      const handle = open("");
      if (!handle && module.FPDF_GetLastError() === ERROR_PASSWORD)
        return { kind: "inspect", pages: 0, signatures: 0, protection: "open" };
      opened(module, handle);
      return {
        kind: "inspect",
        pages: module.FPDF_GetPageCount(handle),
        signatures: Math.max(0, module.FPDF_GetSignatureCount(handle)),
        protection: module.EPDF_IsEncrypted(handle) ? "limits" : "none",
      };
    });

  const { copy, pages } = lockCopy(module, bytes, job.lock);
  progress({ done: 1, total: 3, stage: "Checking the locked copy" });
  let before: Reading;
  let after: Reading;
  try {
    if (job.lock.open !== "" && !(await readTexts(getDocument, copy)).locked)
      throw new ToolError(MESSAGES.notVerified);
    signal.throwIfAborted();
    before = await readTexts(getDocument, bytes);
    signal.throwIfAborted();
    progress({ done: 2, total: 3, stage: "Checking the locked copy" });
    after = await readTexts(getDocument, copy, job.lock.open || undefined);
  } catch (caught) {
    signal.throwIfAborted();
    if (caught instanceof ToolError) throw caught;
    throw new ToolError(MESSAGES.notVerified);
  }
  if (!sameReading(before, after)) throw new ToolError(MESSAGES.notVerified);
  progress({ done: 3, total: 3 });
  return { kind: "protect", bytes: copy, pages };
});
