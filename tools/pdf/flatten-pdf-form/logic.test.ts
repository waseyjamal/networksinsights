import { describe, expect, it } from "vitest";
import {
  boxOf,
  checkFile,
  type FieldInfo,
  filledCount,
  isShown,
  MESSAGES,
  outputName,
  placement,
  plural,
  valueText,
} from "./logic";

/** A point taken through a `cm` matrix. */
const apply = (m: number[], x: number, y: number) => [
  (m[0] ?? 0) * x + (m[2] ?? 0) * y + (m[4] ?? 0),
  (m[1] ?? 0) * x + (m[3] ?? 0) * y + (m[5] ?? 0),
];

describe("where a field's look is drawn", () => {
  it("puts a look whose box matches the widget exactly on the widget", () => {
    expect(placement({ x: 100, y: 700, width: 200, height: 20 }, [0, 0, 200, 20], [])).toEqual([
      1, 0, 0, 1, 100, 700,
    ]);
  });

  it("stretches a look drawn at another size to fill the widget", () => {
    const m = placement({ x: 50, y: 50, width: 100, height: 10 }, [0, 0, 50, 5], []) ?? [];
    expect(apply(m, 0, 0)).toEqual([50, 50]);
    expect(apply(m, 50, 5)).toEqual([150, 60]);
  });

  it("allows for a box that does not start at 0", () => {
    const m = placement({ x: 10, y: 20, width: 30, height: 40 }, [-5, -5, 25, 35], []) ?? [];
    expect(apply(m, -5, -5)).toEqual([10, 20]);
    expect(apply(m, 25, 35)).toEqual([40, 60]);
  });

  it("allows for a look turned by its own Matrix, as rotated widgets are drawn", () => {
    // A 20 × 100 box turned a quarter by its Matrix covers 100 × 20, which fits the widget.
    const matrix = [0, 1, -1, 0, 20, 0];
    const m = placement({ x: 200, y: 300, width: 100, height: 20 }, [0, 0, 20, 100], matrix) ?? [];
    expect(m).toEqual([1, 0, 0, 1, 280, 300]);
    // The box corner (20, 0), through the Matrix and then the placement, is the widget's top
    // right corner, and (20, 100) its top left.
    const [x, y] = apply(matrix, 20, 0);
    expect(apply(m, x ?? 0, y ?? 0)).toEqual([300, 320]);
    const [u, v] = apply(matrix, 20, 100);
    expect(apply(m, u ?? 0, v ?? 0)).toEqual([200, 320]);
  });

  it("draws nothing for an empty box or widget", () => {
    expect(placement({ x: 0, y: 0, width: 0, height: 10 }, [0, 0, 10, 10], [])).toBeNull();
    expect(placement({ x: 0, y: 0, width: 10, height: 10 }, [0, 0, 0, 10], [])).toBeNull();
  });

  it("reads a rectangle whichever corners it names", () => {
    expect(boxOf([300, 720, 100, 700])).toEqual({ x: 100, y: 700, width: 200, height: 20 });
  });
});

describe("which widgets are drawn", () => {
  it("leaves out hidden widgets and those not shown on screen, and keeps printable ones", () => {
    expect(isShown(0)).toBe(true);
    expect(isShown(4)).toBe(true);
    expect(isShown(2)).toBe(false);
    expect(isShown(32)).toBe(false);
    expect(isShown(4 | 32)).toBe(false);
  });
});

describe("the field list", () => {
  const fields: FieldInfo[] = [
    { name: "name", kind: "text", value: "Asha Rao" },
    { name: "agree", kind: "checkbox", value: "on" },
    { name: "newsletter", kind: "checkbox", value: "" },
    { name: "notes", kind: "text", value: "" },
    { name: "submit", kind: "button", value: "" },
    { name: "sig", kind: "signature", value: "" },
  ];

  it("shows each value in words", () => {
    expect(fields.map(valueText)).toEqual([
      "Asha Rao",
      "Checked",
      "Not checked",
      "Empty",
      "No value",
      "Not signed",
    ]);
    expect(filledCount(fields)).toBe(2);
    expect(plural(1, "field", "fields")).toBe("1 field");
    expect(plural(3, "field", "fields")).toBe("3 fields");
  });

  it("checks the file and names the result", () => {
    expect(checkFile({ name: "form.pdf", type: "", size: 100 })).toBeNull();
    expect(checkFile({ name: "form.docx", type: "", size: 100 })).toBe(MESSAGES.notAPdf);
    expect(checkFile({ name: "big.pdf", type: "application/pdf", size: 60 * 1024 * 1024 })).toBe(
      "This file is larger than 50 MB.",
    );
    expect(outputName("Tax Form.PDF")).toBe("Tax Form-flattened.pdf");
    expect(outputName(".pdf")).toBe("form-flattened.pdf");
  });
});
