// Where things lie on the pages of a finished PDF, in millimetres from the top left corner, as PDF.js
// reads them: for the tools that print, where a millimetre matters (ADR 0092). Rotated content is
// given by the box around it.

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PagePlaces {
  width: number;
  height: number;
  /** Each stretch of text, by the start of its baseline; its size in points. */
  texts: { text: string; x: number; y: number; width: number; size: number }[];
  /** The box around each outline that is filled or stroked. */
  shapes: Box[];
  /** Where each picture is drawn, the parts outside the page or a clip included. */
  images: Box[];
}

type Matrix = [number, number, number, number, number, number];
const MM = 25.4 / 72;

const times = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4],
  m[1] * n[4] + m[3] * n[5] + m[5],
];

/** The box around a rectangle of the drawing, on the page. */
function boxOf(
  m: Matrix,
  [x0, y0, x1, y1]: ArrayLike<number> & Iterable<number>,
  high: number,
): Box {
  const corners = [
    [x0, y0],
    [x1, y0],
    [x0, y1],
    [x1, y1],
  ].map(([x = 0, y = 0]) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]);
  const xs = corners.map(([x = 0]) => x);
  const ys = corners.map(([, y = 0]) => high - y);
  const [left, top] = [Math.min(...xs), Math.min(...ys)];
  return {
    x: left * MM,
    y: top * MM,
    width: (Math.max(...xs) - left) * MM,
    height: (Math.max(...ys) - top) * MM,
  };
}

export async function pdfPlaces(buffer: Buffer | Uint8Array): Promise<PagePlaces[]> {
  const pdfjs = await import("../../../../tools/node_modules/pdfjs-dist/legacy/build/pdf.mjs");
  const { OPS } = pdfjs;
  const task = pdfjs.getDocument({ data: new Uint8Array(buffer) });
  try {
    const document = await task.promise;
    const pages: PagePlaces[] = [];
    for (let number = 1; number <= document.numPages; number++) {
      const page = await document.getPage(number);
      const { width: wide, height: high } = page.getViewport({ scale: 1 });
      const found: PagePlaces = {
        width: wide * MM,
        height: high * MM,
        texts: [],
        shapes: [],
        images: [],
      };
      for (const item of (await page.getTextContent()).items) {
        if (!("str" in item) || item.str.trim() === "") continue;
        const [, , c, d, x, y] = item.transform as Matrix;
        found.texts.push({
          text: item.str,
          x: x * MM,
          y: (high - y) * MM,
          width: item.width * MM,
          size: Math.hypot(c, d),
        });
      }
      const { fnArray, argsArray } = await page.getOperatorList();
      let matrix: Matrix = [1, 0, 0, 1, 0, 0];
      const saved: Matrix[] = [];
      fnArray.forEach((name, index) => {
        const args = argsArray[index];
        switch (name) {
          case OPS.save:
            saved.push(matrix);
            break;
          case OPS.restore:
          case OPS.paintFormXObjectEnd:
            matrix = saved.pop() ?? matrix;
            break;
          case OPS.transform:
            matrix = times(matrix, args as Matrix);
            break;
          case OPS.paintFormXObjectBegin:
            saved.push(matrix);
            if (args[0]) matrix = times(matrix, args[0] as Matrix);
            break;
          case OPS.constructPath:
            // A path that only clips ends without paint.
            if (args[0] !== OPS.endPath && args[2]) found.shapes.push(boxOf(matrix, args[2], high));
            break;
          case OPS.paintImageXObject:
            found.images.push(boxOf(matrix, [0, 0, 1, 1], high));
            break;
        }
      });
      pages.push(found);
    }
    return pages;
  } finally {
    await task.destroy();
  }
}
