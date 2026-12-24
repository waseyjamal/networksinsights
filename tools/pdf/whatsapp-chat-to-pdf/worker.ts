// fontkit's Indic shaper uses regenerator-runtime's generators: it must load first (ADR 0087).
import "regenerator-runtime/runtime.js";
import { OfficeError, unpackEntry } from "@networksinsights/tool-sdk/office";
import type { FontKey } from "@networksinsights/tool-sdk/pdf-fonts";
import { createMeasuring, pagesToPdf, previewPage } from "@networksinsights/tool-sdk/print-worker";
import { defineWorker, ToolError } from "@networksinsights/tool-sdk/worker";
import {
  checkArchive,
  decodeName,
  locateDirectory,
  readDirectory,
  TAIL_BYTES,
  type ZipRecord,
} from "@networksinsights/tool-sdk/zip";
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
  between,
  type Chat,
  chatFiles,
  chatName,
  type DateOrder,
  emojiPath,
  fileKind,
  isZip,
  type Job,
  type JobResult,
  LIMITS,
  layOutChat,
  MESSAGES,
  type Message,
  missingScripts,
  type Options,
  peopleOf,
  photoPath,
  readChat,
  written,
  zipMessage,
} from "./logic";

// The Web Worker of "WhatsApp Chat to PDF" (ADR 0064, ADR 0092, ADR 0093). It reads the exported chat,
// from a ZIP only the text and the photos that are shown, lays the messages out with the Noto fonts
// this site serves, draws each emoji once with the device's own emoji font, and writes the PDF. The
// preview is drawn from the same marks. Nothing leaves the device.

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
  "deva",
  "deva-bold",
  "mono",
  "mono-bold",
];

// ---- The export ------------------------------------------------------------------------------

interface Export {
  key: string;
  text: string;
  /** The files in the ZIP by their bare names; empty for a .txt. */
  files: Map<string, ZipRecord>;
}

const bytesOf = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());

/** One file of a ZIP. Only its own bytes are read, so a big export costs little memory. */
async function unpack(file: Blob, record: ZipRecord): Promise<Uint8Array<ArrayBuffer>> {
  const from = record.localHeaderOffset;
  // The local header's name and extra field may be longer than the index says, up to 64 KB each.
  const most = 30 + 2 * 0xffff + record.compressedSize;
  const piece = await bytesOf(file.slice(from, from + most));
  return unpackEntry(
    piece,
    { ...record, localHeaderOffset: 0 },
    Inflate,
  ) as Uint8Array<ArrayBuffer>;
}

async function openZip(file: Blob): Promise<Map<string, ZipRecord>> {
  const located = locateDirectory(
    await bytesOf(file.slice(Math.max(0, file.size - TAIL_BYTES))),
    file.size,
  );
  if (!located.ok) throw new ToolError(zipMessage(located.problem));
  const { offset, size, entries } = located.directory;
  const parsed = readDirectory(await bytesOf(file.slice(offset, offset + size)), entries);
  if (!parsed.ok) throw new ToolError(zipMessage(parsed.problem));
  const checked = checkArchive(parsed.records, ARCHIVE_LIMITS);
  if (!checked.ok) throw new ToolError(zipMessage(checked.problem));
  return new Map(parsed.records.map((record) => [decodeName(record), record]));
}

/** The last export read, so a preview does not read it again. */
let kept: Export | null = null;

