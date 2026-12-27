import { expect, describe as group, it } from "vitest";
import {
  type Change,
  checkFile,
  compareLooks,
  compareTexts,
  describe,
  extraPages,
  type Grey,
  gather,
  LIMITS,
  lookChange,
  MESSAGES,
  marksOf,
  outputName,
  type PageText,
  pagesToLook,
  type TextPiece,
  wordsOf,
} from "./logic";

/** A page of 100 by 100 points with a line of text every ten points, starting at the top. */
function page(lines: (string | TextPiece[])[], top = 20): PageText {
  return {
    width: 100,
    height: 100,
    pieces: lines.flatMap((line, i) =>
      typeof line === "string" ? (line === "" ? [] : [piece(line, 5, top + i * 10)]) : line,
    ),
  };
}
const piece = (text: string, x: number, y: number, more: Partial<TextPiece> = {}): TextPiece => ({
  text,
  x,
  y,
  dx: 1,
  dy: 0,
  length: text.length * 2,
  size: 5,
  ...more,
});

const OPTIONS = { method: "auto", skipRepeats: true } as const;
const compare = (left: PageText[], right: PageText[], options = {}) =>
  compareTexts(left, right, { ...OPTIONS, ...options });
const brief = (changes: readonly Change[]) =>
  changes.map((change) => [
    change.kind,
    change.before,
    change.after,
    change.leftPage,
    change.rightPage,
  ]);
const texts = (pages: PageText[]) => wordsOf(pages).map((word) => word.text);

group("files", () => {
  it("takes PDFs up to 50 MB and names the copies", () => {
    expect(checkFile({ name: "a.pdf", type: "application/pdf", size: 1 })).toBeNull();
    expect(checkFile({ name: "a.pdf", type: "", size: LIMITS.maxInputBytes + 1 })).toMatch("50 MB");
    expect(checkFile({ name: "a.docx", type: "x", size: 1 })).toBe(MESSAGES.notAPdf);
    expect(outputName("Lease v2.pdf")).toBe("Lease v2-marked.pdf");
  });
});

group("words", () => {
  it("cuts pieces at spaces and joins a word a PDF holds in two pieces", () => {
    const pages = [
      page([
        [piece("Pay", 5, 20), piece("ment ", 11.2, 20), piece("due", 20, 20), piece("now", 30, 20)],
      ]),
    ];
    expect(texts(pages)).toEqual(["Payment", "due", "now"]);
    const [first] = wordsOf(pages);
    // One box over both pieces: from 5 to 19.2 points of 100.
    expect(first?.boxes).toHaveLength(1);
    expect(first?.boxes[0]?.x).toBeCloseTo(0.05);
    expect(first?.boxes[0]?.width).toBeGreaterThan(0.12);
  });

  it("joins a word cut at the end of a line, and keeps a real hyphen", () => {
    const cut = [page(["the agree-", "ment is a well-", "known one"])];
    expect(texts(cut)).toEqual(["the", "agreement", "is", "a", "wellknown", "one"]);
    const whole = [page(["the agreement is a", "well-known one"])];
    expect(compare(cut, whole).changes).toEqual([]);
    expect(wordsOf(cut)[1]?.boxes).toHaveLength(2);
  });

  it("reads ligatures and curly quotes as the letters they stand for", () => {
    expect(
      compare([page(["the \ufb01rst \u2018draft\u2019"])], [page(["the first 'draft'"])]).changes,
    ).toEqual([]);
  });

  it("places turned text along its own direction", () => {
    const [word] = wordsOf([page([[piece("side", 50, 80, { dx: 0, dy: -1, length: 20 })]])]);
    const box = word?.boxes[0];
    expect(box?.y).toBeCloseTo(0.6);
    expect(box?.height).toBeCloseTo(0.2);
    expect(box?.width).toBeCloseTo(0.051);
  });
});

