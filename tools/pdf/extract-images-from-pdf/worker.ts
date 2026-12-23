import { init, type WrappedPdfiumModule } from "@embedpdf/pdfium";
import { defineWorker, ToolError } from "@networksinsights/tool-sdk/worker";
import { zipSync, zlibSync } from "fflate";
import {
  type Extracted,
  type Extraction,
  encodePng,
  fromBgra,
  type ImageType,
  isOpaque,
  type Job,
  type JobResult,
  keepsJpeg,
  LIMITS,
  MESSAGES,
} from "./logic";

// The Web Worker of "Extract Images from PDF" (ADR 0062, ADR 0064, ADR 0090). PDFium, compiled to
// WebAssembly by @embedpdf/pdfium, opens the PDF and lists the pictures of every page, also those
// inside forms (groups that a PDF draws as one). A plain JPEG is copied out byte for byte. Any other
// picture is drawn by PDFium alone, at its own size and with its mask, and written as PNG. The PDF is
// only read. The .wasm file is a separate, content-hashed file that Vite emits from the package,
// fetched on the first job.

type Pdfium = WrappedPdfiumModule;

interface Memory {
  malloc(size: number): number;
  free(pointer: number): void;
  memory: WebAssembly.Memory;
}

/** PDFium's FPDF_GetLastError code for a PDF that needs a password. */
const ERROR_PASSWORD = 4;
const IMAGE_OBJECT = 3;
const FORM_OBJECT = 5;
/** PDFium's bitmap format with an alpha channel. */
const BGRA = 4;
/** Size of FPDF_IMAGEOBJ_METADATA: width, height, two DPI floats, bits a pixel, colour space, id. */
const METADATA_BYTES = 28;
/** The longer side of the small drawing each picture is first judged by. */
const PREVIEW_SIDE = 1000;
/** Forms inside forms: a damaged PDF could nest them without end. */
const MAX_DEPTH = 12;

let loading: Promise<Pdfium> | undefined;

function pdfium(): Promise<Pdfium> {
  loading ??= init({ print: () => {}, printErr: () => {} })
    .then((module) => {
      module.PDFiumExt_Init();
      return module;
    })
    .catch((caught) => {
      loading = undefined;
      throw caught;
    });
  return loading;
}

const memoryOf = (module: Pdfium) => module.pdfium.wasmExports as unknown as Memory;
const heap = (module: Pdfium) => new Uint8Array(memoryOf(module).memory.buffer);

/** Reads bytes PDFium writes into memory: called once for the length, once for the bytes. */
function readBytes(
  module: Pdfium,
  read: (pointer: number, length: number) => number,
): Uint8Array<ArrayBuffer> {
  const length = read(0, 0);
  if (length <= 0) return new Uint8Array(0);
  const pointer = memoryOf(module).malloc(length);
  try {
    read(pointer, length);
    return heap(module).slice(pointer, pointer + length);
  } finally {
    memoryOf(module).free(pointer);
  }
}

/** Every picture of a page or of a form, in the order it is drawn. */
function* picturesIn(module: Pdfium, holder: number, form: boolean, depth = 0): Generator<number> {
  const count = form
    ? module.FPDFFormObj_CountObjects(holder)
    : module.FPDFPage_CountObjects(holder);
  for (let index = 0; index < count; index++) {
    const object = form
      ? module.FPDFFormObj_GetObject(holder, index)
      : module.FPDFPage_GetObject(holder, index);
    const type = module.FPDFPageObj_GetType(object);
    if (type === IMAGE_OBJECT) yield object;
    else if (type === FORM_OBJECT && depth < MAX_DEPTH)
      yield* picturesIn(module, object, true, depth + 1);
  }
}

/** The picture drawn alone at its own size, with its mask, or null when PDFium cannot. */
function pixelsOf(
  module: Pdfium,
  document: number,
  page: number,
  image: number,
  width: number,
  height: number,
) {
  // One unit of the page for each pixel, upright, whatever its place on the page is.
  if (!module.FPDFImageObj_SetMatrix(image, width, 0, 0, height, 0, 0)) return null;
  const bitmap = module.FPDFImageObj_GetRenderedBitmap(document, page, image);
  if (!bitmap) return null;
  try {
    const wide = module.FPDFBitmap_GetWidth(bitmap);
    const high = module.FPDFBitmap_GetHeight(bitmap);
    const stride = module.FPDFBitmap_GetStride(bitmap);
    const start = module.FPDFBitmap_GetBuffer(bitmap);
    const format = module.FPDFBitmap_GetFormat(bitmap);
    if (stride < wide * 4) return null;
    return fromBgra(
      heap(module).subarray(start, start + stride * high),
      wide,
      high,
      stride,
      format === BGRA,
    );
  } finally {
    module.FPDFBitmap_Destroy(bitmap);
  }
}

/** The picture small, as it is seen: enough to tell a mask, and one picture from another. */
function previewOf(
  module: Pdfium,
  document: number,
  page: number,
  image: number,
  size: { width: number; height: number },
) {
  const scale = Math.min(1, PREVIEW_SIDE / Math.max(size.width, size.height));
  const side = (length: number) => Math.max(1, Math.round(length * scale));
  return pixelsOf(module, document, page, image, side(size.width), side(size.height));
}

