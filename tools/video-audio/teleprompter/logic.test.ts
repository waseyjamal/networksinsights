import { describe, expect, it } from "vitest";
import { packageMessage, scriptOf } from "./document";
import {
  actionOf,
  changeSpeed,
  emptyWork,
  fileProblem,
  LIMITS,
  type Mark,
  MESSAGES,
  moveTo,
  nextStop,
  packed,
  paragraphsOf,
  placeOf,
  timeFor,
  totalWords,
  transformOf,
  unpacked,
  waitLeft,
  wordsAt,
  wordsIn,
  wordsRead,
} from "./logic";

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const docx = (body: string) => (path: string) =>
  path === "word/document.xml"
    ? `<w:document xmlns:w="${W}"><w:body>${body}</w:body></w:document>`
    : path === "_rels/.rels"
      ? '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'
      : null;
const p = (text: string) => `<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`;

describe("the script", () => {
  it("counts words, not dashes, in English and Hindi", () => {
    expect(wordsIn("Good evening, and welcome — it's 9 o'clock.")).toBe(7);
    expect(wordsIn("नमस्ते और स्वागत है")).toBe(4);
    expect(wordsIn("  ---  ")).toBe(0);
  });

  it("splits into lines and remembers the gaps", () => {
    const paragraphs = paragraphsOf("\n\nOne two\r\nthree\n\n\nfour five six\n");
    expect(paragraphs).toEqual([
      { id: 0, text: "One two", words: 2, apart: false },
      { id: 1, text: "three", words: 1, apart: false },
      { id: 2, text: "four five six", words: 3, apart: true },
    ]);
    expect(totalWords(paragraphs)).toBe(6);
    expect(paragraphsOf(" \n ")).toEqual([]);
  });
});

describe("the clock", () => {
  it("counts from the moment it started, however few frames there were", () => {
    const reading = { at: 10, since: 1000 };
    expect(wordsRead(reading, 61_000, 120, 500)).toBe(130);
    expect(wordsRead(reading, 61_000, 120, 100)).toBe(100);
    expect(wordsRead({ at: 10, since: null }, 61_000, 120, 500)).toBe(10);
  });

  it("stands still while it counts down", () => {
    const reading = { at: 0, since: 4000 };
    expect(wordsRead(reading, 1000, 120, 500)).toBe(0);
    expect(waitLeft(reading, 1000)).toBe(3000);
    expect(waitLeft(reading, 9000)).toBe(0);
  });

  it("changes speed without a jump", () => {
    const before = { at: 0, since: 0 };
    const words = wordsRead(before, 60_000, 120, 500);
    const after = moveTo(before, words, 60_000, 500);
    expect(wordsRead(after, 60_000, 200, 500)).toBe(120);
    expect(wordsRead(after, 120_000, 200, 500)).toBe(320);
  });

  it("keeps the countdown when moved during it", () => {
    expect(moveTo({ at: 0, since: 5000 }, 40, 1000, 500)).toEqual({ at: 40, since: 5000 });
    expect(moveTo({ at: 0, since: null }, 900, 1000, 500)).toEqual({ at: 500, since: null });
  });

  it("says how long the words take", () => {
    expect(timeFor(130, 130)).toBe("1:00");
    expect(timeFor(1, 130)).toBe("0:01");
    expect(timeFor(9000, 120)).toBe("1:15:00");
    expect(timeFor(0, 130)).toBe("0:00");
  });
});

describe("the place on the screen", () => {
  const marks: Mark[] = [
    { words: 10, top: 0, height: 100 },
    { words: 0, top: 120, height: 50 },
    { words: 5, top: 200, height: 50 },
  ];

  it("goes through each paragraph at the pace of its own words", () => {
    expect([0, 5, 10, 12.5, 15, 99].map((words) => placeOf(words, marks))).toEqual([
      0, 50, 200, 225, 250, 250,
    ]);
    expect(placeOf(3, [])).toBe(0);
  });

  it("finds its way back", () => {
    expect([0, 50, 110, 225, 400, -5].map((place) => wordsAt(place, marks))).toEqual([
      0, 5, 10, 12.5, 15, 0,
    ]);
    for (const words of [0, 3, 9.5, 11, 14]) {
      expect(wordsAt(placeOf(words, marks), marks)).toBeCloseTo(words, 9);
    }
  });

  it("goes back and on by paragraph", () => {
    const paragraphs = paragraphsOf("a b c d e\nf g h i j\nk l");
    expect(nextStop(0, paragraphs, 1)).toBe(5);
    expect(nextStop(11, paragraphs, 1)).toBe(12);
    expect(nextStop(9, paragraphs, -1)).toBe(5);
    expect(nextStop(6, paragraphs, -1)).toBe(0);
    expect(nextStop(0, paragraphs, -1)).toBe(0);
  });
});

describe("the controls", () => {
  it("knows the keys of a keyboard and of a remote for slides", () => {
    expect(actionOf(" ")).toBe("toggle");
    expect(actionOf("PageDown")).toBe("forward");
    expect(actionOf("PageUp")).toBe("back");
    expect(actionOf("ArrowUp")).toBe("faster");
    expect(actionOf("Tab")).toBeNull();
    expect(actionOf("Escape")).toBeNull();
  });

  it("keeps the speed within its limits", () => {
    expect([changeSpeed(130, 5), changeSpeed(300, 5), changeSpeed(60, -5)]).toEqual([135, 300, 60]);
  });

  it("turns the text over for the glass", () => {
    expect(transformOf({ mirror: false, flip: false })).toBe("none");
    expect(transformOf({ mirror: true, flip: false })).toBe("scale(-1, 1)");
    expect(transformOf({ mirror: true, flip: true })).toBe("scale(-1, -1)");
  });
});

describe("what the browser keeps", () => {
  it("comes back as it was", () => {
    const work = { ...emptyWork(), script: "One\n\nदो", speed: 155, mirror: true, size: 80 };
    expect(unpacked(packed(work))).toEqual(work);
  });

  it("starts afresh when it is missing, damaged or out of range", () => {
    const damaged = packed({ ...emptyWork(), speed: 5000 });
    for (const text of [null, "", "{}", "nonsense", damaged])
      expect(unpacked(text)).toEqual(emptyWork());
  });
});

describe("a file", () => {
  it("is refused by name and size before it is read", () => {
    expect(fileProblem({ name: "talk.DOCX", size: 10 })).toBeNull();
    expect(fileProblem({ name: "talk.pdf", size: 10 })).toBe(MESSAGES.notText);
    expect(fileProblem({ name: "talk.txt", size: LIMITS.maxFileBytes + 1 })).toBe(MESSAGES.tooBig);
  });

  it("gives the lines of a Word document, tables included", () => {
    const table = `<w:tbl><w:tr><w:tc>${p("left")}</w:tc><w:tc>${p("right")}</w:tc></w:tr></w:tbl>`;
    const read = scriptOf(docx(`${p("Hello")}<w:p/>${p("world")}${table}`));
    expect(read).toEqual({ ok: true, text: "Hello\n\nworld\nleft\nright" });
  });

  it("is refused when it is not a Word document", () => {
    expect(scriptOf(() => null)).toEqual({ ok: false, message: MESSAGES.notText });
    expect(packageMessage("encrypted")).toBe(MESSAGES.protected);
    expect(packageMessage("bomb")).toBe(MESSAGES.tooBig);
  });
});
