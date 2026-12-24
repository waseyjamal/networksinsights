// fontkit's Indic shaper uses regenerator-runtime's generators: it must load first (ADR 0087).
import "regenerator-runtime/runtime.js";
import { ListFileError, openListFile } from "@networksinsights/tool-sdk/list-file";
import type { FontKey } from "@networksinsights/tool-sdk/pdf-fonts";
import { fontsForText, type PdfPage } from "@networksinsights/tool-sdk/pdf-marks";
import {
  breathe,
  createMeasuring,
  embedFonts,
  fontsOf,
  pdfPainter,
  previewPage,
} from "@networksinsights/tool-sdk/print-worker";
import { defineWorker, ToolError, type WorkerContext } from "@networksinsights/tool-sdk/worker";
import fontkit from "@pdf-lib/fontkit";
import { Inflate, zipSync } from "fflate";
import {
  clip,
  degrees,
  drawText,
  endPath,
  LineCapStyle,
  PDFDocument,
  PDFHexString,
  type PDFImage,
  PDFName,
  PDFOperator,
  PDFOperatorNames,
  popGraphicsState,
  pushGraphicsState,
  rectangle,
  rgb,
} from "pdf-lib";
import {
  type CertificateJob,
  fileName,
  type Job,
  type JobResult,
  LIMITS,
  layCertificate,
  MESSAGES,
  type PictureId,
  type Problem,
} from "./logic";

// The Web Worker of "Bulk Certificate Maker" (ADR 0092): it opens the list, reads the pictures, draws
// the certificate on the screen for the preview, and writes the PDFs from the same marks. The fonts
// and the pictures are put in one PDF; the file of each person is a page copied out of it. Nothing
// leaves the device.

const PDF_TOOLS = {
  clip,
  degrees,
  drawText,
  endPath,
  LineCapStyle,
  PDFHexString,
  PDFName,
  PDFOperator,
  PDFOperatorNames,
  popGraphicsState,
  pushGraphicsState,
  rectangle,
  rgb,
};

const newPdf = async () => {
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  return pdf;
};
const measuring = createMeasuring(newPdf);

/** The measurer with every font the certificates need. */
async function measure({ certificate, rows }: CertificateJob) {
  const words = rows.flat();
  const keys = new Set<FontKey>();
  for (const item of certificate.items) {
    if (item.kind !== "text") continue;
    const bold = item.bold && item.face !== "script";
    const key: FontKey = item.face === "script" ? "script" : bold ? `${item.face}-bold` : item.face;
    for (const text of [item.text, ...words])
      for (const font of fontsForText(text, key, bold)) keys.add(font);
  }
  const measurer = await measuring(keys);
  // A letter the flowing hand lacks turns its whole text to italics.
  if (
    keys.has("script") &&
    [
      ...new Set(
        [
          ...words,
          ...certificate.items.map((item) => (item.kind === "text" ? item.text : "")),
        ].join(""),
      ),
    ].some((char) => !measurer.has(char.codePointAt(0) ?? 0, "script"))
  )
    return measuring([...keys, "serif-italic"]);
  return measurer;
}

/** The longest side a picture is kept at: a page of A4 at 300 dots an inch, and a third of it. */
const MOST_PIXELS: Readonly<Record<PictureId, number>> = {
  background: 3508,
  logo: 1400,
  signature: 1400,
};

/** Decoded pictures, kept while the visitor works with the same file. */
const decoded = new Map<PictureId, { file: File; bitmap: Promise<ImageBitmap> }>();

/** A picture, upright, and no larger than print needs. */
function bitmapOf(id: PictureId, file: File): Promise<ImageBitmap> {
  const kept = decoded.get(id);
  // A File is copied on its way to a worker, so it is known by what it says of itself.
  if (
    kept &&
    kept.file.name === file.name &&
    kept.file.size === file.size &&
    kept.file.lastModified === file.lastModified
  )
    return kept.bitmap;
  void kept?.bitmap.then((bitmap) => bitmap.close()).catch(() => {});
  const bitmap = (async () => {
    try {
      const whole = await createImageBitmap(file);
      const scale = MOST_PIXELS[id] / Math.max(whole.width, whole.height);
      if (scale >= 1) return whole;
      const small = await createImageBitmap(whole, {
        resizeWidth: Math.max(1, Math.round(whole.width * scale)),
        resizeHeight: Math.max(1, Math.round(whole.height * scale)),
        resizeQuality: "high",
      });
      whole.close();
      return small;
    } catch {
      decoded.delete(id);
      throw new ToolError(MESSAGES.badPicture);
    }
  })();
  decoded.set(id, { file, bitmap });
  return bitmap;
}

const pictureEntries = (job: CertificateJob) => {
  const used = new Set<string>(
    job.certificate.items.map((item) => (item.kind === "picture" ? item.picture : "")),
  );
  if (job.certificate.design === "own") used.add("background");
  return (Object.entries(job.pictures) as [PictureId, File | undefined][]).flatMap(([id, file]) =>
    file && used.has(id) ? [[id, file] as const] : [],
  );
};

