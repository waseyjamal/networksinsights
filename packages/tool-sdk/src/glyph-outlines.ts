// The letters of a font as outlines (ADR 0092): for a picture that must not depend on the fonts of
// the device that opens it (Barcode Generator), and for finding the lines a pen follows (Handwriting
// Worksheet Maker). The font is opened with fontkit by the tool's worker.ts and handed in, so Hindi
// letters join. Pure: no DOM, no Node, no network.

/** One step of an outline, as fontkit gives it, with y going up in units of the font. */
export interface GlyphCommand {
  command: string;
  args: readonly number[];
}

/** The parts of a fontkit font used here. */
export interface ShapingFont {
  unitsPerEm: number;
  hasGlyphForCodePoint(code: number): boolean;
  layout(text: string): {
    advanceWidth: number;
    glyphs: readonly { id: number; path: { commands: readonly GlyphCommand[] } }[];
    positions: readonly { xAdvance: number; yAdvance: number; xOffset: number; yOffset: number }[];
  };
}

/** The width of a text at a size, in the unit of the size. */
export const textWidth = (font: ShapingFont, text: string, size: number) =>
  (font.layout(text).advanceWidth / font.unitsPerEm) * size;

/** The outlines of a text from (x, y), its baseline, with y going down as on a page. */
export function outlineText(
  font: ShapingFont,
  text: string,
  size: number,
  x: number,
  y: number,
): GlyphCommand[] {
  const scale = size / font.unitsPerEm;
  const { glyphs, positions } = font.layout(text);
  const out: GlyphCommand[] = [];
  let pen = 0;
  let rise = 0;
  glyphs.forEach((glyph, index) => {
    const place = positions[index];
    const [left, up] = [pen + (place?.xOffset ?? 0), rise + (place?.yOffset ?? 0)];
    for (const { command, args } of glyph.path.commands)
      out.push({
        command,
        args: args.map((value, at) =>
          at % 2 === 0 ? x + (left + value) * scale : y - (up + value) * scale,
        ),
      });
    pen += place?.xAdvance ?? 0;
    rise += place?.yAdvance ?? 0;
  });
  return out;
}

const LETTERS: Readonly<Record<string, string>> = {
  moveTo: "M",
  lineTo: "L",
  quadraticCurveTo: "Q",
  bezierCurveTo: "C",
  closePath: "Z",
};

/** Outlines as SVG path data, rounded to `digits` decimals. */
export function pathData(commands: readonly GlyphCommand[], digits = 3): string {
  const by = 10 ** digits;
  return commands
    .map(
      ({ command, args }) =>
        `${LETTERS[command] ?? ""}${args.map((value) => Math.round(value * by) / by).join(" ")}`,
    )
    .join("");
}

/** Outlines as closed lines of points, [x0, y0, x1, y1, …], each curve in steps of about `step`. */
export function flattenOutline(commands: readonly GlyphCommand[], step: number): number[][] {
  const lines: number[][] = [];
  let line: number[] = [];
  let [x, y] = [0, 0];
  const close = () => {
    if (line.length >= 6) lines.push(line);
    line = [];
  };
  for (const { command, args } of commands) {
    const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0] = args;
    if (command === "closePath") {
      close();
      continue;
    }
    if (command === "moveTo") {
      close();
      line.push(a, b);
      [x, y] = [a, b];
      continue;
    }
    if (command === "lineTo") {
      line.push(a, b);
      [x, y] = [a, b];
      continue;
    }
    const cubic = command === "bezierCurveTo";
    const [endX, endY] = cubic ? [e, f] : [c, d];
    const length =
      Math.hypot(a - x, b - y) + Math.hypot(c - a, d - b) + (cubic ? Math.hypot(e - c, f - d) : 0);
    const steps = Math.min(64, Math.max(2, Math.ceil(length / step)));
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const u = 1 - t;
      line.push(
        cubic
          ? u * u * u * x + 3 * u * u * t * a + 3 * u * t * t * c + t * t * t * e
          : u * u * x + 2 * u * t * a + t * t * c,
        cubic
          ? u * u * u * y + 3 * u * u * t * b + 3 * u * t * t * d + t * t * t * f
          : u * u * y + 2 * u * t * b + t * t * d,
      );
    }
    [x, y] = [endX, endY];
  }
  close();
  return lines;
}
