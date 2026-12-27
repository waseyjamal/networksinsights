// A document model (docx.ts) as a finished PDF with working links, bookmarks and a language, for the
// workers of the tools that turn HTML into pages (ADR 0094). For worker.ts only. pdf-lib is handed in
// by the tool's worker; this file imports nothing but its types.

import type * as PdfLib from "pdf-lib";
import { fontsNeeded, type LaidOutPage, layoutDocument, toPdfPages } from "./doc-layout";
import type { WordDocument } from "./docx";
import { measurerFor } from "./pdf-fonts";
import { PICTURE_TYPES, pictureFacts } from "./picture-facts";
import { breathe, embedFonts, type PdfTools, pdfPainter } from "./print-worker";
import type { WorkerContext } from "./worker";

// Web APIs a worker has; the SDK compiles against plain ES, so they are described here.
interface Bitmap {
  width: number;
  height: number;
  close(): void;
}
interface Picture {
  arrayBuffer(): Promise<ArrayBuffer>;
}
declare const Blob: new (parts: Uint8Array[], options: { type: string }) => Picture;
declare const createImageBitmap: (picture: Picture) => Promise<Bitmap>;
declare const OffscreenCanvas: new (
  width: number,
  height: number,
) => {
  getContext(kind: "2d"): { drawImage(image: Bitmap, x: number, y: number): void } | null;
  convertToBlob(options: { type: string }): Promise<Picture>;
};

/** A picture file drawn by the browser, or null when it cannot. Close it after use. */
export async function decodePicture(bytes: Uint8Array): Promise<Bitmap | null> {
  const facts = pictureFacts(bytes);
  if (!facts) return null;
  try {
    return await createImageBitmap(new Blob([bytes], { type: PICTURE_TYPES[facts.kind] }));
  } catch {
    return null;
  }
}

/** A picture in a PDF: PNG and JPEG as they are, any other kind redrawn as PNG by the browser. */
export async function embedPicture(
  pdf: PdfLib.PDFDocument,
  bytes: Uint8Array,
): Promise<PdfLib.PDFImage | null> {
  const kind = pictureFacts(bytes)?.kind;
  try {
    if (kind === "png") return await pdf.embedPng(bytes);
    if (kind === "jpeg") return await pdf.embedJpg(bytes);
  } catch {
    // An unusual PNG or JPEG: the browser may still draw it, below.
  }
  const bitmap = await decodePicture(bytes);
  if (!bitmap) return null;
  try {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext("2d");
    if (!context) return null;
    context.drawImage(bitmap, 0, 0);
    const png = await canvas.convertToBlob({ type: "image/png" });
    return await pdf.embedPng(new Uint8Array(await png.arrayBuffer()));
  } catch {
    return null;
  } finally {
    bitmap.close();
  }
}

/** An entry of a document's contents: its title and the place it leads to. */
export interface OutlineItem {
  title: string;
  place: string;
  children: OutlineItem[];
}

export interface DocumentPdfOptions {
  title: string;
  author?: string;
  /** A language tag such as "en" or "hi", for screen readers. */
  language?: string;
  outline?: readonly OutlineItem[];
  maxPages: number;
  /** Embeds the pictures the pages show, by their target. */
  pictures(pdf: PdfLib.PDFDocument): Promise<ReadonlyMap<string, PdfLib.PDFImage | null>>;
}

export interface DocumentPdf {
  bytes: Uint8Array<ArrayBuffer>;
  pages: number;
  /** Characters no font could draw, by script. */
  missing: Record<string, number>;
  /** The page limit was reached before the document's end. */
  cut: boolean;
}

type Lib = PdfTools & Pick<typeof PdfLib, "PDFHexString" | "PDFName">;
type Place = { page: number; y: number };

/** Where each named place landed: the first of a name counts. */
function placesOf(pages: readonly LaidOutPage[]): Map<string, Place> {
  const places = new Map<string, Place>();
  pages.forEach((page, index) => {
    for (const mark of page.marks)
      if (mark.kind === "place" && !places.has(mark.name))
        places.set(mark.name, { page: index, y: mark.y });
  });
  return places;
}

const asciiHex = (text: string) =>
  [...text].map((char) => char.charCodeAt(0).toString(16).padStart(2, "0")).join("");

