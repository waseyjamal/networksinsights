import { defineWorker, ToolError, type WorkerContext } from "@networksinsights/tool-sdk/worker";
import {
  clip,
  concatTransformationMatrix,
  drawObject,
  endPath,
  PDFDocument,
  type PDFFont,
  type PDFName,
  type PDFPage,
  popGraphicsState,
  pushGraphicsState,
  rectangle,
  rgb,
  StandardFonts,
} from "pdf-lib";
import {
  type Job,
  type JobResult,
  jpegOrientation,
  type Kind,
  kindOf,
  LIMITS,
  type Line,
  MESSAGES,
  type Opened,
  type Plan,
  POINTS_PER_MM,
  type PosterJob,
  placeMatrix,
  sheetName,
  sheetPlan,
  sizeText,
  turnOf,
} from "./logic";

// The Web Worker of "Poster Printer" (ADR 0092). The picture goes into the PDF once, a JPG byte for
// byte as it is and a PDF page as drawing, not as a picture; every sheet shows its own part of it. The
// letters are Helvetica, which every PDF reader has, so no font is loaded. Nothing leaves the device.

const DARK = rgb(0.2, 0.2, 0.2);
const LIGHT = rgb(0.55, 0.55, 0.55);

async function openPdf(bytes: Uint8Array): Promise<PDFDocument> {
  let pdf: PDFDocument;
  try {
    pdf = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
  } catch {
    throw new ToolError(MESSAGES.badPdf);
  }
  if (pdf.isEncrypted) throw new ToolError(MESSAGES.encrypted);
  return pdf;
}

/** The part of a PDF page a reader shows: its CropBox, as far as it lies on the page. */
function seenBox(page: PDFPage) {
  const media = page.getMediaBox();
  const crop = page.getCropBox();
  const left = Math.max(media.x, crop.x);
  const bottom = Math.max(media.y, crop.y);
  const right = Math.min(media.x + media.width, crop.x + crop.width);
  const top = Math.min(media.y + media.height, crop.y + crop.height);
  if (!(right - left > 1 && top - bottom > 1)) throw new ToolError(MESSAGES.badPdf);
  return { left, bottom, right, top };
}

async function open(file: File, number: number): Promise<JobResult> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const kind = kindOf(bytes);
  if (!kind) throw new ToolError(MESSAGES.unsupported);
  if (kind !== "pdf") {
    let bitmap: ImageBitmap;
    try {
      bitmap = await createImageBitmap(new Blob([bytes]));
    } catch {
      throw new ToolError(MESSAGES.badPicture);
    }
    const { width, height } = bitmap;
    bitmap.close();
    if (width * height > LIMITS.maxPixels) throw new ToolError(MESSAGES.tooManyPixels);
    // The page shows the visitor's own file as the preview.
    return { kind: "open", opened: { kind, width, height, pages: 1 }, picture: null };
  }
  const pdf = await openPdf(bytes);
  const pages = pdf.getPageCount();
  if (number < 1 || number > pages) throw new ToolError(MESSAGES.noPage);
  const page = pdf.getPage(number - 1);
  const { left, bottom, right, top } = seenBox(page);
  const turned = page.getRotation().angle % 180 !== 0;
  const [across, up] = [right - left, top - bottom];
  const { drawPage } = await import("./draw-page");
  const picture = await drawPage(bytes, number);
  const opened: Opened = {
    kind,
    width: turned ? up : across,
    height: turned ? across : up,
    pages,
  };
  return { kind: "open", opened, picture };
}

interface Drawable {
  /** Makes it known to a page, and gives its name there. */
  name: (page: PDFPage) => PDFName;
  orientation: number;
  /** What its own drawing measures: 1 by 1 for a picture, points for a PDF page. */
  width: number;
  height: number;
}