async function readExport(file: File): Promise<Export> {
  const key = `${file.name}/${file.size}/${file.lastModified}`;
  if (kept?.key === key) return kept;
  const decoder = new TextDecoder("utf-8");
  if (!isZip(file)) {
    kept = { key, text: decoder.decode(await file.arrayBuffer()), files: new Map() };
    return kept;
  }
  const entries = await openZip(file);
  const names = chatFiles([...entries.keys()]);
  if (names.length === 0) throw new ToolError(MESSAGES.noText);
  try {
    for (const name of names) {
      const record = entries.get(name);
      if (!record) continue;
      if (record.uncompressedSize > LIMITS.maxTextBytes) throw new ToolError(MESSAGES.tooLongText);
      const text = decoder.decode(await unpack(file, record));
      // A text file sent in the chat may stand beside the chat itself.
      if (readChat(text).messages.length === 0) continue;
      const files = new Map(
        [...entries].map(([path, entry]) => [path.replace(/^.*\//, ""), entry]),
      );
      kept = { key, text, files };
      return kept;
    }
  } catch (caught) {
    if (caught instanceof OfficeError) throw new ToolError(MESSAGES.zip);
    throw caught;
  }
  throw new ToolError(MESSAGES.noMessages);
}

function chatOf(opened: Export, order: DateOrder | undefined): Chat {
  const chat = readChat(opened.text, { files: new Set(opened.files.keys()), order });
  if (chat.messages.length === 0) throw new ToolError(MESSAGES.noMessages);
  return chat;
}

const isPicture = (name: string) => ["picture", "sticker"].includes(fileKind(name));

/** The photos and stickers of some messages that are in the ZIP, each once. */
const photosOf = (messages: readonly Message[], opened: Export): string[] => [
  ...new Set(
    messages.flatMap(({ file }) =>
      file !== null && isPicture(file) && opened.files.has(file) ? [file] : [],
    ),
  ),
];

// ---- Pictures --------------------------------------------------------------------------------

/** The longest side of a photo and of a sticker, in pixels: sharp in print at the size shown. */
const PHOTO_PIXELS = 960;
const STICKER_PIXELS = 320;

/** A photo made small enough for the page, or null when the browser cannot read it. */
async function photoCanvas(
  file: Blob,
  opened: Export,
  name: string,
): Promise<OffscreenCanvas | null> {
  const record = opened.files.get(name);
  if (!record || record.uncompressedSize > LIMITS.maxPhotoBytes) return null;
  try {
    const bitmap = await createImageBitmap(new Blob([await unpack(file, record)]));
    const most = fileKind(name) === "sticker" ? STICKER_PIXELS : PHOTO_PIXELS;
    const scale = Math.min(1, most / bitmap.width, most / bitmap.height);
    const canvas = new OffscreenCanvas(
      Math.max(1, Math.round(bitmap.width * scale)),
      Math.max(1, Math.round(bitmap.height * scale)),
    );
    const context = canvas.getContext("2d");
    if (!context) return null;
    context.imageSmoothingQuality = "high";
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    return canvas;
  } catch {
    return null;
  }
}

/** An emoji in the device's own font, 72 pixels wide, or null where a worker cannot draw. */
function emojiCanvas(emoji: string): OffscreenCanvas | null {
  try {
    const side = 72;
    const canvas = new OffscreenCanvas(side, side);
    const context = canvas.getContext("2d");
    if (!context) return null;
    const font = (size: number) =>
      `${size}px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif`;
    context.font = font(56);
    const { width } = context.measureText(emoji);
    // An emoji newer than the font is drawn as its parts, side by side: they are made to fit.
    const size = Math.min(56, (56 * side) / Math.max(1, width));
    context.font = font(size);
    context.textAlign = "center";
    context.textBaseline = "alphabetic";
    context.fillText(emoji, side / 2, side / 2 + size * 0.36);
    return canvas;
  } catch {
    return null;
  }
}

const png = async (canvas: OffscreenCanvas) =>
  bytesOf(await canvas.convertToBlob({ type: "image/png" }));

/** The picture as the PDF holds it: photos as JPEG, stickers as PNG, which may be see-through. */
async function embedPhoto(
  pdf: PDFDocument,
  name: string,
  encoded: Uint8Array,
): Promise<PDFImage | null> {
  try {
    return fileKind(name) === "sticker" || /\.png$/i.test(name)
      ? await pdf.embedPng(encoded)
      : await pdf.embedJpg(encoded);
  } catch {
    return null;
  }
}

const encodePhoto = async (name: string, canvas: OffscreenCanvas) =>
  fileKind(name) === "sticker" || /\.png$/i.test(name)
    ? png(canvas)
    : bytesOf(await canvas.convertToBlob({ type: "image/jpeg", quality: 0.82 }));

// ---- The jobs --------------------------------------------------------------------------------

const layoutOf = (
  options: Options,
  photos: ReadonlyMap<string, { width: number; height: number }>,
  maxPages: number,
) => ({
  title: options.title,
  paper: options.paper,
  me: options.me,
  photos,
  maxPages,
});

function* textsOf(title: string, messages: readonly Message[]) {
  yield title;
  for (const { author, text, file } of messages) {
    if (author !== null) yield author;
    if (file !== null) yield file;
    yield text;
  }
}

defineWorker<Job, JobResult>(async (job, { progress, signal }) => {
  const opened = await readExport(job.file);
  if (job.kind === "open") {
    const { messages, order, certain } = chatOf(opened, job.order);
    const days = messages.map(({ day }) => day).sort();
    return {
      kind: "open",
      name: chatName(job.file.name),
      messages: written(messages),
      people: peopleOf(messages),
      first: days[0] ?? "",
      last: days.at(-1) ?? "",
      photos: photosOf(messages, opened).length,
      order,
      certain,
    };
  }

  const { options } = job;
  const messages = between(chatOf(opened, options.order).messages, options.from, options.to);
  if (messages.length === 0) throw new ToolError(MESSAGES.noneInRange);
  const photos = options.photos ? photosOf(messages, opened) : [];
  const measurer = await measuring(FONTS);
  signal.throwIfAborted();

  if (job.kind === "preview") {
    const shown = messages.slice(0, LIMITS.previewMessages);
    const images = new Map<string, OffscreenCanvas>();
    const sizes = new Map<string, { width: number; height: number }>();
    for (const name of options.photos ? photosOf(shown, opened).slice(0, 8) : []) {
      const canvas = await photoCanvas(job.file, opened, name);
      if (!canvas) continue;
      images.set(photoPath(name), canvas);
      sizes.set(name, canvas);
    }
    const laid = layOutChat(shown, layoutOf(options, sizes, 1), measurer);
    for (const emoji of laid.emoji) {
      const canvas = emojiCanvas(emoji);
      if (canvas) images.set(emojiPath(emoji), canvas);
    }
    const page = laid.pages[0];
    return {
      kind: "preview",
      picture: page
        ? await previewPage<Blob>(page, 900, images, (w, h) => new OffscreenCanvas(w, h))
        : null,
      messages: written(messages),
      photos: photos.length,
      missing: missingScripts(
        textsOf(options.title, messages),
        measurer,
        emojiCanvas("😀") !== null,
      ),
    };
  }

  if (photos.length > LIMITS.maxPhotos) throw new ToolError(MESSAGES.tooManyPhotos(photos.length));
  const encoded = new Map<string, Uint8Array>();
  const sizes = new Map<string, { width: number; height: number }>();
  for (const [index, name] of photos.entries()) {
    signal.throwIfAborted();
    progress({
      done: index,
      total: photos.length,
      stage: `Photo ${index + 1} of ${photos.length}`,
    });
    const canvas = await photoCanvas(job.file, opened, name);
    if (!canvas) continue;
    encoded.set(name, await encodePhoto(name, canvas));
    sizes.set(name, { width: canvas.width, height: canvas.height });
  }
  progress({ done: 0, total: 1, stage: "Laying out the pages" });
  const laid = layOutChat(messages, layoutOf(options, sizes, LIMITS.maxPages), measurer);
  if (laid.cut) throw new ToolError(MESSAGES.tooManyPages);
  signal.throwIfAborted();
  const bytes = await pagesToPdf(
    PDF_TOOLS,
    newPdf,
    laid.pages,
    options.title,
    {
      signal,
      progress: ({ done, total }) =>
        progress({ done, total, stage: `Page ${done + 1} of ${total}` }),
    },
    async (pdf) => {
      const images = new Map<string, PDFImage | null>();
      for (const [name, data] of encoded)
        images.set(photoPath(name), await embedPhoto(pdf, name, data));
      for (const emoji of laid.emoji) {
        const canvas = emojiCanvas(emoji);
        images.set(emojiPath(emoji), canvas ? await pdf.embedPng(await png(canvas)) : null);
      }
      return images;
    },
  );
  return {
    kind: "pdf",
    bytes,
    pages: laid.pages.length,
    messages: written(messages),
    photos: encoded.size,
  };
});
