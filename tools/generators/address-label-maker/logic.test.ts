import { labelSheets, POINTS_PER_MM } from "@networksinsights/tool-sdk/label-sheets";
import type { TextEnv } from "@networksinsights/tool-sdk/pdf-marks";
import { describe, expect, it } from "vitest";
import {
  firstTemplate,
  type LabelJob,
  labelLines,
  layOutLabels,
  pastedAddresses,
  SMALLEST,
} from "./logic";

const measurer: TextEnv["measurer"] = {
  has: (code, key) => (key.startsWith("deva") ? code >= 0x900 && code < 0x980 : code < 0x250),
  width: (text, _key, size) => [...text].length * size * 0.55,
};

describe("pastedAddresses", () => {
  it("parts addresses at empty lines", () => {
    expect(pastedAddresses("Asha Rao\n12 MG Road\nPune\n\nImran Khan\nAgra")).toEqual([
      ["Asha Rao", "12 MG Road", "Pune"],
      ["Imran Khan", "Agra", ""],
    ]);
  });

  it("takes one address a line when every line has its commas", () => {
    expect(pastedAddresses("Asha Rao, 12 MG Road, Pune\nImran Khan, 4 Taj Road, Agra")).toEqual([
      ["Asha Rao", "12 MG Road", "Pune"],
      ["Imran Khan", "4 Taj Road", "Agra"],
    ]);
    // One address with a comma or two in it stays one address.
    expect(pastedAddresses("Asha Rao\nFlat 4, B Wing, MG Road\nPune")).toHaveLength(1);
  });

  it("keeps the columns of a spreadsheet", () => {
    expect(pastedAddresses("Asha\tPune\nRavi\tAgra")).toEqual([
      ["Asha", "Pune"],
      ["Ravi", "Agra"],
    ]);
  });
});

describe("firstTemplate", () => {
  it("puts the city, the state and the code on one line and leaves out what no envelope needs", () => {
    expect(
      firstTemplate(["S.No", "Name", "Address 1", "City", "State", "PIN code", "Phone", "Email"]),
    ).toBe("{Name}\n{Address 1}\n{City}, {State} {PIN code}\n{Phone}");
    expect(firstTemplate(["नाम", "पता", "शहर", "पिन कोड"])).toBe("{नाम}\n{पता}\n{शहर} {पिन कोड}");
    expect(firstTemplate(["Column A", "Column B"])).toBe("{Column A}\n{Column B}");
  });
});

describe("labelLines", () => {
  const names = ["Name", "Address 2", "City", "State", "PIN"];
  const template = "{Name}\n{Address 2}\n{City}, {State} {PIN}\nINDIA";

  it("leaves no empty lines and no stray commas", () => {
    expect(labelLines(template, names, ["Asha", "", "Pune", "", "411001"])).toEqual([
      "Asha",
      "Pune 411001",
      "INDIA",
    ]);
    expect(labelLines(template, names, ["Asha", "Flat 4, B Wing", "", "", ""])).toEqual([
      "Asha",
      "Flat 4, B Wing",
      "INDIA",
    ]);
    expect(labelLines("{City}, {State}, {PIN}", names, ["", "", "Pune", "", ""])).toEqual(["Pune"]);
    expect(labelLines("{City}, {State} {PIN}", names, ["", "", "", "Goa", "403001"])).toEqual([
      "Goa 403001",
    ]);
  });

  it("keeps what the visitor typed", () => {
    expect(labelLines("To,\n{Name}\nPIN: {PIN}", names, ["Asha"])).toEqual(["To,", "Asha"]);
    expect(labelLines("PIN: {pin}!\n{Other}", names, ["", "", "", "", "411001"])).toEqual([
      "PIN: 411001!",
      "{Other}",
    ]);
  });
});

describe("layOutLabels", () => {
  const sheet = labelSheets().find((one) => one.id === "a4-21");
  if (!sheet) throw new Error("no sheet");
  const job = (change: Partial<LabelJob> = {}): LabelJob => ({
    template: "{A}\n{B}",
    names: ["A", "B"],
    rows: [
      ["Asha Rao", "12 MG Road"],
      ["आशा राव", "पुणे"],
    ],
    style: { font: "sans", size: 11, align: "left", bold: true },
    sheet,
    start: 1,
    nudge: { x: 0, y: 0 },
    copies: 1,
    ...change,
  });
  const texts = (laid: ReturnType<typeof layOutLabels>, page = 0) =>
    (laid.pages[page]?.marks ?? []).flatMap((mark) => (mark.kind === "text" ? [mark] : []));

  it("sets each address inside its label, the first line in bold", () => {
    const laid = layOutLabels(job(), measurer);
    expect(laid).toMatchObject({ labels: 2, smaller: 0, problems: [] });
    const marks = texts(laid);
    // The two Hindi words of the name are set one after the other.
    expect(marks.map((mark) => mark.font)).toEqual([
      "sans-bold",
      "sans",
      "deva-bold",
      "deva-bold",
      "deva",
    ]);
    // 7.25 mm to the label and 3 mm into it.
    expect(marks[0]?.x).toBeCloseTo(10.25 * POINTS_PER_MM);
    expect(marks[2]?.x).toBeCloseTo(76.25 * POINTS_PER_MM);
    for (const mark of marks) {
      expect(mark.y / POINTS_PER_MM).toBeGreaterThan(15.15 + 3);
      expect(mark.y / POINTS_PER_MM).toBeLessThan(15.15 + 38.1 - 3);
    }
  });

  it("goes on to the next sheet, with copies, from any label", () => {
    const laid = layOutLabels(job({ start: 20, copies: 3 }), measurer);
    expect(laid.labels).toBe(6);
    expect(laid.pages).toHaveLength(2);
    // One of Asha's three labels and all three of the other address are on the second sheet.
    expect(texts(laid, 1)).toHaveLength(2 + 3 * 3);
  });

  it("makes letters smaller before it gives up, and names what does not fit", () => {
    const rows = [
      ["Asha Rao", "A long address ".repeat(14)],
      ["Ravi", "word ".repeat(400)],
    ];
    const laid = layOutLabels(job({ rows }), measurer);
    expect(laid).toMatchObject({ labels: 1, smaller: 1 });
    expect(laid.problems).toEqual([
      expect.objectContaining({ row: 2, error: expect.stringContaining(`${SMALLEST} points`) }),
    ]);
    const words = texts(laid)
      .map((mark) => mark.text)
      .join(" ");
    // Nothing of the long one is lost.
    expect(words.match(/address/g)).toHaveLength(14);
  });

  it("names a script it has no letters for", () => {
    const laid = layOutLabels(job({ rows: [["ராஜா", "Chennai"]] }), measurer);
    expect(laid.labels).toBe(0);
    expect(laid.problems[0]?.error).toContain("Tamil");
  });

  it("passes over an empty row", () => {
    expect(layOutLabels(job({ rows: [["", ""]] }), measurer)).toMatchObject({
      labels: 0,
      problems: [],
      pages: [],
    });
  });
});
