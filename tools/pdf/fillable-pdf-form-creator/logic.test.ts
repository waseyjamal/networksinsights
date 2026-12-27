import type { TextEnv } from "@networksinsights/tool-sdk/pdf-marks";
import { describe, expect, it } from "vitest";
import {
  checkFile,
  checkItems,
  checkPages,
  copyItem,
  fieldRect,
  freeName,
  fromMm,
  type Item,
  isLatin,
  type Kind,
  MESSAGES,
  newItem,
  optionsOf,
  outputName,
  type PageGeometry,
  type Placing,
  printedMarks,
  seenMatrix,
  seenSize,
  tabOrder,
  toMm,
  toPdfPoint,
  typedSize,
} from "./logic";

const PLACE: Placing = { id: "a", page: 1, width: 600, height: 800, items: [], names: [] };
let count = 0;
const make = (kind: Kind, items: Item[] = [], part: Partial<Item> = {}): Item => ({
  ...newItem(kind, { ...PLACE, id: `i${++count}`, items }),
  ...part,
});

describe("adding fields", () => {
  it("names each one and puts it under the last", () => {
    const first = make("text");
    const second = make("text", [first]);
    expect([first.name, second.name]).toEqual(["Text 1", "Text 2"]);
    expect(second.box.y).toBeGreaterThan(first.box.y + first.box.height);
    expect(second.box.x).toBe(first.box.x);
    expect(first.box.width * 600).toBeCloseTo(220);
  });

  it("starts at the top again when the page is full", () => {
    const low = make("text", [], { box: { x: 0.1, y: 0.95, width: 0.3, height: 0.03 } });
    expect(make("text", [low]).box.y).toBeCloseTo(0.08);
  });

  it("joins a new circle to the question that is chosen", () => {
    const one = { ...make("choice"), name: "Size", required: true };
    const two = newItem("choice", { ...PLACE, items: [one], selected: one });
    expect([two.name, two.value, two.required]).toEqual(["Size", "Answer 2", true]);
    const other = newItem("choice", { ...PLACE, items: [one], selected: null });
    expect(other.name).toBe("Question 1");
  });

  it("copies with a name of its own, and a circle as one more answer", () => {
    const text = make("text", [], { name: "Phone", maxLength: 10 });
    const copy = copyItem(text, { ...PLACE, id: "b", items: [text] });
    expect(copy).toMatchObject({ id: "b", name: "Phone 1", maxLength: 10 });
    const circle = make("choice", [], { name: "Size", value: "Answer 1" });
    expect(copyItem(circle, { ...PLACE, id: "c", items: [circle] })).toMatchObject({
      name: "Size",
      value: "Answer 2",
    });
  });

  it("never takes a name the PDF has, whatever its capitals", () => {
    expect(freeName("Text", ["text 1", "Text 2"])).toBe("Text 3");
    expect(freeName("Text 7", [])).toBe("Text 1");
  });
});

describe("checkItems", () => {
  const texts = (items: Item[], names: string[] = []) =>
    checkItems(items, names).map((problem) => problem.text);

  it("is content with a good form", () => {
    const circles = ["S", "M"].map((value) => make("choice", [], { name: "Size", value }));
    expect(
      texts([make("text"), make("check"), make("list"), make("sign"), make("label"), ...circles]),
    ).toEqual([]);
  });

  it("says what is wrong with names", () => {
    const twins = [make("text", [], { name: "A" }), make("check", [], { name: "A " })];
    expect(texts(twins)).toEqual(["Two fields are named “A”. Each needs its own name."]);
    expect(texts([make("text", [], { name: " " })])).toEqual(["A text box has no name."]);
    expect(texts([make("text", [], { name: "a.b" })])[0]).toContain("dot");
    expect(texts([make("text", [], { name: "Old" })], ["Old"])[0]).toContain("already");
  });

  it("says what is wrong with answers", () => {
    const circle = (value: string) => make("choice", [], { name: "Size", value });
    expect(texts([circle("S")])[0]).toContain("one circle");
    expect(texts([circle("S"), circle("S ")])).toEqual(["Two answers to “Size” are the same."]);
    expect(texts([circle("S"), circle("")])[0]).toContain("empty");
    expect(texts([make("list", [], { options: " \n" })])[0]).toContain("no answers");
    expect(
      texts([make("list", [], { options: "Delhi\n\u092e\u0941\u0902\u092c\u0908" })])[0],
    ).toContain("Latin");
    expect(texts([make("label", [], { value: " " })])[0]).toContain("empty");
  });

  it("knows the letters a dropdown can show", () => {
    expect(isLatin("Z\u00fcrich \u2013 5 \u20ac")).toBe(true);
    for (const text of ["\u03b1", "\u0928", "\u20b9", "\ud83d\ude00", "a\tb"])
      expect(isLatin(text), text).toBe(false);
    expect(optionsOf({ options: " a \n\na\r\nb" })).toEqual(["a", "b"]);
  });
});