/** Puts the picture or the page into the PDF, once. */
async function embed(pdf: PDFDocument, file: File, number: number): Promise<Drawable> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const kind: Kind | null = kindOf(bytes);
  if (kind === "pdf") {
    const page = (await openPdf(bytes)).getPage(number - 1);
    const box = seenBox(page);
    const embedded = await pdf.embedPage(page, box);
    return {
      name: (sheet) => sheet.node.newXObject("Poster", embedded.ref),
      orientation: turnOf(page.getRotation().angle),
      width: box.right - box.left,
      height: box.top - box.bottom,
    };
  }
  try {
    let orientation = 1;
    let image: Awaited<ReturnType<typeof pdf.embedPng>>;
    if (kind === "jpg") {
      orientation = jpegOrientation(bytes);
      image = await pdf.embedJpg(bytes);
    } else if (kind === "png") image = await pdf.embedPng(bytes);
    else {
      // A PDF cannot hold a WebP picture: it is saved as a fine JPG, on white.
      const bitmap = await createImageBitmap(new Blob([bytes]));
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const context = canvas.getContext("2d");
      if (!context) throw new Error("no canvas");
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, bitmap.width, bitmap.height);
      context.drawImage(bitmap, 0, 0);
      bitmap.close();
      const blob = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.95 });
      image = await pdf.embedJpg(new Uint8Array(await blob.arrayBuffer()));
    }
    return {
      name: (sheet) => sheet.node.newXObject("Poster", image.ref),
      orientation,
      width: 1,
      height: 1,
    };
  } catch {
    throw new ToolError(MESSAGES.badPicture);
  }
}

/** Draws the poster over `poster`, cut to `window`; millimetres from the top left of the page. */
function drawPart(
  page: PDFPage,
  poster: Drawable,
  at: { x: number; y: number; width: number; height: number },
  window: { x: number; y: number; width: number; height: number },
) {
  const mm = POINTS_PER_MM;
  const high = page.getHeight();
  const [a, b, c, d, e, f] = placeMatrix(poster.orientation, {
    x: at.x * mm,
    y: high - (at.y + at.height) * mm,
    width: at.width * mm,
    height: at.height * mm,
  });
  page.pushOperators(
    pushGraphicsState(),
    rectangle(
      window.x * mm,
      high - (window.y + window.height) * mm,
      window.width * mm,
      window.height * mm,
    ),
    clip(),
    endPath(),
    // The drawing's own size comes off here: a picture is 1 by 1, a PDF page is in points.
    concatTransformationMatrix(
      a / poster.width,
      b / poster.width,
      c / poster.height,
      d / poster.height,
      e,
      f,
    ),
    drawObject(poster.name(page)),
    popGraphicsState(),
  );
}

function drawLine(page: PDFPage, { x1, y1, x2, y2, dashed }: Line, color = DARK) {
  const mm = POINTS_PER_MM;
  const high = page.getHeight();
  page.drawLine({
    start: { x: x1 * mm, y: high - y1 * mm },
    end: { x: x2 * mm, y: high - y2 * mm },
    thickness: 0.5,
    color,
    ...(dashed ? { dashArray: [1.5, 1.5] } : {}),
  });
}