async function hashOf(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return [...hash].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function extract(
  module: Pdfium,
  document: number,
  step: (page: number, pages: number) => void,
): Promise<Extraction> {
  const pages = module.FPDF_GetPageCount(document);
  if (pages > LIMITS.maxPages) throw new ToolError(MESSAGES.tooManyPages);
  const found = new Map<string, Extracted | null>();
  const images: Extracted[] = [];
  let tooLarge = 0;
  let failed = 0;
  let bytesOut = 0;
  let cut = false;
  const metadata = memoryOf(module).malloc(METADATA_BYTES);
  try {
    for (let index = 0; index < pages && !cut; index++) {
      step(index, pages);
      const page = module.FPDF_LoadPage(document, index);
      if (!page) {
        failed++;
        continue;
      }
      try {
        for (const image of picturesIn(module, page, false)) {
          if (!module.FPDFImageObj_GetImageMetadata(image, page, metadata)) {
            failed++;
            continue;
          }
          const view = new DataView(memoryOf(module).memory.buffer, metadata, METADATA_BYTES);
          const size = { width: view.getUint32(0, true), height: view.getUint32(4, true) };
          const colorSpace = view.getInt32(20, true);
          if (size.width === 0 || size.height === 0) {
            failed++;
            continue;
          }
          const raw = readBytes(module, (pointer, length) =>
            module.FPDFImageObj_GetImageDataRaw(image, pointer, length),
          );
          const preview = previewOf(module, document, page, image, size);
          if (!preview) {
            failed++;
            continue;
          }
          const masked = !isOpaque(preview);
          // The same picture on every page, such as a logo, is taken once. Its looks count too: two
          // black icons can hold the same black and differ only in their masks.
          const key = `${size.width}x${size.height}:${await hashOf(raw)}:${await hashOf(preview.data)}`;
          const known = found.get(key);
          if (known !== undefined) {
            if (known) known.uses++;
            continue;
          }
          found.set(key, null);
          const filters = Array.from(
            { length: module.FPDFImageObj_GetImageFilterCount(image) },
            (_, at) =>
              new TextDecoder()
                .decode(
                  readBytes(module, (pointer, length) =>
                    module.FPDFImageObj_GetImageFilter(image, at, pointer, length),
                  ),
                )
                .replace(/\0.*$/s, ""),
          );
          let type: ImageType = "jpg";
          let data: Uint8Array<ArrayBuffer> = raw;
          if (masked || !keepsJpeg(filters, colorSpace, raw, size)) {
            if (size.width * size.height > LIMITS.maxPixels) {
              tooLarge++;
              continue;
            }
            const pixels = pixelsOf(module, document, page, image, size.width, size.height);
            if (!pixels) {
              failed++;
              continue;
            }
            type = "png";
            data = encodePng(pixels, (bytes) => zlibSync(bytes, { level: 6 }));
          }
          const entry: Extracted = {
            id: images.length + 1,
            page: index + 1,
            uses: 1,
            ...size,
            type,
            blob: new Blob([data], { type: type === "jpg" ? "image/jpeg" : "image/png" }),
          };
          found.set(key, entry);
          images.push(entry);
          bytesOut += data.length;
          if (images.length >= LIMITS.maxImages || bytesOut >= LIMITS.maxOutputBytes) {
            cut = true;
            break;
          }
        }
      } finally {
        module.FPDF_ClosePage(page);
      }
    }
  } finally {
    memoryOf(module).free(metadata);
  }
  return { images, pages, tooLarge, failed, cut };
}

defineWorker<Job, JobResult>(async (job, { progress, signal }) => {
  if (job.kind === "zip") {
    try {
      const files: Record<string, Uint8Array> = {};
      for (const { name, blob } of job.files)
        files[name] = new Uint8Array(await blob.arrayBuffer());
      // Stored as they are: JPEG and PNG are packed already.
      return { kind: "zip", bytes: zipSync(files, { level: 0 }) as Uint8Array<ArrayBuffer> };
    } catch {
      throw new ToolError(MESSAGES.zipFailed);
    }
  }
  const input = new Uint8Array(await job.file.arrayBuffer());
  let module: Pdfium;
  try {
    module = await pdfium();
  } catch {
    throw new ToolError(MESSAGES.failed);
  }
  const pointer = memoryOf(module).malloc(input.length);
  heap(module).set(input, pointer);
  const document = module.FPDF_LoadMemDocument(pointer, input.length, "");
  try {
    if (!document)
      throw new ToolError(
        module.FPDF_GetLastError() === ERROR_PASSWORD ? MESSAGES.encrypted : MESSAGES.unreadable,
      );
    // A PDF with only an owner password opens without one, but its owner did not allow copying.
    if (module.FPDF_GetSecurityHandlerRevision(document) !== -1)
      throw new ToolError(MESSAGES.encrypted);
    const extraction = await extract(module, document, (page, pages) => {
      signal.throwIfAborted();
      progress({ done: page, total: pages, stage: `Page ${page + 1} of ${pages}` });
    });
    return { kind: "extract", extraction };
  } finally {
    if (document) module.FPDF_CloseDocument(document);
    memoryOf(module).free(pointer);
  }
});
