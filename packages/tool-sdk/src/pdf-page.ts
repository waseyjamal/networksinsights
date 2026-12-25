// Where things a visitor puts on a page land in the PDF (ADR 0057, ADR 0094): a place is a fraction of
// the page as it is seen, whatever its size, its turn and its crop box. Edit PDF adds text and pictures
// with it, Fillable PDF Form Creator places fields. Pure: no DOM, no Node, no network.

/**
 * The longest side of a page preview, in pixels. 1,600 by 1,600 is 2,560,000 pixels, far below the
 * 16,777,216 pixels Safari on iPhone and iPad allows for one canvas, and only one page is drawn
 * at a time.
 */
export const PREVIEW_MAX_SIDE = 1600;

/** Fractions of the page as it is seen: 0 to 1 from the top left. */
export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A page as PDF.js and pdf-lib see it: its visible box in PDF points, and its turn. */
export interface PageGeometry {
  /** The crop box: what a viewer shows, in the page's own coordinates. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** Clockwise turn in degrees, from the page's /Rotate. */
  rotation: number;
}

export function normalRotation(rotation: number): number {
  return (((Math.round(rotation / 90) * 90) % 360) + 360) % 360;
}

/** The size of a page as it is seen: a page turned a quarter shows its sides swapped. */
export function seenSize(page: PageGeometry): { width: number; height: number } {
  return normalRotation(page.rotation) % 180 === 90
    ? { width: page.height, height: page.width }
    : { width: page.width, height: page.height };
}

/**
 * A point given as fractions of the page as seen (from the top left) in the PDF's own coordinates
 * (from the bottom left of the unturned page, including the crop box's offset).
 */
export function toPdfPoint(fx: number, fy: number, page: PageGeometry): { x: number; y: number } {
  const seen = seenSize(page);
  const sx = fx * seen.width;
  const sy = (1 - fy) * seen.height;
  const turn = normalRotation(page.rotation);
  const { width: W, height: H } = page;
  const own =
    turn === 90
      ? { x: W - sy, y: sx }
      : turn === 180
        ? { x: W - sx, y: H - sy }
        : turn === 270
          ? { x: sy, y: H - sx }
          : { x: sx, y: sy };
  return { x: page.x + own.x, y: page.y + own.y };
}

/**
 * A box given as fractions of the seen page, as pdf-lib draws it: the corner that is the bottom
 * left as seen, the size in points, and the turn that keeps it upright as seen.
 */
export function toPdfBox(box: Box, page: PageGeometry) {
  const seen = seenSize(page);
  const corner = toPdfPoint(box.x, box.y + box.height, page);
  return {
    x: corner.x,
    y: corner.y,
    width: box.width * seen.width,
    height: box.height * seen.height,
    rotate: normalRotation(page.rotation),
  };
}

/** Keeps a box on the page: no part of it past an edge. */
export function clampBox(box: Box): Box {
  const width = Math.min(1, Math.max(0.01, box.width));
  const height = Math.min(1, Math.max(0.01, box.height));
  return {
    x: Math.min(1 - width, Math.max(0, box.x)),
    y: Math.min(1 - height, Math.max(0, box.y)),
    width,
    height,
  };
}

/**
 * The scale to draw a page preview at: the page's longest side becomes `PREVIEW_MAX_SIDE` pixels,
 * whatever the page size, so a huge page never makes a huge canvas.
 */
export function previewScale(width: number, height: number): number {
  const longest = Math.max(width, height);
  if (longest <= 0) return 1;
  return PREVIEW_MAX_SIDE / longest;
}

/** The preview's size in whole pixels: at least 1, at most `PREVIEW_MAX_SIDE` a side. */
export function previewSize(width: number, height: number) {
  const scale = previewScale(width, height);
  const fit = (value: number) => Math.min(PREVIEW_MAX_SIDE, Math.max(1, Math.round(value * scale)));
  return { width: fit(width), height: fit(height) };
}
