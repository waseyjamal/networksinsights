// fontkit's Indic shaper uses regenerator-runtime's generators: it must load first (ADR 0087).
import "regenerator-runtime/runtime.js";
import { OfficeError, openOffice } from "@networksinsights/tool-sdk/office";
import { measurerFor } from "@networksinsights/tool-sdk/pdf-fonts";
import { defineWorker, ToolError } from "@networksinsights/tool-sdk/worker";
import fontkit from "@pdf-lib/fontkit";
import { Inflate } from "fflate";
import {
  degrees,
  PDFDocument,
  type PDFFont,
  PDFHexString,
  type PDFImage,
  PDFName,
  PDFOperator,
  PDFOperatorNames,
  type PDFPage,
  rgb,
  drawText as textOperators,
} from "pdf-lib";
import {
  ARCHIVE_LIMITS,
  alignGlyphs,
  type Converted,
  FONT_FILES,
  type FontKey,
  fontsNeeded,
  type Job,
  LIMITS,
  layoutDocument,
  MESSAGES,
  notesFor,
  pictureKind,
  readDocument,
  zipMessage,
} from "./logic";

// The Web Worker of "Word to PDF Converter" (ADR 0057, ADR 0064, ADR 0087). The .docx is a ZIP:
// its index is checked with the tool SDK before anything is unpacked, then only its XML parts and
// the pictures it shows are inflated, each stopped the moment it passes its declared size. The
// document is read and laid out by logic.ts, measured with the Noto fonts this site serves, and
// drawn with pdf-lib, whose fontkit shapes Hindi. Nothing leaves the device.

/** Runs one step of reading the package, wording its problem for the visitor. */
function guard<T>(step: () => T): T {
  try {
    return step();
  } catch (caught) {
    if (caught instanceof OfficeError)
      throw new ToolError(zipMessage(caught.problem, caught.entries));
    throw caught;
  }
}

function hexColor(hex: string) {
  const value = Number.parseInt(hex, 16);
  return rgb(((value >> 16) & 255) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255);
}

/** A picture the PDF can hold: PNG and JPEG as they are, others redrawn as PNG by the browser. */
async function embedPicture(document: PDFDocument, bytes: Uint8Array): Promise<PDFImage | null> {
  const kind = pictureKind(bytes.subarray(0, 4));
  try {
    if (kind === "png") return await document.embedPng(bytes);
    if (kind === "jpeg") return await document.embedJpg(bytes);
  } catch {
    // An unusual PNG or JPEG: the browser may still draw it, below.
  }
  try {
    const bitmap = await createImageBitmap(new Blob([bytes as Uint8Array<ArrayBuffer>]));
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext("2d");
    if (!context) return null;
    context.drawImage(bitmap, 0, 0);
    bitmap.close();
    const png = await canvas.convertToBlob({ type: "image/png" });
    return await document.embedPng(new Uint8Array(await png.arrayBuffer()));
  } catch {
    return null;
  }
}

async function loadFonts(
  document: PDFDocument,
  keys: readonly FontKey[],
): Promise<Map<FontKey, PDFFont>> {
  const fonts = new Map<FontKey, PDFFont>();
  await Promise.all(
    keys.map(async (key) => {
      let bytes: ArrayBuffer;
      try {
        const response = await fetch(new URL(FONT_FILES[key], self.location.origin));
        if (!response.ok) throw new Error(String(response.status));
        bytes = await response.arrayBuffer();
      } catch {
        throw new ToolError(MESSAGES.noFonts);
      }
      // Padded first, or fontkit's subset of the Latin fonts loses glyphs (fonts.ts).
      fonts.set(
        key,
        await document.embedFont(alignGlyphs(new Uint8Array(bytes)), { subset: true }),
      );
    }),
  );
  return fonts;
}

/** Begins a marked span whose ActualText is the text in typed order, for copying and search. */
function beginActualText(page: PDFPage, document: PDFDocument, text: string) {
  const properties = document.context.obj({ ActualText: PDFHexString.fromText(text) });
  // BDC takes an inline property dictionary (ISO 32000-1, 14.6.2). pdf-lib's operator type does
  // not list PDFDict, but writes it as `<< … >>` like any other operand.
  const operand = properties as unknown as PDFName;
  page.pushOperators(
    PDFOperator.of(PDFOperatorNames.BeginMarkedContentSequence, [PDFName.of("Span"), operand]),
  );
}

