import { parseXml } from "@networksinsights/tool-sdk/xml";
import { describe, expect, it } from "vitest";
import {
  checkFile,
  colorOfPiece,
  dropDoubles,
  type FontInfo,
  type Found,
  LIMITS,
  type Matrix,
  MESSAGES,
  outputName,
  type Piece,
  type Pixels,
  pagesForRun,
  pictureBehind,
  pictureSize,
  pieceOf,
  plainColor,
  settle,
  textBoxes,
} from "./logic";
import { buildPptx, deckSize, type Slide } from "./pptx";

const FONT: FontInfo = { name: "Helvetica", bold: false, italic: false, serif: false, mono: false };
const piece = (
  text: string,
  x: number,
  y: number,
  size = 20,
  part: Partial<Piece> = {},
): Piece => ({
  text,
  x,
  y,
  width: text.length * size * 0.5,
  size,
  font: FONT,
  angle: 0,
  rtl: false,
  color: "000000",
  ...part,
});
const linesOf = (pieces: Piece[]) =>
  textBoxes(pieces).map((box) =>
    box.lines.map((line) => line.runs.map((run) => run.text).join("|")),
  );

describe("pieceOf", () => {
  const of = (matrix: Matrix, text = "Hi", font = FONT, vertical = false) =>
    pieceOf({ text, width: 20, matrix, rtl: false, vertical }, font);

  it("takes upright and turned text, with its size and angle", () => {
    expect(of([12, 0, 0, -12, 50, 60])).toMatchObject({ x: 50, y: 60, size: 12, angle: 0 });
    // Reading downwards, and upwards as beside a chart.
    expect(of([0, 12, 12, 0, 0, 0])).toMatchObject({ angle: 90, size: 12 });
    expect(of([0, -12, -12, 0, 0, 0])).toMatchObject({ angle: 270 });
  });

  it("leaves in the picture what a box cannot show", () => {
    expect(of([-12, 0, 0, -12, 0, 0]), "mirrored").toBeNull();
    expect(of([12, 0, 9, -12, 0, 0]), "slanted far").toBeNull();
    expect(of([40, 0, 0, -10, 0, 0]), "stretched").toBeNull();
    expect(of([1, 0, 0, -1, 0, 0]), "tiny").toBeNull();
    expect(of([12, 0, 0, -12, 0, 0], "\ue001"), "private letters").toBeNull();
    expect(of([12, 0, 0, -12, 0, 0], "l", { ...FONT, name: "ABCDEF+Wingdings" })).toBeNull();
    expect(of([12, 0, 0, -12, 0, 0], "c", { ...FONT, name: "ABCDEF+CCIcons" })).toBeNull();
    expect(of([12, 0, 0, -12, 0, 0], "a", FONT, true), "top to bottom").toBeNull();
  });

  it("calls a small slant italic", () => {
    expect(of([12, 0, 2.5, -12, 0, 0])?.font.italic).toBe(true);
  });
});

describe("settle", () => {
  const found = (text: string, x: number, readable = true): Found => {
    const one = piece(text, x, 100);
    return { ...one, piece: readable ? one : null };
  };

  it("makes boxes of Hindi whose letters are in order", () => {
    const words = [found("\u0928\u092e\u0938\u094d\u0924\u0947 \u0915\u093f", 0), found("Hi", 200)];
    expect(settle(words)).toMatchObject({ unsure: false, kept: [] });
    expect(settle(words).pieces).toHaveLength(2);
  });

  it("keeps Hindi in the picture when the PDF holds it as it is drawn", () => {
    // The sign for i comes before its letter, or a letter has no name.
    for (const words of [
      [found("\u093f\u0915", 0), found("\u0915", 100), found("2026", 200)],
      [found("\u0935\u093e", 0), found("\u0000\u0937", 20, false), found("2026", 200)],
    ]) {
      const { pieces, kept, unsure } = settle(words);
      expect(unsure).toBe(true);
      expect(pieces.map((one) => one.text)).toEqual(["2026"]);
      expect(kept).toHaveLength(2);
    }
    // A sign in a piece of its own belongs to the letter it touches.
    const split = [found("\u0915", 0), found("\u0947", 10)];
    expect(settle(split).unsure).toBe(false);
  });

  it("does not doubt other scripts", () => {
    expect(settle([found("cafe\u0301", 0), found("\u0301", 90)]).unsure).toBe(false);
    expect(settle([found("\ue001", 0, false), found("Hi", 50)])).toMatchObject({
      unsure: false,
      kept: [{ text: "\ue001" }],
    });
  });
});

