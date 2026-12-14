import { defineWorker, ToolError } from "@networksinsights/tool-sdk/worker";
import { zipSync } from "fflate";
import {
  checkGrid,
  type Job,
  type JobResult,
  LIMITS,
  MESSAGES,
  OUTPUT_FORMATS,
  pieces,
  QUALITY,
} from "./logic";

// The Web Worker of Image Grid Splitter (ADR 0051). createImageBitmap decodes the picture (with
// its EXIF orientation), each piece is drawn on an OffscreenCanvas of its own size and encoded
// with convertToBlob, and fflate packs the pieces into a ZIP without compressing them again,
// since pictures are compressed already (ADR 0064). Nothing is uploaded.

defineWorker<Job, JobResult>(async (job, { progress, signal }) => {
  const gridError = checkGrid(job.rows, job.columns);
  if (gridError) throw new ToolError(gridError);
  const { mime, label } = OUTPUT_FORMATS[job.format];
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(job.file);
  } catch {
    throw new ToolError(MESSAGES.unreadable);
  }
  try {
    const { width, height } = bitmap;
    if (width * height > LIMITS.maxPixels) throw new ToolError(MESSAGES.tooManyPixels);
    if (width < job.columns || height < job.rows) throw new ToolError(MESSAGES.tooSmall);
    const plan = pieces(width, height, job.rows, job.columns, job.name, job.format, job.order);
    const total = plan.length + 1;
    const out: JobResult["pieces"] = [];
    const files: Record<string, Uint8Array> = {};
    for (const [index, piece] of plan.entries()) {
      signal.throwIfAborted();
      progress({ done: index, total, stage: `Cutting piece ${index + 1} of ${plan.length}` });
      const canvas = new OffscreenCanvas(piece.width, piece.height);
      const context = canvas.getContext("2d");
      if (!context) throw new ToolError(MESSAGES.failed);
      if (job.format === "jpg") {
        // JPG has no transparency: transparent areas become white rather than black.
        context.fillStyle = "white";
        context.fillRect(0, 0, piece.width, piece.height);
      }
      context.drawImage(
        bitmap,
        piece.x,
        piece.y,
        piece.width,
        piece.height,
        0,
        0,
        piece.width,
        piece.height,
      );
      const blob = await canvas.convertToBlob({ type: mime, quality: QUALITY });
      // A browser without an encoder for the type gives PNG instead of an error.
      if (blob.type !== mime) throw new ToolError(MESSAGES.formatUnavailable(label));
      out.push({ ...piece, blob });
      files[piece.name] = new Uint8Array(await blob.arrayBuffer());
    }
    signal.throwIfAborted();
    progress({ done: plan.length, total, stage: "Making the ZIP" });
    // zipSync returns bytes in an ArrayBuffer of its own.
    const bytes = zipSync(files, { level: 0 }) as Uint8Array<ArrayBuffer>;
    const zip = new Blob([bytes], { type: "application/zip" });
    return { width, height, pieces: out, zip };
  } finally {
    bitmap.close();
  }
});
