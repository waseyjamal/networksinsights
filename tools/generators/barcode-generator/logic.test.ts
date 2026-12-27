import { labelSheets } from "@networksinsights/tool-sdk/label-sheets";
import type { TextEnv } from "@networksinsights/tool-sdk/pdf-marks";
import { describe, expect, it } from "vitest";
import {
  type Barcode,
  type BarcodeType,
  barsPath,
  checkDigit,
  checkList,
  checkLook,
  code128Symbols,
  drawCode,
  encode,
  expandUpce,
  imageName,
  isbn13,
  type LabelOptions,
  layOutLabels,
  lostZeros,
  makeSeries,
  outsideRetail,
  pixelModule,
  restoredZeros,
  singleName,
  svgFile,
  TYPE_INFO,
  TYPES,
  widthOfCode,
} from "./logic";
import { blankRaster, fillBoxes, fillOutlines, writePng } from "./raster";

function make(type: BarcodeType, text: string): Barcode {
  const result = encode(type, text);
  if (!result.ok) throw new Error(result.error);
  return result.code;
}
const problem = (type: BarcodeType, text: string) => {
  const result = encode(type, text);
  return result.ok ? "" : result.error;
};
/** The modules of a code as ones and zeros. */
const modules = (code: Barcode) =>
  code.widths.map((width, index) => (index % 2 === 0 ? "1" : "0").repeat(width)).join("");

describe("check digits", () => {
  it("are the ones printed on real products", () => {
    expect(checkDigit("400638133393")).toBe("1");
    expect(checkDigit("03600029145")).toBe("2");
    expect(checkDigit("9638507")).toBe("4");
    expect(checkDigit("1540014128876")).toBe("3");
  });

  it("are added when missing and refused when wrong", () => {
    expect(make("ean13", "890123456789")).toMatchObject({ value: "8901234567890", added: true });
    expect(make("ean13", "8901234567890").added).toBe(false);
    expect(problem("ean13", "8901234567894")).toContain("it is 0, not 4");
    expect(problem("upca", "12345")).toContain("12 digits");
    expect(problem("ean8", "9638507A")).toContain("only digits");
  });

  it("turn an ISBN of ten into one of thirteen", () => {
    expect(isbn13("0-306-40615-2")).toBe("9780306406157");
    expect(isbn13("0-306-40615-3")).toBeNull();
    expect(make("ean13", "0-8044-2957-X").value).toBe("9780804429573");
    expect(make("ean13", "978-0-306-40615-7").value).toBe("9780306406157");
  });
});

describe("EAN and UPC", () => {
  it("have the modules the standard gives", () => {
    // The example of the EAN-13 article: 4006381333931.
    expect(modules(make("ean13", "4006381333931"))).toBe(
      "10100011010100111010111101111010001001011001101010100001010000101000010111010010000101100110101",
    );
    expect(make("ean13", "4006381333931").modules).toBe(95);
    expect(make("ean8", "96385074").modules).toBe(67);
    expect(make("upca", "036000291452").modules).toBe(95);
    expect(make("upce", "04252614").modules).toBe(51);
  });

  it("draw a UPC-A as the EAN-13 with a zero in front", () => {
    expect(modules(make("upca", "036000291452"))).toBe(modules(make("ean13", "0036000291452")));
  });

  it("expand a UPC-E", () => {
    expect(expandUpce("0", "425261")).toBe("04210000526");
    expect(expandUpce("0", "123453")).toBe("01230000045");
    expect(expandUpce("0", "123454")).toBe("01234000005");
    expect(expandUpce("0", "123457")).toBe("01234500007");
    expect(make("upce", "425261").value).toBe("04252614");
    expect(make("upce", "0425261").value).toBe("04252614");
    expect(problem("upce", "24252614")).toContain("starts with 0 or 1");
    expect(problem("upce", "04252615")).toContain("it is 4");
  });
});

