// Locks a PDF with AES-256 (revision 6) so that it asks for `user` before it opens, the way banks
// send statements. PDFium in Node does it, so no locked fixture is kept in the repository.

import { init } from "../../../../tools/node_modules/@embedpdf/pdfium/dist/index.cjs";

export async function lockPdf(source: Uint8Array, user: string): Promise<Buffer> {
  const module = await init({ print: () => {}, printErr: () => {} });
  module.PDFiumExt_Init();
  const heap = module.pdfium.wasmExports as unknown as {
    malloc(size: number): number;
    memory: WebAssembly.Memory;
  };
  const pointer = heap.malloc(source.length);
  new Uint8Array(heap.memory.buffer).set(source, pointer);
  const handle = module.FPDF_LoadMemDocument(pointer, source.length, "");
  if (handle === 0) throw new Error("PDFium could not open the PDF to lock");
  module.EPDF_SetEncryption(handle, user, `${user} owner`, -4);
  const writer = module.PDFiumExt_OpenFileWriter();
  module.PDFiumExt_SaveAsCopy(handle, writer);
  const size = module.PDFiumExt_GetFileWriterSize(writer);
  const out = heap.malloc(size);
  module.PDFiumExt_GetFileWriterData(writer, out, size);
  return Buffer.from(new Uint8Array(heap.memory.buffer).slice(out, out + size));
}