/** The first page: the poster made small, with the sheets drawn over it and how to join them. */
function drawMap(pdf: PDFDocument, plan: Plan, poster: Drawable, font: PDFFont, bold: PDFFont) {
  const mm = POINTS_PER_MM;
  const { sheet, step, rows, columns } = plan;
  const page = pdf.addPage([sheet.width * mm, sheet.height * mm]);
  const high = page.getHeight();
  const edge = Math.max(12, plan.margin);
  const lines = [
    `${sizeText(plan.poster)}, ${rows * columns} sheets: ${rows} down and ${columns} across.`,
    "1. Print at 100% (actual size), not fit to page.",
    "2. Lay the sheets out as on this map. The name of each one is in its lower edge.",
    plan.overlap > 0
      ? "3. Cut off the white edge at the left and the top of each sheet that touches another one there."
      : "3. Cut off the white edges where two sheets meet.",
    plan.overlap > 0
      ? "4. Glue it over the sheet before it, up to the dashed marks, so that the picture runs on."
      : "4. Join the sheets edge to edge with tape on the back.",
  ];
  page.drawText("How the sheets join", {
    x: edge * mm,
    y: high - (edge + 5) * mm,
    size: 15,
    font: bold,
    color: DARK,
  });
  const room = (sheet.width - 2 * edge) * mm;
  let down = edge + 11;
  for (const line of lines) {
    // One size smaller on a narrow sheet, so that no line runs out of it.
    const size = Math.min(9, (9 * room) / font.widthOfTextAtSize(line, 9));
    page.drawText(line, { x: edge * mm, y: high - down * mm, size, font, color: DARK });
    down += 5;
  }
  const area = { width: sheet.width - 2 * edge, height: sheet.height - down - 2 - edge };
  const whole = {
    width: plan.sheet.width - 2 * plan.margin + (columns - 1) * step.x,
    height: plan.sheet.height - 2 * plan.margin + (rows - 1) * step.y,
  };
  const scale = Math.min(area.width / whole.width, area.height / whole.height);
  const [x, y] = [edge, down + 2];
  const box = { x, y, width: plan.poster.width * scale, height: plan.poster.height * scale };
  drawPart(page, poster, box, box);
  for (let row = 0; row < rows; row++)
    for (let column = 0; column < columns; column++) {
      const left = x + column * step.x * scale;
      const top = y + row * step.y * scale;
      const wide = (column === columns - 1 ? whole.width - column * step.x : step.x) * scale;
      const tall = (row === rows - 1 ? whole.height - row * step.y : step.y) * scale;
      for (const [x1, y1, x2, y2] of [
        [left, top, left + wide, top],
        [left, top, left, top + tall],
        [left + wide, top, left + wide, top + tall],
        [left, top + tall, left + wide, top + tall],
      ] as const)
        drawLine(page, { x1, y1, x2, y2, dashed: false }, LIGHT);
      const name = sheetName(row, column);
      const size = Math.max(5, Math.min(14, tall * mm * 0.3, wide * mm * 0.3));
      const across = bold.widthOfTextAtSize(name, size);
      const middle = { x: (left + wide / 2) * mm, y: high - (top + tall / 2) * mm };
      // On a white plate: the picture behind may have any colour.
      page.drawRectangle({
        x: middle.x - across / 2 - size * 0.3,
        y: middle.y - size * 0.6,
        width: across + size * 0.6,
        height: size * 1.2,
        color: rgb(1, 1, 1),
      });
      page.drawText(name, {
        x: middle.x - across / 2,
        y: middle.y - size * 0.35,
        size,
        font: bold,
        color: DARK,
      });
    }
}

const breathe = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

async function make(job: PosterJob, { progress, signal }: WorkerContext): Promise<JobResult> {
  const { plan } = job;
  const mm = POINTS_PER_MM;
  const pdf = await PDFDocument.create();
  pdf.setTitle("Poster");
  const poster = await embed(pdf, job.file, job.page);
  signal.throwIfAborted();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const sheets = plan.rows * plan.columns;
  if (job.map && sheets > 1) drawMap(pdf, plan, poster, font, bold);
  for (let index = 0; index < sheets; index++) {
    progress({ done: index, total: sheets });
    await breathe();
    signal.throwIfAborted();
    const row = Math.floor(index / plan.columns);
    const column = index % plan.columns;
    const { name, window, poster: behind, marks } = sheetPlan(plan, row, column);
    const page = pdf.addPage([plan.sheet.width * mm, plan.sheet.height * mm]);
    drawPart(page, poster, behind, window);
    if (job.marks) for (const line of marks) drawLine(page, line);
    if (job.names && plan.margin >= 5)
      page.drawText(
        `Sheet ${name}: row ${row + 1} of ${plan.rows}, ${column + 1} of ${plan.columns} across`,
        {
          x: (plan.margin + 8) * mm,
          y: (plan.margin / 2) * mm - 2.5,
          size: 7,
          font,
          color: DARK,
        },
      );
  }
  const bytes = (await pdf.save()) as Uint8Array<ArrayBuffer>;
  return { kind: "make", bytes, sheets };
}

defineWorker<Job, JobResult>((input, context) =>
  input.kind === "open" ? open(input.file, input.page) : make(input.job, context),
);