defineWorker<Job, Converted>(async (job, { progress, signal }) => {
  const bytes = new Uint8Array(await job.file.arrayBuffer());
  const office = guard(() => openOffice(bytes, ARCHIVE_LIMITS, Inflate));
  const texts = new Map<string, string | null>();
  const part = (path: string): string | null => {
    let text = texts.get(path);
    if (text === undefined) {
      text = guard(() => office.text(path));
      texts.set(path, text);
    }
    return text;
  };
  progress({ done: 0, total: 4, stage: "Reading the document" });
  const read = readDocument(part, job.title);
  if (!read.ok)
    throw new ToolError(read.problem === "notWord" ? MESSAGES.notDocx : MESSAGES.damaged);
  const document = read.document;
  signal.throwIfAborted();

  progress({ done: 1, total: 4, stage: "Loading the fonts" });
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const fonts = await loadFonts(pdf, fontsNeeded(document));
  signal.throwIfAborted();

  progress({ done: 2, total: 4, stage: "Laying out the pages" });
  const layout = layoutDocument(document, measurerFor(fonts), { maxPages: LIMITS.maxPages });
  signal.throwIfAborted();

  progress({ done: 3, total: 4, stage: "Drawing the pages" });
  const images = new Map<string, PDFImage | null>();
  for (const path of document.images) {
    const picture = guard(() => office.bytes(path));
    images.set(path, picture ? await embedPicture(pdf, picture) : null);
  }
  document.skipped.pictures += [...images.values()].filter((image) => image === null).length;

  // pdf-lib's page.drawText shapes its text again on every call; a document repeats its words,
  // so each one is shaped once here and its glyphs reused (26 s to 1.5 s for 134 pages).
  const encoded = new Map<string, PDFHexString>();
  const encode = (key: FontKey, font: PDFFont, text: string) => {
    const id = `${key}\u0000${text}`;
    let hex = encoded.get(id);
    if (!hex) {
      hex = font.encodeText(text) as PDFHexString;
      encoded.set(id, hex);
    }
    return hex;
  };
  const colors = new Map<string, ReturnType<typeof rgb>>();
  const colorOf = (hex: string) => {
    let color = colors.get(hex);
    if (!color) {
      color = hexColor(hex);
      colors.set(hex, color);
    }
    return color;
  };
  for (const laid of layout.pages) {
    signal.throwIfAborted();
    const page = pdf.addPage([laid.width, laid.height]);
    const flip = (y: number) => laid.height - y;
    const fontNames = new Map<FontKey, PDFName>();
    for (const mark of laid.marks) {
      switch (mark.kind) {
        case "rect":
          page.drawRectangle({
            x: mark.x,
            y: flip(mark.y + mark.height),
            width: mark.width,
            height: mark.height,
            color: hexColor(mark.color),
          });
          break;
        case "line":
          page.drawLine({
            start: { x: mark.x1, y: flip(mark.y1) },
            end: { x: mark.x2, y: flip(mark.y2) },
            thickness: mark.width,
            color: hexColor(mark.color),
          });
          break;
        case "image": {
          const image = images.get(mark.target);
          const box = {
            x: mark.x,
            y: flip(mark.y + mark.height),
            width: mark.width,
            height: mark.height,
          };
          if (image) page.drawImage(image, box);
          else
            page.drawRectangle({
              ...box,
              color: rgb(0.9, 0.9, 0.9),
              borderColor: rgb(0.6, 0.6, 0.6),
              borderWidth: 0.5,
            });
          break;
        }
        case "text": {
          const key: FontKey = fonts.has(mark.font) ? mark.font : "sans";
          const font = fonts.get(key);
          if (!font) break;
          let name = fontNames.get(key);
          if (!name) {
            name = page.node.newFontDictionary(font.name, font.ref);
            fontNames.set(key, name);
          }
          if (mark.actualText) beginActualText(page, pdf, mark.text);
          page.pushOperators(
            ...textOperators(encode(key, font, mark.text), {
              x: mark.x,
              y: flip(mark.y),
              size: mark.size,
              font: name,
              color: colorOf(mark.color),
              rotate: degrees(0),
              xSkew: degrees(0),
              // A font with no italic of its own is slanted 12 degrees (the text matrix's c term).
              ySkew: degrees(mark.skew ? 12 : 0),
            }),
          );
          if (mark.actualText)
            page.pushOperators(PDFOperator.of(PDFOperatorNames.EndMarkedContent));
          break;
        }
      }
    }
  }
  if (pdf.getPageCount() === 0) pdf.addPage([612, 792]);
  pdf.setTitle(document.title);
  pdf.setCreator("NetworksInsights Word to PDF Converter");
  pdf.setProducer("pdf-lib (https://github.com/Hopding/pdf-lib)");
  const saved = await pdf.save({ useObjectStreams: true });
  progress({ done: 4, total: 4 });
  return {
    bytes: saved as Uint8Array<ArrayBuffer>,
    pages: pdf.getPageCount(),
    notes: notesFor({ missing: layout.missing, skipped: document.skipped, cut: layout.cut }),
  };
});
