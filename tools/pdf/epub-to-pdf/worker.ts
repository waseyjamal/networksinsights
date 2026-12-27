// fontkit's Indic shaper uses regenerator-runtime's generators: it must load first (ADR 0087).
import "regenerator-runtime/runtime.js";
import { layoutDocument, toPdfPages } from "@networksinsights/tool-sdk/doc-layout";
import { decodePicture, documentToPdf, embedPicture } from "@networksinsights/tool-sdk/doc-worker";
import { OfficeError, openOffice } from "@networksinsights/tool-sdk/office";
import { type FontKey, joins, scriptName } from "@networksinsights/tool-sdk/pdf-fonts";
import { createMeasuring, previewPage } from "@networksinsights/tool-sdk/print-worker";
import { defineWorker, ToolError } from "@networksinsights/tool-sdk/worker";
import fontkit from "@pdf-lib/fontkit";
import { Inflate } from "fflate";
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
  ARCHIVE_LIMITS,
  type Book,
  BookError,
  bookMessage,
  composeBook,
  countEntries,
  type Facts,
  type Job,
  type JobResult,
  LIMITS,
  notesFor,
  outlineOf,
  readBook,
  surveyText,
  zipMessage,
} from "./logic";

// The Web Worker of "EPUB to PDF" (ADR 0094). The EPUB is a ZIP: its index is checked before anything is
// unpacked, then only the files the book shows are. Its chapters are laid out by the tool SDK with the
// Noto fonts this site serves and written with pdf-lib. Nothing leaves the device.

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
const FONTS: readonly FontKey[] = [
  "sans",
  "sans-bold",
  "sans-italic",
  "sans-bold-italic",
  "serif",
  "serif-bold",
  "serif-italic",
  "serif-bold-italic",
  "mono",
  "mono-bold",
  "deva",
  "deva-bold",
];

interface Opened {
  key: string;
  book: Book;
  read: (path: string) => Uint8Array | null;
  facts: Facts;
  sample: string;
}

/** Runs a step of reading the book, wording its problem for the visitor. */
function guard<T>(step: () => T): T {
  try {
    return step();
  } catch (caught) {
    if (caught instanceof OfficeError) throw new ToolError(zipMessage(caught.problem));
    if (caught instanceof BookError) throw new ToolError(bookMessage(caught.problem));
    throw caught;
  }
}

/** The last book read, so a preview does not read it again. */
let kept: Opened | null = null;

async function openBook(file: File): Promise<Opened> {
  const key = `${file.name}/${file.size}/${file.lastModified}`;
  if (kept?.key === key) return kept;
  const bytes = new Uint8Array(await file.arrayBuffer());
  const archive = guard(() => openOffice(bytes, ARCHIVE_LIMITS, Inflate));
  // Style sheets and text are asked for again by each chapter and each preview; pictures are not kept.
  const small = new Map<string, Uint8Array | null>();
  const read = (path: string) => {
    const known = small.get(path);
    if (known !== undefined) return known;
    const found = guard(() => archive.bytes(path));
    if (!found || /\.(?:css|x?html?|xml|opf|ncx)$/i.test(path)) small.set(path, found);
    return found;
  };
  const book = guard(() => readBook(read));
  const { characters, sample } = surveyText(book, read);
  const measurer = await measuring(["sans", "serif", "mono", "deva"]);
  const missing: Record<string, number> = {};
  for (const [code, count] of characters) {
    if (code < 0x0250 || joins(code) || code === 0xfeff) continue;
    if (["sans", "serif", "mono", "deva"].some((font) => measurer.has(code, font as FontKey)))
      continue;
    const script = scriptName(code);
    missing[script] = (missing[script] ?? 0) + count;
  }
  kept = {
    key,
    book,
    read,
    sample,
    facts: {
      title: book.title,
      author: book.author,
      chapters: book.chapters.length,
      entries: countEntries(book.contents),
      pictures: [...book.files.values()].filter((one) => one.type.startsWith("image/")).length,
      showsContents: book.showsContents,
      fixed: book.fixed,
      missing,
    },
  };
  return kept;
}

defineWorker<Job, JobResult>(async (job, { progress, signal }) => {
  const { book, read, facts, sample } = await openBook(job.file);
  if (job.kind === "open") return { kind: "open", ...facts };
  signal.throwIfAborted();

  if (job.kind === "preview") {
    const { document } = composeBook(book, read, job.options, sample || book.chapters[0]);
    const laid = layoutDocument(document, await measuring(FONTS), { maxPages: 1 });
    const page = toPdfPages(laid.pages)[0];
    if (!page) return { kind: "preview", picture: null };
    const images = new Map<string, ImageBitmap>();
    for (const mark of page.marks) {
      if (mark.kind !== "image" || images.has(mark.path)) continue;
      const bytes = read(mark.path);
      const bitmap = bytes && (await decodePicture(bytes));
      if (bitmap) images.set(mark.path, bitmap as ImageBitmap);
    }
    const picture = await previewPage(
      page,
      Math.round(page.width * 1.6),
      images,
      (width, height) => new OffscreenCanvas(width, height),
    );
    for (const bitmap of images.values()) bitmap.close();
    return { kind: "preview", picture };
  }

  progress({ done: 0, total: 1, stage: "Reading the chapters" });
  const composed = guard(() => composeBook(book, read, job.options));
  if (composed.document.sections.length === 0) throw new ToolError(bookMessage("empty"));
  let unread = 0;
  const made = await documentToPdf(
    PDF_TOOLS,
    newPdf,
    composed.document,
    {
      title: book.title || job.file.name.replace(/\.epub$/i, ""),
      author: book.author,
      language: book.language,
      outline: outlineOf(book.contents),
      maxPages: LIMITS.maxPages,
      async pictures(pdf) {
        const images = new Map<string, PDFImage | null>();
        for (const [index, path] of composed.pictures.entries()) {
          if (index % 5 === 0)
            progress({
              done: index,
              total: composed.pictures.length,
              stage: "Adding the pictures",
            });
          signal.throwIfAborted();
          const bytes = guard(() => read(path));
          const image = bytes && (await embedPicture(pdf, bytes));
          if (!image) unread++;
          images.set(path, image);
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
    notes: notesFor({ cut: made.cut, skipped: composed.skipped, missing: made.missing, unread }),
  };
});
