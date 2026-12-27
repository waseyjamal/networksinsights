import type { TextEnv } from "@networksinsights/tool-sdk/pdf-marks";
import { describe, expect, it } from "vitest";
import {
  type Certificate,
  COLORS,
  checkPicture,
  DESIGNS,
  designMarks,
  fileName,
  firstItems,
  layCertificate,
  nameColumn,
  PAGES,
  type PageId,
  type TextItem,
  tint,
  withName,
} from "./logic";

const measurer: TextEnv["measurer"] = {
  has: (code, key) =>
    key.startsWith("deva")
      ? code >= 0x900 && code < 0x980
      : code < (key === "script" ? 0x100 : 0x250),
  width: (text, _key, size) => [...text].length * size * 0.5,
};
const color = COLORS[0].id;
const certificate = (change: Partial<Certificate> = {}): Certificate => ({
  page: "a4-landscape",
  design: "classic",
  color,
  background: null,
  items: firstItems(color),
  ...change,
});
const lay = (name: string, change: Partial<Certificate> = {}) =>
  layCertificate(certificate(change), ["Name"], [name], measurer);
const only = (change: Partial<TextItem>): Partial<Certificate> => ({
  items: firstItems(color)
    .filter((item) => item.id === "name")
    .map((item) => ({ ...item, ...change })),
});
const texts = (laid: ReturnType<typeof lay>) =>
  laid.page.marks.flatMap((mark) => (mark.kind === "text" ? [mark] : []));

describe("designMarks", () => {
  it("stays on the page for every design and page size", () => {
    for (const design of DESIGNS)
      for (const id of Object.keys(PAGES) as PageId[]) {
        const { width, height } = PAGES[id];
        const marks = designMarks(design, color, width, height);
        expect(marks.length).toBeGreaterThan(4);
        for (const mark of marks) {
          if (mark.kind !== "path") throw new Error(mark.kind);
          expect(mark.d).not.toMatch(/NaN|Infinity|undefined/);
          // Where each shape starts; what follows is drawn from there.
          const [x = -1, y = -1] = (mark.d.match(/-?[\d.]+/g) ?? []).map(Number);
          expect(x).toBeGreaterThanOrEqual(0);
          expect(x).toBeLessThanOrEqual(width + 0.01);
          expect(y).toBeGreaterThanOrEqual(0);
          expect(y).toBeLessThanOrEqual(height + 0.01);
        }
      }
  });

  it("mixes a colour with white", () => {
    expect(tint("000000", 0)).toBe("000000");
    expect(tint("000000", 1)).toBe("FFFFFF");
    expect(tint("1F3A5F", 0.5)).toBe("8F9DAF");
  });
});

describe("the list", () => {
  it("finds the column with the names, and always knows {Name}", () => {
    expect(nameColumn(["S.No", "Student Name", "Class"])).toBe(1);
    expect(nameColumn(["कक्षा", "नाम"])).toBe(1);
    expect(nameColumn(["Column A"])).toBe(0);
    const { names, row } = withName(["No", "Student"], 1);
    expect(names).toEqual(["No", "Student", "Name"]);
    expect(row(["7", "Asha"])).toEqual(["7", "Asha", "Asha"]);
    expect(withName(["name", "Class"], 0).names).toEqual(["name", "Class"]);
  });

  it("names the files in the order of the list, with the whole name", () => {
    expect(fileName(6, 120, "Asha Rao")).toBe("007 Asha Rao.pdf");
    expect(fileName(0, 9, "Dr. Asha Rao")).toBe("1 Dr. Asha Rao.pdf");
    expect(fileName(0, 9, "../a:b")).not.toMatch(/[/:]/);
    expect(fileName(0, 9, "कमला देवी")).toBe("1 कमला देवी.pdf");
    expect(fileName(1, 9, "")).toBe("2.pdf");
  });
});

describe("layCertificate", () => {
  it("sets the name in the middle of the page, in the flowing hand", () => {
    const laid = lay("Asha Rao");
    expect(laid.problem).toBeNull();
    const name = texts(laid).find((mark) => mark.text === "Asha Rao");
    expect(name).toMatchObject({ font: "script", size: 46, color });
    const wide = 8 * 46 * 0.5;
    expect(name?.x).toBeCloseTo((PAGES["a4-landscape"].width - wide) / 2);
    const { name: box } = laid.boxes;
    expect(box?.y).toBe(0.385);
  });

  it("makes a long name smaller on its one line, and names one that is far too long", () => {
    const long = lay("A".repeat(40), only({}));
    expect(long).toMatchObject({ problem: null, smaller: true });
    const [mark] = texts(long);
    expect(mark?.text).toBe("A".repeat(40));
    expect((mark?.size ?? 0) * 20).toBeLessThanOrEqual(0.7 * PAGES["a4-landscape"].width);
    expect(lay("A".repeat(200), only({})).problem).toContain("too long for its line");
  });

  it("wraps a text that may take more lines, and says when it runs off the page", () => {
    const laid = lay("one two three four five six", only({ oneLine: false, width: 0.3 }));
    expect(texts(laid).length).toBeGreaterThan(1);
    const { name: box } = laid.boxes;
    expect(box?.height).toBeGreaterThan(0.1);
    expect(lay("word ".repeat(120), only({ oneLine: false })).problem).toContain(
      "runs off the page",
    );
  });

  it("changes the whole name to italics when the flowing hand lacks a letter", () => {
    expect(texts(lay("Zoë Łuk", only({}))).map((mark) => mark.font)).toEqual(["serif-italic"]);
    expect(texts(lay("कमला", only({}))).map((mark) => mark.font)).toEqual(["deva"]);
    expect(lay("ராஜா", only({})).problem).toContain("Tamil");
  });

  it("starts lines at either side", () => {
    const { width } = PAGES["a4-landscape"];
    expect(texts(lay("Asha", only({ align: "left" })))[0]?.x).toBeCloseTo(0.15 * width);
    expect(texts(lay("Asha", only({ align: "right" })))[0]?.x).toBeCloseTo(0.85 * width - 4 * 23);
  });

  it("shows the whole of the visitor's background, and pictures in their own shape", () => {
    const laid = lay("Asha", {
      design: "own",
      background: { width: 1000, height: 1000 },
      items: [
        { id: "logo", kind: "picture", picture: "logo", x: 0.4, y: 0.1, width: 0.2, aspect: 2 },
      ],
    });
    const { width, height } = PAGES["a4-landscape"];
    const [background, logo] = laid.page.marks;
    expect(background).toMatchObject({ kind: "image", path: "background", width: height, height });
    expect(background).toMatchObject({ x: (width - height) / 2, y: 0 });
    expect(logo).toMatchObject({ path: "logo", width: 0.2 * width, height: 0.1 * width });
  });

  it("draws a line to sign on above its text", () => {
    const line = lay("Asha").page.marks.filter((mark) => mark.kind === "line");
    expect(line).toHaveLength(2);
    expect(line[0]).toMatchObject({ y1: 0.79 * PAGES["a4-landscape"].height });
  });
});

describe("checkPicture", () => {
  it("takes the pictures every browser opens, up to 25 MB", () => {
    expect(checkPicture({ name: "a.png", size: 10, type: "image/png" })).toBeNull();
    expect(checkPicture({ name: "a.JPG", size: 10, type: "" })).toBeNull();
    expect(checkPicture({ name: "a.pdf", size: 10, type: "application/pdf" })).toContain("JPG");
    expect(checkPicture({ name: "a.png", size: 26 * 1024 * 1024, type: "image/png" })).toContain(
      "25 MB",
    );
  });
});
