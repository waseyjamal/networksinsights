import { safeFilename } from "@networksinsights/tool-sdk/download";

// The rules of "Poster Printer" (ADR 0092): how a picture or a PDF page is laid over many sheets of
// paper that overlap, where the marks for cutting and joining go, and how sharp the print will be.
// Lengths are millimetres from the top left corner. Pure: no DOM, no network, no top-level statements.

export const LIMITS = {
  /** 100 MB, one file. */
  maxInputBytes: 100 * 1024 * 1024,
  /** Sheets of one poster. */
  maxSheets: 100,
  /** The longest side of a poster, in millimetres: 10 metres. */
  maxSide: 10_000,
  /** What a browser tab can decode safely. */
  maxPixels: 150_000_000,
} as const;

export const MESSAGES = {
  unsupported: "Choose a JPG, PNG or WebP picture, or a PDF.",
  tooLarge: "This file is larger than 100 MB.",
  badPicture: "This picture could not be read. Save it again as JPG or PNG and try once more.",
  tooManyPixels: "This picture has more than 150 million pixels, too many for one browser tab.",
  badPdf: "This PDF could not be opened. The file may be damaged.",
  encrypted: "This PDF is protected with a password. Remove the password first, then try again.",
  noPage: "This PDF has no such page.",
  failed: "The poster could not be made. Try again, or choose fewer sheets.",
} as const;

export const PDFJS_ASSETS = "/vendor/pdfjs/6.3.289/";
/** The longest side of the preview of a PDF page, in pixels. */
export const PREVIEW_SIDE = 1600;

export const POINTS_PER_MM = 72 / 25.4;
const MM_PER_INCH = 25.4;

// ---- The file -----------------------------------------------------------------------------------

export const KINDS = ["jpg", "png", "webp", "pdf"] as const;
export type Kind = (typeof KINDS)[number];

/** What a file is by its first bytes; its name and type may be wrong. */
export function kindOf(bytes: Uint8Array): Kind | null {
  const text = (from: number, length: number) =>
    String.fromCharCode(...bytes.subarray(from, from + length));
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return "jpg";
  if (bytes[0] === 0x89 && text(1, 3) === "PNG") return "png";
  if (text(0, 4) === "RIFF" && text(8, 4) === "WEBP") return "webp";
  // The header may come a little later in the file (ISO 32000-1, Annex H).
  return text(0, 1024).includes("%PDF-") ? "pdf" : null;
}

/**
 * How a phone or camera held a photo (EXIF orientation, 1 to 8), 1 when a JPG does not say. The print
 * keeps the JPG as it is and turns it on the page.
 */
export function jpegOrientation(bytes: Uint8Array): number {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 2;
  while (at + 4 <= bytes.length && bytes[at] === 0xff) {
    const marker = bytes[at + 1] ?? 0;
    const length = view.getUint16(at + 2);
    if (marker === 0xda || length < 2) break;
    const start = at + 10;
    // APP1 that begins "Exif\0\0", then a TIFF header.
    if (
      marker === 0xe1 &&
      length > 16 &&
      at + 4 + 14 <= bytes.length &&
      view.getUint32(at + 4) === 0x45786966
    ) {
      const end = Math.min(bytes.length, at + 2 + length);
      const little = view.getUint16(start) === 0x4949;
      const list = start + view.getUint32(start + 4, little);
      if (list + 2 > end) return 1;
      const count = view.getUint16(list, little);
      for (let index = 0; index < count; index++) {
        const entry = list + 2 + index * 12;
        if (entry + 12 > end) break;
        if (view.getUint16(entry, little) !== 0x0112) continue;
        const value = view.getUint16(entry + 8, little);
        return value >= 1 && value <= 8 ? value : 1;
      }
      return 1;
    }
    at += 2 + length;
  }
  return 1;
}

/** a, b, c, d, e, f of a PDF transformation. */
export type Matrix = readonly [number, number, number, number, number, number];

/**
 * What turns the unit square a stored photo fills into the unit square it is seen in, by EXIF
 * orientation, y going up as in a PDF. 6 is a photo to turn a quarter clockwise, 8 the other way.
 */
export function upright(orientation: number): Matrix {
  switch (orientation) {
    case 2:
      return [-1, 0, 0, 1, 1, 0];
    case 3:
      return [-1, 0, 0, -1, 1, 1];
    case 4:
      return [1, 0, 0, -1, 0, 1];
    case 5:
      return [0, -1, -1, 0, 1, 1];
    case 6:
      return [0, -1, 1, 0, 0, 1];
    case 7:
      return [0, 1, 1, 0, 0, 0];
    case 8:
      return [0, 1, -1, 0, 1, 0];
    default:
      return [1, 0, 0, 1, 0, 0];
  }
}

/** The EXIF orientation that turns a page as its /Rotate says, in degrees clockwise. */
export const turnOf = (rotate: number) =>
  ({ 90: 6, 180: 3, 270: 8 })[((rotate % 360) + 360) % 360] ?? 1;