/** Lays a document out and writes it. */
export async function documentToPdf(
  lib: Lib,
  create: () => Promise<PdfLib.PDFDocument>,
  document: WordDocument,
  options: DocumentPdfOptions,
  { progress, signal }: Pick<WorkerContext, "progress" | "signal">,
): Promise<DocumentPdf> {
  const { PDFHexString, PDFName } = lib;
  progress({ done: 0, total: 1, stage: "Loading the fonts" });
  const pdf = await create();
  const fonts = await embedFonts(pdf, fontsNeeded(document));
  signal.throwIfAborted();
  progress({ done: 0, total: 1, stage: "Laying out the pages" });
  await breathe();
  const laid = layoutDocument(document, measurerFor(fonts), { maxPages: options.maxPages });
  signal.throwIfAborted();
  const images = await options.pictures(pdf);

  const paint = pdfPainter(lib, pdf, fonts);
  const pages: PdfLib.PDFPage[] = [];
  const shown = toPdfPages(laid.pages);
  for (const [index, page] of shown.entries()) {
    if (index % 10 === 0) {
      progress({ done: index, total: shown.length, stage: `Page ${index + 1} of ${shown.length}` });
      await breathe();
      signal.throwIfAborted();
    }
    pages.push(paint(page, images));
  }

  const { context } = pdf;
  const places = placesOf(laid.pages);
  /** A place, or the start of its file when the document lacks that very one. */
  const placeOf = (name: string) => places.get(name) ?? places.get(name.split("#")[0] ?? "");
  const goTo = (name: string) => {
    const place = placeOf(name);
    const page = place && pages[place.page];
    // A little above the words, so they are not cut by the window's edge.
    return place && page
      ? context.obj([
          page.ref,
          PDFName.of("XYZ"),
          null,
          page.getHeight() - Math.max(0, place.y - 6),
          null,
        ])
      : null;
  };
  laid.pages.forEach((source, index) => {
    const page = pages[index];
    if (!page) return;
    for (const mark of source.marks) {
      if (mark.kind !== "link") continue;
      const high = page.getHeight();
      const base = {
        Type: "Annot",
        Subtype: "Link",
        Rect: [mark.x, high - mark.y - mark.height, mark.x + mark.width, high - mark.y],
        Border: [0, 0, 0],
        F: 4,
      };
      if (mark.target.startsWith("#")) {
        const place = goTo(mark.target.slice(1));
        if (place) page.node.addAnnot(context.register(context.obj({ ...base, Dest: place })));
      } else {
        const action = {
          Type: "Action",
          S: "URI",
          URI: PDFHexString.of(asciiHex(encodeURI(decodeSafely(mark.target)))),
        };
        page.node.addAnnot(context.register(context.obj({ ...base, A: action })));
      }
    }
  });

  const root = options.outline ?? [];
  if (root.length > 0) {
    const outline = context.nextRef();
    const write = (
      items: readonly OutlineItem[],
      parent: PdfLib.PDFRef,
    ): { first: PdfLib.PDFRef; last: PdfLib.PDFRef; count: number } | null => {
      // An entry whose place is past the page limit has nowhere to go.
      const kept = items.filter((item) => placeOf(item.place));
      const refs = kept.map(() => context.nextRef());
      const [first] = refs;
      const last = refs.at(-1);
      if (!first || !last) return null;
      let count = 0;
      kept.forEach((item, index) => {
        const ref = refs[index];
        if (!ref) return;
        const inside = write(item.children, ref);
        count += 1;
        const entry = context.obj({ Title: PDFHexString.fromText(item.title), Parent: parent });
        const dest = goTo(item.place);
        if (dest) entry.set(PDFName.of("Dest"), dest);
        const before = refs[index - 1];
        const after = refs[index + 1];
        if (before) entry.set(PDFName.of("Prev"), before);
        if (after) entry.set(PDFName.of("Next"), after);
        if (inside) {
          entry.set(PDFName.of("First"), inside.first);
          entry.set(PDFName.of("Last"), inside.last);
          // A negative count shows the entry closed.
          entry.set(PDFName.of("Count"), context.obj(-inside.count));
        }
        context.assign(ref, entry);
      });
      return { first, last, count };
    };
    const written = write(root, outline);
    if (written) {
      context.assign(
        outline,
        context.obj({
          Type: "Outlines",
          First: written.first,
          Last: written.last,
          Count: written.count,
        }),
      );
      pdf.catalog.set(PDFName.of("Outlines"), outline);
      pdf.catalog.set(PDFName.of("PageMode"), PDFName.of("UseOutlines"));
    }
  }

  pdf.setTitle(options.title, { showInWindowTitleBar: true });
  if (options.author) pdf.setAuthor(options.author);
  if (options.language) pdf.setLanguage(options.language);
  progress({ done: shown.length, total: shown.length, stage: "Writing the PDF" });
  await breathe();
  return {
    bytes: (await pdf.save()) as Uint8Array<ArrayBuffer>,
    pages: pages.length,
    missing: laid.missing,
    cut: laid.cut,
  };
}

/** A link may already hold %20 and the like: encoded once, never twice. */
function decodeSafely(address: string): string {
  try {
    return decodeURI(address);
  } catch {
    return address;
  }
}