describe("Code 128", () => {
  const symbols = (text: string) => code128Symbols([...text].map((char) => char.charCodeAt(0)));

  it("uses set C for digits, and switches only when it is shorter", () => {
    // Start C, 12, 34, check.
    expect(symbols("1234")).toEqual([105, 12, 34, (105 + 12 + 68) % 103]);
    // Two digits between letters are not worth a switch.
    expect(symbols("AB12CD")).toHaveLength(8);
    // Six digits at the end are: B, A, B, to C, 12, 34, 56, check.
    expect(symbols("AB123456").slice(0, 7)).toEqual([104, 33, 34, 99, 12, 34, 56]);
    // An odd digit stands outside set C.
    expect(symbols("12345")).toHaveLength(6);
  });

  it("ends with the stop pattern and is 11 modules a symbol", () => {
    const code = make("code128", "SHELF-A12-0042");
    expect(code.widths.slice(-7)).toEqual([2, 3, 3, 1, 1, 1, 2]);
    expect(code.modules % 11).toBe(2);
    expect(code.widths.slice(0, 6)).toEqual([2, 1, 1, 2, 1, 4]);
  });

  it("has 106 symbols, each three bars and three spaces that add up to 11, all different", () => {
    const seen = new Set<string>();
    for (let code = 32; code < 127; code++) {
      const { widths } = make("code128", `x${String.fromCharCode(code)}x`);
      for (let at = 0; at + 6 <= widths.length - 7; at += 6) {
        const symbol = widths.slice(at, at + 6);
        expect(symbol.reduce((sum, width) => sum + width, 0)).toBe(11);
        // Bars add up to an even number in every symbol but the stop.
        expect(((symbol[0] ?? 0) + (symbol[2] ?? 0) + (symbol[4] ?? 0)) % 2).toBe(0);
        seen.add(symbol.join(""));
      }
    }
    expect(seen.size).toBeGreaterThanOrEqual(96);
  });

  it("refuses what it cannot hold", () => {
    expect(problem("code128", "चाय")).toContain("cannot hold “च”");
    expect(problem("code128", "x".repeat(81))).toContain("80");
    expect(problem("code128", "  ")).toContain("Type the text");
  });
});

describe("GS1-128", () => {
  it("puts Function 1 first and after a field of open length", () => {
    const with10First = make("gs1-128", "(10)AB(01)09501101530003");
    const with01First = make("gs1-128", "(01)09501101530003(10)AB");
    // The open field first costs one more symbol, its Function 1.
    expect(with10First.modules).toBeGreaterThan(with01First.modules);
    expect(with01First.texts[0]?.text).toBe("(01)09501101530003(10)AB");
  });

  it.each([
    ["09501101530003", "number in brackets"],
    ["(01)0950110153000", "exactly 14 digits"],
    ["(01)09501101530004", "should be 3"],
    ["(17)271301", "year, month and day"],
    ["(10)", "nothing after"],
    ["(10)É", "does not allow"],
    [`(10)${"A".repeat(50)}`, "up to 48"],
  ])("explains what is wrong with %s", (text, words) => {
    expect(problem("gs1-128", text)).toContain(words);
  });
});

describe("Code 39 and ITF-14", () => {
  it("have the widths the standards give", () => {
    // Every Code 39 character has nine elements, three of them wide, and a gap after it.
    const code = make("code39", "PART-7741");
    expect(code.widths).toHaveLength(11 * 10 - 1);
    expect(code.modules).toBe(11 * 15 + 10);
    const itf = make("itf14", "15400141288763");
    expect(itf.widths.slice(0, 4)).toEqual([1, 1, 1, 1]);
    expect(itf.widths.slice(-3)).toEqual([3, 1, 1]);
    expect(itf.widths).toHaveLength(4 + 14 * 5 + 3);
    expect(itf.bearer).toBe(true);
    expect(itf.texts[0]?.text).toBe("1 54 00141 28876 3");
  });

  it("refuse small letters and an asterisk", () => {
    expect(problem("code39", "Part")).toContain("only capital letters");
    expect(problem("code39", "A*B")).toContain("cannot hold “*”");
  });
});