/** The unit square, turned upright and stretched over a box of the page (points, y up). */
export function placeMatrix(
  orientation: number,
  box: { x: number; y: number; width: number; height: number },
): Matrix {
  const [a, b, c, d, e, f] = upright(orientation);
  return [
    a * box.width,
    b * box.height,
    c * box.width,
    d * box.height,
    e * box.width + box.x,
    f * box.height + box.y,
  ];
}

// ---- The plan -----------------------------------------------------------------------------------

export const PAPERS = {
  a4: { label: "A4 (210 × 297 mm)", width: 210, height: 297 },
  a3: { label: "A3 (297 × 420 mm)", width: 297, height: 420 },
  letter: { label: "US Letter (8.5 × 11 in)", width: 215.9, height: 279.4 },
  legal: { label: "US Legal (8.5 × 14 in)", width: 215.9, height: 355.6 },
  tabloid: { label: "US Tabloid (11 × 17 in)", width: 279.4, height: 431.8 },
} as const;
export type PaperId = keyof typeof PAPERS;

export const WAYS = {
  auto: "Whichever needs less paper",
  portrait: "Upright",
  landscape: "Sideways",
} as const;
export type Way = keyof typeof WAYS;

export interface Settings {
  paper: PaperId;
  way: Way;
  /** By the number of sheets side by side, or by the width of the finished poster in millimetres. */
  by: "sheets" | "width";
  across: number;
  width: number;
  /** White edge of every sheet that a printer cannot print on. */
  margin: number;
  /** The strip that two sheets share, to glue on. */
  overlap: number;
}

export interface Plan {
  /** One sheet of paper. */
  sheet: { width: number; height: number };
  margin: number;
  overlap: number;
  /** What a sheet adds to the poster. */
  step: { x: number; y: number };
  columns: number;
  rows: number;
  /** The finished poster. */
  poster: { width: number; height: number };
}

export type Planned = { ok: true; plan: Plan } | { ok: false; error: string };

/** How many sheets a length needs. The small number is for lengths that fit exactly. */
const sheetsFor = (length: number, room: number, step: number) =>
  Math.max(1, Math.ceil((length - room) / step - 1e-6) + 1);

function planOn(settings: Settings, aspect: number, sideways: boolean): Plan | null {
  const paper = PAPERS[settings.paper];
  const { margin, overlap } = settings;
  const sheet = sideways
    ? { width: paper.height, height: paper.width }
    : { width: paper.width, height: paper.height };
  const room = { x: sheet.width - 2 * margin, y: sheet.height - 2 * margin };
  const step = { x: room.x - overlap, y: room.y - overlap };
  if (step.x < 20 || step.y < 20) return null;
  const width = settings.by === "width" ? settings.width : room.x + (settings.across - 1) * step.x;
  const height = width / aspect;
  return {
    sheet,
    margin,
    overlap,
    step,
    columns: sheetsFor(width, room.x, step.x),
    rows: sheetsFor(height, room.y, step.y),
    poster: { width, height },
  };
}

/** The paper left over around the poster, as a part of all of it. */
const waste = (plan: Plan) =>
  1 -
  (plan.poster.width * plan.poster.height) /
    (plan.columns * plan.rows * plan.sheet.width * plan.sheet.height);

/** The sheets of a poster for a picture `aspect` times as wide as high, or what is wrong. */
export function planPoster(settings: Settings, aspect: number): Planned {
  const { by, across, width, margin, overlap, way } = settings;
  const fail = (error: string): Planned => ({ ok: false, error });
  if (!(margin >= 0 && margin <= 40)) return fail("The white edge is 0 to 40 mm.");
  if (!(overlap >= 0 && overlap <= 60)) return fail("The overlap is 0 to 60 mm.");
  if (by === "sheets" && !(Number.isInteger(across) && across >= 1 && across <= 30))
    return fail("Type 1 to 30 sheets side by side.");
  if (by === "width" && !(width >= 50 && width <= LIMITS.maxSide))
    return fail("A poster is 5 cm to 10 metres wide.");
  const plans = (way === "auto" ? [false, true] : [way === "landscape"]).flatMap((sideways) => {
    const plan = planOn(settings, aspect, sideways);
    return plan ? [plan] : [];
  });
  const [first] = plans.sort((a, b) =>
    by === "width"
      ? a.columns * a.rows - b.columns * b.rows || waste(a) - waste(b)
      : waste(a) - waste(b),
  );
  if (!first) return fail("The white edge and the overlap leave no room for the picture.");
  if (first.poster.height > LIMITS.maxSide || first.poster.width > LIMITS.maxSide)
    return fail("This poster would be longer than 10 metres.");
  const sheets = first.columns * first.rows;
  if (sheets > LIMITS.maxSheets)
    return fail(
      `This poster needs ${sheets.toLocaleString("en")} sheets. Up to ${LIMITS.maxSheets} are possible at a time.`,
    );
  return { ok: true, plan: first };
}