describe("text boxes", () => {
  it("joins lines of one block and keeps others apart", () => {
    expect(
      linesOf([
        piece("Title", 50, 60, 40),
        piece("First line", 50, 120),
        piece("second line", 50, 144),
        piece("Far below", 50, 260),
        piece("Beside", 400, 120),
      ]),
    ).toEqual([["Title"], ["First line", "second line"], ["Beside"], ["Far below"]]);
  });

  it("knows centred and right-hand blocks", () => {
    const centred = textBoxes([piece("Thank you all", 135, 100), piece("Asha", 180, 124)]);
    expect(centred).toMatchObject([{ align: "center", x: 135 }]);
    const right = textBoxes([piece("12,000", 140, 100), piece("900", 170, 124)]);
    expect(right).toMatchObject([{ align: "right" }]);
    expect(textBoxes([piece("Alone", 0, 50)])[0]?.align).toBe("left");
  });

  it("turns signs before lines into bullets and indents what follows them", () => {
    const [box] = textBoxes([
      piece("\u2022", 50, 100),
      piece("One point", 80, 100),
      piece("that goes on", 80, 124),
      piece("\u2022", 50, 148),
      piece("Another", 80, 148),
    ]);
    expect(box?.x).toBe(50);
    expect(box?.lines.map((line) => [line.bullet, line.indent])).toEqual([
      ["\u2022", 30],
      [null, 30],
      ["\u2022", 30],
    ]);
  });

  it("puts a space where words are apart, and a new run where the look changes", () => {
    const bold = { ...FONT, name: "Helvetica-Bold" };
    const [box] = textBoxes([
      piece("Total", 50, 100),
      piece("due", 106, 100),
      piece("now", 142, 100, 20, { font: bold, color: "FF0000" }),
    ]);
    expect(box?.lines[0]?.runs).toMatchObject([
      { text: "Total due ", bold: false, family: "Arial" },
      { text: "now", bold: true, color: "FF0000" },
    ]);
  });

  it("gives cells of a table their own boxes, and keeps a list's number with its words", () => {
    // 16 points apart at 20 points: closer than two columns, further than two words.
    expect(
      linesOf([
        piece("North", 50, 100),
        piece("1,200", 116, 100),
        piece("South", 50, 130),
        piece("9,800", 116, 130),
      ]),
    ).toEqual([
      ["North", "South"],
      ["1,200", "9,800"],
    ]);
    expect(linesOf([piece("2.", 50, 100), piece("Eggs", 86, 100)])).toEqual([["2. Eggs"]]);
  });

  it("keeps text written from right to left in its order", () => {
    const [box] = textBoxes([
      piece("\u05d0\u05d1", 100, 50, 20, { rtl: true }),
      piece("\u05d2\u05d3", 60, 50, 20, { rtl: true }),
    ]);
    expect(box).toMatchObject({ rtl: true, align: "right" });
    expect(box?.lines[0]?.runs[0]?.text).toBe("\u05d0\u05d1 \u05d2\u05d3");
  });

  it("turns a box around its middle", () => {
    // "Sales" beside an axis, read upwards: it starts at (100, 300) and ends 50 points higher.
    const [box] = textBoxes([piece("Sales", 100, 300, 20, { angle: 270 })]);
    const middle = [(box?.x ?? 0) + (box?.width ?? 0) / 2, (box?.y ?? 0) + (box?.height ?? 0) / 2];
    expect(middle[1]).toBeCloseTo(275);
    expect(middle[0]).toBeGreaterThan(88);
    expect(middle[0]).toBeLessThan(100);
    expect(box).toMatchObject({ angle: 270, width: 50 });
  });

  it("keeps once what was drawn twice for a bold look", () => {
    expect(
      dropDoubles([piece("A", 10, 10), piece("A", 10.5, 10), piece("A", 40, 10)]),
    ).toHaveLength(2);
  });
});

