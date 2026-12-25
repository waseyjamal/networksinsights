// PDFium in a tool's worker (ADR 0062, ADR 0094): starting it once, opening a PDF from bytes and saving
// it as new bytes. For worker.ts only. @embedpdf/pdfium's `init` is handed in by the tool's worker; this
// file imports nothing.

/** The calls this file makes, as @embedpdf/pdfium's module has them. */
export interface PdfiumCalls {
  pdfium: { wasmExports: unknown };
  PDFiumExt_Init(): void;
  PDFiumExt_OpenFileWriter(): number;
  PDFiumExt_SaveAsCopy(document: number, writer: number): number | boolean;
  PDFiumExt_GetFileWriterSize(writer: number): number;
  PDFiumExt_GetFileWriterData(writer: number, pointer: number, size: number): unknown;
  PDFiumExt_CloseFileWriter(writer: number): void;
  FPDF_LoadMemDocument(pointer: number, size: number, password: string): number;
  FPDF_CloseDocument(document: number): void;
  FPDF_GetLastError(): number;
}

/** PDFium's FPDF_GetLastError code for a PDF that needs a password. */
export const ERROR_PASSWORD = 4;

interface Memory {
  malloc(size: number): number;
  free(pointer: number): void;
  memory: { buffer: ArrayBuffer };
}
const memoryOf = (module: PdfiumCalls) => module.pdfium.wasmExports as Memory;
const heap = (module: PdfiumCalls) => new Uint8Array(memoryOf(module).memory.buffer);

/** Starts PDFium on the first call and gives the same one after; a failed start is tried again. */
export function pdfiumLoader<Module extends PdfiumCalls>(
  init: (options: { print: () => void; printErr: () => void }) => Promise<Module>,
): () => Promise<Module> {
  let loading: Promise<Module> | undefined;
  return () => {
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
  };
}

/** Copies a PDF into PDFium's memory for as long as `work` runs; `open` opens it there. */
export function withPdf<Result>(
  module: PdfiumCalls,
  bytes: Uint8Array,
  work: (open: (password: string) => number) => Result,
): Result {
  const pointer = memoryOf(module).malloc(bytes.length);
  if (pointer === 0) throw new Error("PDFium has no room for this file");
  heap(module).set(bytes, pointer);
  const handles: number[] = [];
  try {
    return work((password) => {
      const handle = module.FPDF_LoadMemDocument(pointer, bytes.length, password);
      if (handle) handles.push(handle);
      return handle;
    });
  } finally {
    for (const handle of handles) module.FPDF_CloseDocument(handle);
    memoryOf(module).free(pointer);
  }
}

/** The open document as new bytes, or null when PDFium cannot write it. */
export function savedCopy(module: PdfiumCalls, document: number): Uint8Array<ArrayBuffer> | null {
  const writer = module.PDFiumExt_OpenFileWriter();
  try {
    if (!module.PDFiumExt_SaveAsCopy(document, writer)) return null;
    const size = module.PDFiumExt_GetFileWriterSize(writer);
    const pointer = memoryOf(module).malloc(size);
    if (pointer === 0) return null;
    module.PDFiumExt_GetFileWriterData(writer, pointer, size);
    const bytes = heap(module).slice(pointer, pointer + size);
    memoryOf(module).free(pointer);
    return bytes;
  } finally {
    module.PDFiumExt_CloseFileWriter(writer);
  }
}