/** Puts the pictures into the PDF: a photo as JPG, anything else as PNG, which keeps see-through. */
async function embedPictures(pdf: PDFDocument, job: CertificateJob) {
  const images = new Map<string, PDFImage>();
  for (const [id, file] of pictureEntries(job)) {
    const bitmap = await bitmapOf(id, file);
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0);
    const photo = file.type === "image/jpeg";
    const blob = await canvas.convertToBlob(
      photo ? { type: "image/jpeg", quality: 0.92 } : { type: "image/png" },
    );
    const bytes = new Uint8Array(await blob.arrayBuffer());
    images.set(id, photo ? await pdf.embedJpg(bytes) : await pdf.embedPng(bytes));
  }
  return images;
}

async function make(
  { job, output }: Extract<Job, { kind: "make" }>,
  { progress, signal }: WorkerContext,
): Promise<JobResult> {
  const measurer = await measure(job);
  const people: { page: PdfPage; name: string }[] = [];
  let first: string | null = null;
  for (const row of job.rows) {
    const { page, problem } = layCertificate(job.certificate, job.names, row, measurer);
    if (problem) first ??= problem;
    else people.push({ page, name: row[job.column] ?? "" });
  }
  if (people.length === 0) throw new ToolError(first ?? MESSAGES.nothing);
  const pdf = await newPdf();
  pdf.setTitle("Certificates");
  const paint = pdfPainter(
    PDF_TOOLS,
    pdf,
    await embedFonts(pdf, fontsOf(people.map((one) => one.page))),
  );
  const images = await embedPictures(pdf, job);
  const steps = output === "zip" ? people.length * 2 : people.length;
  for (const [index, { page }] of people.entries()) {
    if (index % 5 === 0) {
      progress({ done: index, total: steps });
      await breathe();
      signal.throwIfAborted();
    }
    paint(page, images);
  }
  if (output === "pdf") {
    const bytes = (await pdf.save()) as Uint8Array<ArrayBuffer>;
    return { kind: "make", bytes, name: "certificates.pdf", count: people.length };
  }
  await pdf.flush();
  const files: Record<string, Uint8Array> = {};
  let size = 0;
  for (const [index, { name }] of people.entries()) {
    if (index % 5 === 0) {
      progress({ done: people.length + index, total: steps });
      await breathe();
      signal.throwIfAborted();
    }
    const single = await PDFDocument.create();
    const [page] = await single.copyPages(pdf, [index]);
    if (page) single.addPage(page);
    single.setTitle(name ? `Certificate: ${name}` : "Certificate");
    const bytes = await single.save();
    size += bytes.length;
    // The files are much alike, so the first ones already tell how large all will be.
    if (
      (size / (index + 1)) * people.length > LIMITS.maxOutputBytes &&
      (index > 3 || people.length < 5)
    )
      throw new ToolError(MESSAGES.tooMuch);
    files[fileName(index, people.length, name)] = bytes;
  }
  // PDFs are packed already.
  const bytes = zipSync(files, { level: 0 }) as Uint8Array<ArrayBuffer>;
  return { kind: "make", bytes, name: "certificates.zip", count: people.length };
}

defineWorker<Job, JobResult>(async (input, context) => {
  switch (input.kind) {
    case "open":
      try {
        const bytes = new Uint8Array(await input.file.arrayBuffer());
        return { kind: "open", sheets: openListFile(input.file.name, bytes, Inflate, "other") };
      } catch (caught) {
        throw new ToolError(caught instanceof ListFileError ? caught.message : MESSAGES.damaged);
      }
    case "measure":
      try {
        const bitmap = await createImageBitmap(input.file);
        const { width, height } = bitmap;
        bitmap.close();
        return { kind: "measure", width, height };
      } catch {
        throw new ToolError(MESSAGES.badPicture);
      }
    case "preview": {
      const { job, index } = input;
      const measurer = await measure(job);
      context.signal.throwIfAborted();
      const problems: Problem[] = [];
      let smaller = 0;
      let shown = layCertificate(job.certificate, job.names, job.rows[0] ?? [], measurer);
      for (const [at, row] of job.rows.entries()) {
        const laid = layCertificate(job.certificate, job.names, row, measurer);
        if (at === index) shown = laid;
        if (laid.smaller) smaller++;
        if (laid.problem)
          problems.push({ row: at + 1, name: row[job.column] ?? "", error: laid.problem });
      }
      const images = new Map<string, ImageBitmap>();
      for (const [id, file] of pictureEntries(job)) images.set(id, await bitmapOf(id, file));
      const picture = await previewPage<Blob>(
        shown.page,
        1200,
        images,
        (width, height) => new OffscreenCanvas(width, height),
      );
      return { kind: "preview", picture, boxes: shown.boxes, problems, smaller };
    }
    case "make":
      return make(input, context);
  }
});