group("changes in the words", () => {
  const lease = ["Rent is due on the first.", "Notice is 30 days in writing.", "Pets are allowed."];

  it("finds changed, added and removed words, with their places", () => {
    const { changes, same } = compare(
      [page(lease)],
      [
        page([
          "Rent is due on the first.",
          "Notice is 45 days in writing.",
          "Pets are never allowed.",
        ]),
      ],
    );
    expect(brief(changes)).toEqual([
      ["changed", "30", "45", 1, 1],
      ["added", "", "never", 1, 1],
    ]);
    expect(same).toBe(14);
    expect(changes[0]?.left[0]?.y).toBeCloseTo(0.26);
    expect(changes[1]?.left).toEqual([]);
    expect(brief(compare([page(["a b c d"])], [page(["a d"])]).changes)).toEqual([
      ["removed", "b c", "", 1, 1],
    ]);
  });

  it("does not report text that moved to another line or page", () => {
    const moved = [
      page(["A new clause stands here."]),
      page(["Rent is due", "on the first. Notice is 30", "days in writing. Pets are allowed."]),
    ];
    expect(brief(compare([page(lease)], moved).changes)).toEqual([
      ["added", "", "A new clause stands here.", 1, 1],
    ]);
  });

  it("reads two changes around one small word as one, and marks only what changed", () => {
    const { changes } = compare(
      [page(["within ten of thirty days"])],
      [page(["within six of forty days"])],
    );
    expect(brief(changes)).toEqual([["changed", "ten of thirty", "six of forty", 1, 1]]);
    expect(changes[0]?.left.length).toBe(2);
  });

  it("leaves out page numbers and repeated headers, unless told not to", () => {
    const paged = (texts: string[], total: number) =>
      texts.map((text, i) => ({
        ...page([text], 50),
        pieces: [
          piece("Lease draft", 5, 6),
          piece(text, 5, 50),
          piece(`Page ${i + 1} of ${total}`, 40, 97),
        ],
      }));
    const left = paged(["one", "two"], 2);
    const right = paged(["one", "two", "three"], 3);
    expect(brief(compare(left, right).changes)).toEqual([["added", "", "three", 2, 3]]);
    expect(compare(left, right, { skipRepeats: false }).changes.length).toBeGreaterThan(1);
  });
});

/** A white page in grey with black boxes: [x, y, width, height]. */
function picture(
  boxes: [number, number, number, number][],
  shift: [number, number] = [0, 0],
): Grey {
  const [width, height] = [360, 480];
  const pixels = new Uint8Array(width * height).fill(250);
  for (const [x, y, w, h] of boxes)
    for (let v = y + shift[1]; v < y + shift[1] + h; v++)
      for (let u = x + shift[0]; u < x + shift[0] + w; u++)
        if (u >= 0 && v >= 0 && u < width && v < height) pixels[v * width + u] = 20;
  return { width, height, pixels };
}
/** Words on lines, as boxes. */
const PRINT: [number, number, number, number][] = Array.from({ length: 40 }, (_, i) => [
  40 + (i % 5) * 55 + ((i * 7) % 11),
  40 + Math.floor(i / 5) * 40,
  40,
  8,
]);

group("changes in the looks", () => {
  it("finds nothing in the same page, also when the scan lies a little elsewhere", () => {
    expect(compareLooks(picture(PRINT), picture(PRINT)).left).toEqual([]);
    expect(compareLooks(picture(PRINT), picture(PRINT, [7, -9])).left).toEqual([]);
  });

  it("frames what is new, in the right place of both pages", () => {
    const shift: [number, number] = [6, 5];
    const { left, right } = compareLooks(
      picture(PRINT),
      picture([...PRINT, [100, 400, 80, 20]], shift),
    );
    expect(left).toHaveLength(1);
    const [box] = right;
    expect((box?.x ?? 0) * 360).toBeLessThanOrEqual(106);
    expect((box?.x ?? 0) * 360).toBeGreaterThan(106 - 14);
    expect(((box?.x ?? 0) + (box?.width ?? 0)) * 360).toBeGreaterThanOrEqual(184);
    expect((left[0]?.x ?? 0) * 360).toBeCloseTo((box?.x ?? 0) * 360 - 6, 3);
  });

  it("ignores dust", () => {
    expect(compareLooks(picture(PRINT), picture([...PRINT, [200, 420, 2, 2]])).left).toEqual([]);
  });

  it("looks only at pages without words, or at all of them when asked", () => {
    const [scan, text] = [page([""]), page(["words"])];
    expect(pagesToLook([text, scan, scan], [text, scan, text], "auto")).toEqual([2]);
    expect(pagesToLook([text, scan, scan], [text, scan], "looks")).toEqual([1, 2]);
  });
});

it("puts all changes in page order and collects the marks of one file", () => {
  const words = compare([page(["a b"]), page(["c"])], [page(["a b"]), page(["d"])]);
  const box = { x: 0, y: 0, width: 0.1, height: 0.1 };
  const all = gather(words, [lookChange(1, [box], [box]), ...extraPages(2, 3)], [1], 0);
  expect(all.changes.map((change) => change.rightPage)).toEqual([1, 2, 3]);
  expect(all.counts).toEqual({ added: 1, removed: 0, changed: 2 });
  expect(marksOf(all.changes, "left").map((mark) => [mark.page, mark.tone])).toEqual([
    [1, "changed"],
    [2, "changed"],
  ]);
  expect(describe(all.changes[0] as Change, "left")).toBe("Looks different here");
  expect(describe(all.changes[2] as Change, "left")).toBe("Nothing");
  expect(describe(all.changes[2] as Change, "right")).toBe("Page 3");
});
