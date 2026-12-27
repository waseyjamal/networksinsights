// Pure logic of "Word to PDF Converter": the file rules, the checks on the .docx package before
// anything is unpacked, the fonts and their addresses, and the notes the page shows about what
// the PDF could not hold. Reading the document is the SDK's docx.ts, placing it on pages its doc-layout.ts;
// worker.ts unpacks the parts with fflate (ADR 0064), loads the fonts and draws the pages with
// pdf-lib and fontkit (ADR 0057, ADR 0087).

import type { OfficeProblem } from "@networksinsights/tool-sdk/office";
import type { ArchiveLimits } from "@networksinsights/tool-sdk/zip";

export { isTextPart, sniffOffice as sniff } from "@networksinsights/tool-sdk/office";

import type { Skipped } from "@networksinsights/tool-sdk/docx";

export {
  fontsNeeded,
  type LaidOutPage,
  type LayoutResult,
  layoutDocument,
  type Mark,
} from "@networksinsights/tool-sdk/doc-layout";
export {
  type Block,
  formatNumber,
  type Paragraph,
  type ReadResult,
  readDocument,
  resolvePath,
  type Skipped,
  type WordDocument,
} from "@networksinsights/tool-sdk/docx";
export {
  alignGlyphs,
  FONT_FILES,
  type FontKey,
  familyClass,
  glyphsAligned,
  isDevanagari,
  type Measurer,
  scriptName,
} from "@networksinsights/tool-sdk/pdf-fonts";

export const LIMITS = {
  /** 50 MB, one document at a time. */
  maxInputBytes: 50 * 1024 * 1024,
  maxFiles: 1,
  /** Pages in one PDF. */
  maxPages: 1000,
} as const;

/** What the package may hold before it is unpacked: Word files are a few hundred parts. */
export const ARCHIVE_LIMITS: ArchiveLimits = {
  maxEntries: 10_000,
  maxUnpackedBytes: 300 * 1024 * 1024,
};

/** What the page sends the worker. */
export interface Job {
  file: Blob;
  /** The title for the PDF's properties when the document has none: the file name. */
  title: string;
}

export interface Converted {
  bytes: Uint8Array<ArrayBuffer>;
  pages: number;
  notes: string[];
}

export const MESSAGES = {
  notDocx: "This file is not a Word document (.docx).",
  oldDoc:
    "This is an older Word file (.doc). Open it in Word, LibreOffice or Google Docs and save it as .docx, then try again.",
  protected:
    "This Word file is protected with a password, or it is an older .doc file. Remove the password, or save it as .docx, then try again.",
  tooLarge: (limit: string) => `This file is larger than ${limit}.`,
  damaged: "This Word file is damaged and could not be read.",
  zip64: "This Word file is stored in a way (ZIP64) this tool does not read.",
  tooMany: (entries: number) =>
    `This file holds ${entries.toLocaleString("en")} parts, more than a Word document has, so it was not opened.`,
  tooBig: "This file would unpack to more than 300 MB, so it was not opened.",
  bomb: "A part of this file unpacks to more than it says, so it was not opened.",
  noFonts: "The fonts could not be loaded. Check the connection and try again.",
  failed: "This Word document could not be converted.",
} as const;

export function isDocx(file: { name: string; type: string }): boolean {
  if (file.type === "application/vnd.openxmlformats-officedocument.wordprocessingml.document")
    return true;
  return /\.(docx|docm|dotx)$/i.test(file.name);
}

export function checkFile(file: { name: string; type: string; size: number }): string | undefined {
  if (/\.doc$/i.test(file.name) || file.type === "application/msword") return MESSAGES.oldDoc;
  if (!isDocx(file)) return MESSAGES.notDocx;
  if (file.size > LIMITS.maxInputBytes) return MESSAGES.tooLarge(formatSize(LIMITS.maxInputBytes));
  return;
}

/** The message for a package the SDK's ZIP checks refused. */
export function zipMessage(problem: OfficeProblem, entries = 0): string {
  switch (problem) {
    case "notZip":
      return MESSAGES.notDocx;
    case "zip64":
      return MESSAGES.zip64;
    case "encrypted":
    case "protected":
      return MESSAGES.protected;
    case "bomb":
      return MESSAGES.bomb;
    case "tooMany":
      return MESSAGES.tooMany(entries);
    case "tooBig":
      return MESSAGES.tooBig;
    default:
      return MESSAGES.damaged;
  }
}

/** Picture formats a PDF holds as they are, by their first bytes; others are redrawn or skipped. */
export function pictureKind(head: Uint8Array): "png" | "jpeg" | "other" {
  if (head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47) return "png";
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return "jpeg";
  return "other";
}

const plural = (count: number, one: string, many: string) =>
  `${count.toLocaleString("en")} ${count === 1 ? one : many}`;

/** The notes about what the PDF could not hold, in the order the page shows them. */
export function notesFor(result: {
  missing: Record<string, number>;
  skipped: Skipped;
  cut: boolean;
}): string[] {
  const notes: string[] = [];
  const missing = Object.entries(result.missing).sort((a, b) => b[1] - a[1]);
  if (missing.length > 0) {
    const list = missing
      .map(([script, count]) => `${script} (${plural(count, "character", "characters")})`)
      .join(", ");
    notes.push(
      `This tool has no font for some of the text, so it shows as empty boxes: ${list}. It draws English and other Latin, Greek and Cyrillic text, and Hindi and other Devanagari text.`,
    );
  }
  const { shapes, equations, pictures } = result.skipped;
  if (shapes > 0)
    notes.push(
      `${plural(shapes, "text box, shape or chart was", "text boxes, shapes or charts were")} left out.`,
    );
  if (equations > 0) notes.push(`${plural(equations, "equation was", "equations were")} left out.`);
  if (pictures > 0)
    notes.push(
      `${plural(pictures, "picture is", "pictures are")} in a format the browser cannot draw (such as EMF or WMF), shown as a grey box.`,
    );
  if (result.cut)
    notes.push(
      `The PDF stops at ${LIMITS.maxPages.toLocaleString("en")} pages, the most this tool makes in one go.`,
    );
  return notes;
}

/** "report.docx" → "report.pdf". */
export function outputName(inputName: string): string {
  const stem = inputName.replace(/\.(docx|docm|dotx)$/i, "").trim() || "document";
  return `${stem}.pdf`;
}

/** The PDF's title when the document's properties have none. */
export function titleOf(inputName: string): string {
  return inputName.replace(/\.(docx|docm|dotx)$/i, "").trim() || "Document";
}

/** Bytes as the page shows them: "12.5 MB", "980 KB". */
export function formatSize(bytes: number): string {
  const units = [
    ["GB", 1024 ** 3],
    ["MB", 1024 ** 2],
    ["KB", 1024],
  ] as const;
  for (const [unit, size] of units) {
    if (bytes >= size) {
      const value = bytes / size;
      const shown = Number.isInteger(value) ? String(value) : value.toFixed(1);
      return `${shown} ${unit}`;
    }
  }
  return `${bytes} ${bytes === 1 ? "byte" : "bytes"}`;
}