describe("tabOrder", () => {
  it("goes line by line, left to right, page by page", () => {
    const at = (id: string, page: number, x: number, y: number) =>
      make("text", [], { id, page, box: { x, y, width: 0.2, height: 0.03 } });
    const items = [
      at("e", 2, 0.1, 0.1),
      at("d", 1, 0.1, 0.5),
      at("b", 1, 0.6, 0.095),
      at("a", 1, 0.1, 0.1),
      at("c", 1, 0.8, 0.105),
    ];
    expect(tabOrder(items).map((item) => item.id)).toEqual(["a", "b", "c", "d", "e"]);
  });
});

describe("places on turned and cropped pages", () => {
  const page: PageGeometry = { x: 10, y: 20, width: 600, height: 800, rotation: 0 };
  const box = { x: 0.1, y: 0.2, width: 0.3, height: 0.05 };

  it("gives a field its rectangle", () => {
    const rect = fieldRect(box, page);
    expect([rect.x, rect.y, rect.width, rect.height].map(Math.round)).toEqual([70, 620, 180, 40]);
    const turned = fieldRect(box, { ...page, rotation: 90 });
    expect([turned.width, turned.height].map(Math.round)).toEqual([30, 240]);
  });

  it("maps the page as seen to the PDF's own points at every turn", () => {
    for (const rotation of [0, 90, 180, 270]) {
      const where = { ...page, rotation };
      const [a, b, c, d, e, f] = seenMatrix(where);
      const { width, height } = seenSize(where);
      for (const [fx, fy] of [
        [0, 0],
        [1, 1],
        [0.25, 0.7],
      ] as const) {
        const x = fx * width;
        const y = (1 - fy) * height;
        const wanted = toPdfPoint(fx, fy, where);
        expect(a * x + c * y + e).toBeCloseTo(wanted.x);
        expect(b * x + d * y + f).toBeCloseTo(wanted.y);
      }
    }
  });

  it("turns parts of a page into millimetres and back", () => {
    expect(toMm(0.5, 595.28)).toBe(105);
    expect(toMm(fromMm(12.5, 600), 600)).toBe(12.5);
  });
});

describe("what is printed", () => {
  const env: TextEnv = {
    measurer: {
      has: (code: number) => code < 0x3000,
      width: (_: unknown, text: string) => text.length,
    } as unknown as TextEnv["measurer"],
    tally: { missing: {} },
  };

  it("prints labels line by line and a line to sign on", () => {
    const { marks } = printedMarks(
      [
        make("label", [], {
          value: "Name\nin full",
          size: 10,
          box: { x: 0.1, y: 0.1, width: 0.2, height: 0.02 },
        }),
        make("sign", [], { box: { x: 0.1, y: 0.5, width: 0.5, height: 0.1 } }),
        make("text"),
      ],
      { width: 600, height: 800 },
      env,
    );
    expect(marks.map((mark) => mark.kind)).toEqual(["text", "text", "line"]);
    const [one, two, line] = marks;
    expect(one).toMatchObject({ x: 60, text: "Name", size: 10 });
    expect(two?.kind === "text" && one?.kind === "text" && two.y - one.y).toBeCloseTo(13.5);
    expect(line).toMatchObject({ x1: 60, x2: 360 });
    expect(line?.kind === "line" && line.y1).toBeCloseTo(480);
  });

  it("counts letters no font has", () => {
    printedMarks([make("label", [], { value: "\u4e2d" })], { width: 600, height: 800 }, env);
    expect(Object.keys(env.tally.missing).length).toBe(1);
  });

  it("types letters that fit the box", () => {
    expect(typedSize(22, false)).toBe(12);
    expect(typedSize(14, false)).toBe(8.5);
    expect(typedSize(5, false)).toBe(6);
    expect(typedSize(80, true)).toBe(11);
  });
});

describe("files", () => {
  it("takes PDFs up to 50 MB and 100 pages", () => {
    expect(checkFile({ name: "a.pdf", type: "", size: 5 })).toBeNull();
    expect(checkFile({ name: "a.doc", type: "", size: 5 })).toBe(MESSAGES.notAPdf);
    expect(checkFile({ name: "a.pdf", type: "", size: 51 * 1024 * 1024 })).toContain("50 MB");
    expect(checkPages(100)).toBeNull();
    expect(checkPages(101)).toContain("101 pages");
    expect(outputName("Leave form.PDF")).toBe("Leave form-fillable.pdf");
  });
});