describe("the drawing", () => {
  it("makes a UPC and an EAN of the size GS1 gives, quiet zones included", () => {
    const code = make("ean13", "8901234567890");
    expect(widthOfCode(code, 0.33)).toBeCloseTo(37.29);
    const drawing = drawCode(code, { module: 0.33, height: 22.85, text: true });
    // The first bar starts after 11 modules, and the last ends 7 modules before the edge.
    expect(drawing.bars[0]?.x).toBeCloseTo(11 * 0.33);
    const last = drawing.bars.at(-1);
    expect((last?.x ?? 0) + (last?.width ?? 0)).toBeCloseTo(37.29 - 7 * 0.33);
    // Six guard bars are longer than the others.
    expect(drawing.bars.filter((bar) => bar.height > 23)).toHaveLength(6);
    expect(drawing.texts).toHaveLength(13);
    for (const text of drawing.texts) expect(text.y).toBeLessThan(drawing.height);
  });

  it("leaves the text out when it is not wanted, and frames an ITF-14", () => {
    const code = make("itf14", "15400141288763");
    const look = { module: 0.5, height: 30, text: false };
    const drawing = drawCode(code, look);
    expect(drawing.texts).toEqual([]);
    expect(drawing.bars.filter((bar) => bar.width === drawing.width)).toHaveLength(2);
    expect(drawing.height).toBeCloseTo(30 + 8 * 0.5);
  });

  it.each(TYPES)("fits the readable text of %s inside the picture", (type) => {
    const { example, module, height } = TYPE_INFO[type];
    const drawing = drawCode(make(type, example), { module, height, text: true });
    for (const { x, room } of drawing.texts) {
      expect(x - room / 2).toBeGreaterThanOrEqual(0);
      expect(x + room / 2).toBeLessThanOrEqual(drawing.width);
    }
  });

  it("writes boxes as one path, and an SVG that is safe and in millimetres", () => {
    expect(barsPath([{ x: 1, y: 2, width: 0.33, height: 10 }])).toBe("M1 2h0.33v10h-0.33z");
    const svg = svgFile(37.29, 25, "M0 0z", "", "Tea & <b>");
    expect(svg).toContain('width="37.29mm" height="25mm" viewBox="0 0 37.29 25"');
    expect(svg).toContain("<title>Tea &amp; &lt;b&gt;</title>");
  });
});

describe("the PNG", () => {
  it("puts bars on whole pixels", () => {
    expect(pixelModule(0.33, 300)).toEqual({ pixels: 4, module: (4 / 300) * 25.4 });
    expect(pixelModule(0.01, 300).pixels).toBe(1);
  });

  it("fills boxes and outlines, and says its resolution", () => {
    const raster = blankRaster(20, 10);
    fillBoxes(raster, [{ x: 2, y: 1, width: 3, height: 4 }]);
    // A square with a square hole: the inside turns the other way.
    fillOutlines(raster, [
      [10, 1, 18, 1, 18, 9, 10, 9],
      [12, 3, 12, 7, 16, 7, 16, 3],
    ]);
    const at = (x: number, y: number) => raster.pixels[y * 20 + x];
    expect([at(1, 2), at(2, 1), at(4, 4), at(5, 2), at(3, 5)]).toEqual([255, 0, 0, 255, 255]);
    expect([at(10, 1), at(11, 5), at(13, 5), at(17, 8), at(18, 5)]).toEqual([0, 0, 255, 0, 255]);
    const png = writePng(raster, 300, (data) => data);
    const view = new DataView(png.buffer);
    expect([...png.slice(1, 4)].map((byte) => String.fromCharCode(byte)).join("")).toBe("PNG");
    expect([view.getUint32(16), view.getUint32(20)]).toEqual([20, 10]);
    // pHYs comes after IHDR: 300 dots an inch are 11,811 a metre.
    expect(view.getUint32(41)).toBe(11811);
  });
});

describe("lists", () => {
  it("keeps the good codes and explains the others", () => {
    const checked = checkList(
      "ean13",
      [
        { value: "890123456789", caption: " Tea " },
        { value: "", caption: "" },
        { value: "8901234567894", caption: "" },
        { value: "8901234567890", caption: "" },
        { value: "4006381333931", caption: "x".repeat(90) },
      ],
      false,
    );
    expect(checked.items).toEqual([
      { value: "8901234567890", caption: "Tea" },
      { value: "8901234567890", caption: "" },
    ]);
    expect(checked.problems.map(({ row }) => row)).toEqual([3, 5]);
    expect(checked).toMatchObject({ repeated: 1, added: 1 });
  });

  it("notices numbers that lost their zeros in a spreadsheet", () => {
    expect(restoredZeros("upca", "36000291452")).toBe("036000291452");
    expect(restoredZeros("upca", "036000291452")).toBeNull();
    expect(restoredZeros("upce", "4252614")).toBe("04252614");
    expect(restoredZeros("code128", "42")).toBeNull();
    // 0000000000123 has a right check digit, but nobody lost ten zeros.
    expect(restoredZeros("ean13", "123")).toBeNull();
    expect(lostZeros("upca", ["36000291452", "725272730706"])).toEqual({ count: 1, likely: true });
    // Numbers without check digits are right one time in ten: that is no pattern.
    expect(lostZeros("upca", ["36000291452", "72527273070", "72527273071"]).likely).toBe(false);
    expect(checkList("upca", [{ value: "36000291452", caption: "" }], true).items[0]?.value).toBe(
      "036000291452",
    );
  });
});