/** "B3": the row as a letter and the column as a number, like the squares of a map. */
export const sheetName = (row: number, column: number) => `${rowName(row)}${column + 1}`;

/** A to Z, then AA, AB and so on. */
function rowName(row: number): string {
  const last = String.fromCharCode(65 + (row % 26));
  return row < 26 ? last : `${rowName(Math.floor(row / 26) - 1)}${last}`;
}

export interface Line {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  dashed: boolean;
}

export interface SheetPlan {
  name: string;
  /** The part of the sheet that carries the picture. */
  window: { x: number; y: number; width: number; height: number };
  /** The whole poster, as it lies behind that window. */
  poster: { x: number; y: number; width: number; height: number };
  /** Marks in the white edge: solid ones to cut along, dashed ones where the next sheet begins. */
  marks: Line[];
}

/** What sheet (row, column) shows. */
export function sheetPlan(plan: Plan, row: number, column: number): SheetPlan {
  const { sheet, margin, step, poster, rows, columns } = plan;
  const behind = {
    x: margin - column * step.x,
    y: margin - row * step.y,
    width: poster.width,
    height: poster.height,
  };
  const window = {
    x: margin,
    y: margin,
    width: Math.min(sheet.width - 2 * margin, poster.width - column * step.x),
    height: Math.min(sheet.height - 2 * margin, poster.height - row * step.y),
  };
  const marks: Line[] = [];
  // Marks stay a millimetre off the picture and are at most 6 mm long.
  const long = Math.min(6, margin - 1);
  if (long >= 2) {
    const [left, top] = [window.x, window.y];
    const [right, bottom] = [window.x + window.width, window.y + window.height];
    const upDown = (x: number, dashed: boolean) => {
      marks.push({ x1: x, y1: top - 1 - long, x2: x, y2: top - 1, dashed });
      marks.push({ x1: x, y1: bottom + 1, x2: x, y2: bottom + 1 + long, dashed });
    };
    const across = (y: number, dashed: boolean) => {
      marks.push({ x1: left - 1 - long, y1: y, x2: left - 1, y2: y, dashed });
      marks.push({ x1: right + 1, y1: y, x2: right + 1 + long, y2: y, dashed });
    };
    upDown(left, false);
    upDown(right, false);
    across(top, false);
    across(bottom, false);
    if (plan.overlap > 0) {
      if (column < columns - 1) upDown(left + step.x, true);
      if (row < rows - 1) across(top + step.y, true);
    }
  }
  return { name: sheetName(row, column), window, poster: behind, marks };
}

// ---- What to tell the visitor -------------------------------------------------------------------

/** Dots per inch of a picture `pixels` wide on a poster `width` millimetres wide. */
export const sharpness = (pixels: number, width: number) =>
  Math.round(pixels / (width / MM_PER_INCH));

/** Below this a print looks soft or shows its squares, even from a step back. */
export const SOFT_BELOW = 60;
/** From this on, a poster is sharp from close by. */
export const SHARP_FROM = 150;

const round = (value: number, digits: number) => {
  const by = 10 ** digits;
  return String(Math.round(value * by) / by);
};

/** "120 × 80 cm (47.2 × 31.5 in)". */
export const sizeText = ({ width, height }: { width: number; height: number }) =>
  `${round(width / 10, 1)} × ${round(height / 10, 1)} cm (${round(width / MM_PER_INCH, 1)} × ${round(height / MM_PER_INCH, 1)} in)`;

/** "holiday-poster.pdf". */
export function posterName(name: string): string {
  const dot = name.lastIndexOf(".");
  return safeFilename(`${dot > 0 ? name.slice(0, dot) : name}-poster.pdf`);
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} ${bytes === 1 ? "byte" : "bytes"}`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  const mb = kb / 1024;
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
}

export const checkFile = (file: { size: number }) =>
  file.size > LIMITS.maxInputBytes ? MESSAGES.tooLarge : null;

// ---- Jobs ---------------------------------------------------------------------------------------

export interface PosterJob {
  file: File;
  /** The page of a PDF, from 1. */
  page: number;
  plan: Plan;
  marks: boolean;
  /** Prints the name of each sheet in its white edge. */
  names: boolean;
  /** Adds a first page that shows how the sheets join. */
  map: boolean;
}

export type Job = { kind: "open"; file: File; page: number } | { kind: "make"; job: PosterJob };

export interface Opened {
  kind: Kind;
  /** As it is seen: pixels, or points for a PDF page. */
  width: number;
  height: number;
  /** Pages of a PDF, 1 for a picture. */
  pages: number;
}

export type JobResult =
  | { kind: "open"; opened: Opened; picture: Blob | null }
  | { kind: "make"; bytes: Uint8Array<ArrayBuffer>; sheets: number };