describe("the page with and without its text", () => {
  const sheet = (color: number[]): Pixels => {
    const data = new Uint8ClampedArray(60 * 40 * 4);
    for (let at = 0; at < data.length; at++) data[at] = at % 4 === 3 ? 255 : (color[at % 4] ?? 0);
    return { width: 60, height: 40, data };
  };
  const paint = (
    pixels: Pixels,
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    color: number[],
  ) => {
    for (let y = y0; y < y1; y++)
      for (let x = x0; x < x1; x++) pixels.data.set(color, (y * pixels.width + x) * 4);
  };
  const word = piece("Hi", 5, 15, 5, { width: 10 });

  it("reads the colour of a word, not of its soft edge", () => {
    const bare = sheet([255, 255, 255]);
    const full = sheet([255, 255, 255]);
    paint(full, 12, 22, 24, 30, [120, 160, 220]);
    paint(full, 14, 23, 22, 29, [0, 64, 128]);
    expect(colorOfPiece(word, full, bare, 2)).toBe("004080");
    expect(colorOfPiece(word, bare, bare, 2), "invisible").toBeNull();
  });

  it("takes the word out of the picture and leaves the rest", () => {
    const bare = sheet([255, 255, 255]);
    const full = sheet([255, 255, 255]);
    paint(full, 12, 22, 24, 30, [0, 0, 0]);
    // A sign in a font of its own, drawn as text too.
    paint(full, 45, 22, 50, 30, [200, 0, 0]);
    const behind = pictureBehind(full, bare, [word], [piece("*", 22, 15, 5, { width: 3 })], 2);
    expect([...behind.data.slice((25 * 60 + 15) * 4, (25 * 60 + 15) * 4 + 3)]).toEqual([
      255, 255, 255,
    ]);
    expect(behind.data[(25 * 60 + 47) * 4]).toBe(200);
    expect(plainColor(behind)).toBeNull();
    expect(plainColor(bare)).toBe("FFFFFF");
  });
});

describe("the file", () => {
  const slide: Slide = {
    width: 720,
    height: 405,
    behind: { picture: { type: "png", bytes: new Uint8Array(3) } },
    boxes: textBoxes([
      piece("Q&A <1>\u0001", 50, 60, 40, { font: { ...FONT, name: 'My"Font' } }),
      piece("Turned", 100, 300, 20, { angle: 90 }),
    ]),
  };
  const { files, media } = buildPptx(
    [slide, { ...slide, height: 720, boxes: [], behind: { color: "112233" } }],
    "A & B",
  );

  it("holds well-formed parts, all of them listed and linked", () => {
    for (const [path, text] of Object.entries(files)) expect(parseXml(text).ok, path).toBe(true);
    const types = files["[Content_Types].xml"] ?? "";
    for (const [, part = ""] of types.matchAll(/PartName="\/([^"]+)"/g))
      expect(files[part], part).toBeDefined();
    const known = new Set([...Object.keys(files), ...media.map((one) => one.path)]);
    for (const [path, text] of Object.entries(files)) {
      if (!path.endsWith(".rels")) continue;
      const folder = path.replace(/_rels\/[^/]+$/, "");
      for (const [, target = ""] of text.matchAll(/Target="([^"]+)"/g)) {
        const full = new URL(target, `http://x/${folder}`).pathname.slice(1);
        expect(known.has(full), `${path} to ${target}`).toBe(true);
      }
    }
  });

  it("writes the words as text, their size, colour and turn", () => {
    const xml = files["ppt/slides/slide1.xml"] ?? "";
    expect(xml).toContain("<a:t>Q&amp;A &lt;1&gt;</a:t>");
    expect(xml).toContain('sz="4000"');
    expect(xml).toContain('rot="5400000"');
    expect(xml).toContain("My&quot;Font");
    expect(files["ppt/presentation.xml"]).toContain('<p:sldSz cx="9144000" cy="5143500"/>');
  });

  it("fits a page of another shape in the middle", () => {
    const xml = files["ppt/slides/slide2.xml"] ?? "";
    // 720 by 720 on 720 by 405: a square of 405 points.
    expect(xml).toContain('<a:off x="2000250" y="0"/><a:ext cx="5143500" cy="5143500"/>');
    expect(xml).toContain("112233");
  });

  it("keeps slides within the sizes PowerPoint takes", () => {
    expect(deckSize({ width: 720, height: 405 })).toEqual({ width: 720, height: 405 });
    expect(Math.max(...Object.values(deckSize({ width: 9000, height: 3000 })))).toBe(56 * 72);
    expect(Math.min(...Object.values(deckSize({ width: 20, height: 30 })))).toBe(72);
  });
});

describe("files and pages", () => {
  it("checks the file, the pages and the picture's size", () => {
    expect(checkFile({ name: "a.pdf", type: "", size: 1 })).toBeNull();
    expect(checkFile({ name: "a.key", type: "", size: 1 })).toBe(MESSAGES.notAPdf);
    expect(checkFile({ name: "a.pdf", type: "", size: LIMITS.maxInputBytes + 1 })).toContain(
      "100 MB",
    );
    expect(pagesForRun("chosen", "2-3, 1", 5)).toEqual({ ok: true, pages: [1, 2, 3] });
    expect(pagesForRun("all", "", 201)).toMatchObject({ ok: false });
    expect(pagesForRun("chosen", "x", 5)).toMatchObject({ ok: false });
    expect(pictureSize(720, 405)).toEqual({ width: 1440, height: 810 });
    expect(pictureSize(3000, 1500)).toEqual({ width: 2400, height: 1200 });
    expect(outputName("Q3.PDF")).toBe("Q3.pptx");
  });
});