describe("a series", () => {
  const values = (...of: Parameters<typeof makeSeries>) => {
    const series = makeSeries(...of);
    return series.ok ? series.values : series.error;
  };

  it("counts up the last group of digits and keeps its zeros", () => {
    expect(values("code128", "SHELF-0098-B", 3, 1)).toEqual([
      "SHELF-0098-B",
      "SHELF-0099-B",
      "SHELF-0100-B",
    ]);
    expect(values("code128", "A9", 2, 5)).toEqual(["A9", "A14"]);
  });

  it("counts without the check digit", () => {
    expect(values("ean13", "8901234567890", 2, 1)).toEqual(["890123456789", "890123456790"]);
    expect(values("ean8", "99999995", 2, 1)).toContain("run out");
  });

  it("explains what is missing", () => {
    expect(values("code128", "SHELF", 2, 1)).toContain("needs a number");
    expect(values("code128", "A1", 0, 1)).toContain("1 to 2,000");
    expect(values("code128", "A1", 2, 0.5)).toContain("whole number");
  });
});

describe("sizes and names", () => {
  it("checks the sizes", () => {
    expect(checkLook({ module: 0.33, height: 20 })).toBeNull();
    expect(checkLook({ module: Number.NaN, height: 20 })).toContain("narrowest");
    expect(checkLook({ module: 0.33, height: 2 })).toContain("high");
    expect(outsideRetail("ean13", 0.2)).toBe(true);
    expect(outsideRetail("code128", 0.2)).toBe(false);
  });

  it("names files safely and in order", () => {
    expect(imageName(6, 1200, "../A/B:1", "png")).toBe("0007-A-B-1.png");
    expect(singleName("gs1-128", "(01)09501101530003", "svg")).toBe(
      "gs1-128-01-09501101530003.svg",
    );
  });
});

describe("label sheets", () => {
  const sheet = labelSheets().find((one) => one.id === "a4-21");
  if (!sheet) throw new Error("no sheet");
  const measurer: TextEnv["measurer"] = {
    has: () => true,
    width: (text, _key, size) => [...text].length * size * 0.57,
  };
  const env: TextEnv = { measurer, tally: { missing: {} } };
  const options = (change: Partial<LabelOptions> = {}): LabelOptions => ({
    type: "ean13",
    look: { module: 0.33, height: 22.85, text: true },
    sheet,
    start: 1,
    nudge: { x: 0, y: 0 },
    copies: 1,
    ...change,
  });
  const item = { value: "8901234567890", caption: "Tea 250 g" };

  it("keeps every mark inside its label", () => {
    const laid = layOutLabels([item], options({ copies: 25, start: 20 }), env);
    expect(laid).toMatchObject({ labels: 25, problems: [] });
    expect(laid.pages).toHaveLength(3);
    const { marks } = laid.pages[1] ?? { marks: [] };
    const bars = marks.filter((mark) => mark.kind === "path");
    expect(bars).toHaveLength(21);
    const first = bars[0];
    if (first?.kind !== "path") throw new Error("no bars");
    // Centred on the first label, 7.25 mm from the left and 63.5 mm wide.
    expect(first.x * (25.4 / 72) + 37.29 / 2).toBeCloseTo(7.25 + 63.5 / 2, 3);
    expect(first.y * (25.4 / 72)).toBeGreaterThan(15.15);
  });

  it("makes bars narrower to fit, down to a limit it explains", () => {
    const small = labelSheets().find((one) => one.id === "a4-65") ?? sheet;
    const laid = layOutLabels([item], options({ sheet: small }), env);
    expect(laid.narrowest).toBeLessThan(0.33);
    expect(laid.narrowest).toBeGreaterThan(0.3);
    const long = { value: "A long code of many small letters", caption: "" };
    const refused = layOutLabels([long], options({ type: "code128", sheet: small }), env);
    expect(refused.labels).toBe(0);
    expect(refused.problems[0]?.error).toContain("mm wide");
  });

  it("refuses a line above that cannot fit", () => {
    const refused = layOutLabels([{ ...item, caption: "word ".repeat(40) }], options(), env);
    expect(refused.problems[0]?.error).toContain("too long");
  });
});
