import { packWork, unpackWork } from "@networksinsights/tool-sdk/saved-work";
import { describe, expect, it } from "vitest";
import { type Fill, photograph, random, type Shot } from "./fake-camera";
import {
  addSheet,
  CANCELLED,
  CHOICES,
  changeSheet,
  changeSpec,
  clashOf,
  DIGITS,
  decodeSpec,
  EDGE,
  emptyWork,
  encodeSpec,
  FLAT_SCALE,
  FRAME,
  flatten,
  hardest,
  keyFrom,
  keyText,
  labelOf,
  layoutOf,
  look,
  needsOf,
  newTest,
  PAPERS,
  percentOf,
  QUESTIONS,
  questionFacts,
  type Reading,
  readKey,
  readSheet,
  readWork,
  resultsCsv,
  type Sheet,
  type Spec,
  scoreOf,
  setAnswer,
  sheetFrom,
  startLive,
  studentsFrom,
  summaryOf,
  type Test,
  toGray,
  VERSION,
  verdictsOf,
  withKey,
  workbookOf,
  wrongSheet,
} from "./logic";

const SPEC: Spec = { questions: 20, choices: 4, digits: 3, sets: true };
const dark = { gray: 60, size: 0.9, dx: 0, dy: 0 };
const PHONE: Shot = { width: 720, height: 1280, seed: 1 };

/** The circles to fill for these answers ("A", "BC", ""), this roll number and this set. */
function fillsFor(spec: Spec, answers: readonly string[], roll = "", set = -1, stroke = dark) {
  const layout = layoutOf(spec);
  const spots = [
    ...answers.flatMap((letters, question) =>
      [...letters].map((letter) => layout.answers[question]?.["ABCDE".indexOf(letter)]),
    ),
    ...[...roll].map((digit, index) => layout.roll[index]?.[Number(digit)]),
    layout.sets[set],
  ];
  return spots.flatMap((spot): Fill[] => (spot ? [{ spot, stroke }] : []));
}
const letters = (reading: Reading | undefined) =>
  reading?.answers.map((bits) => [..."ABCDE"].filter((_, i) => bits & (1 << i)).join(""));

/** Random answers, one or none to each question. */
function randomAnswers(spec: Spec, seed: number) {
  const next = random(seed);
  return Array.from({ length: spec.questions }, () =>
    next() < 0.1 ? "" : ("ABCDE"[Math.floor(next() * spec.choices)] ?? ""),
  );
}

describe("the sheet", () => {
  it("says its layout in a code that no single wrong cell can turn into another", () => {
    for (const questions of QUESTIONS)
      for (const choices of CHOICES)
        for (const digits of DIGITS)
          for (const sets of [false, true]) {
            const spec = { questions, choices, digits, sets };
            const cells = encodeSpec(spec);
            expect(decodeSpec(cells)).toEqual(spec);
            for (let a = 0; a < cells.length; a += 1) {
              const wrong = cells.map((cell, index) => (index === a ? !cell : cell));
              expect(decodeSpec(wrong)).toBeNull();
            }
          }
    expect(decodeSpec(Array.from({ length: 14 }, () => false))).toBeNull();
    expect(decodeSpec(Array.from({ length: 14 }, () => true))).toBeNull();
  });

  it("keeps every circle apart from the others and inside both papers", () => {
    for (const questions of QUESTIONS)
      for (const choices of CHOICES)
        for (const digits of DIGITS) {
          const { answers, roll, sets, name } = layoutOf({
            questions,
            choices,
            digits,
            sets: true,
          });
          const all = [...answers.flat(), ...roll.flat(), ...sets];
          expect(answers).toHaveLength(questions);
          for (const [index, a] of all.entries()) {
            expect(a.x > 12 && a.x < FRAME.width - 12 && a.y > 12 && a.y < FRAME.height - 12).toBe(
              true,
            );
            for (const b of all.slice(index + 1))
              if (Math.abs(a.y - b.y) < 14)
                expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(a.radius + b.radius + 1);
          }
          expect(name.width).toBeGreaterThan(150);
        }
    for (const paper of Object.values(PAPERS)) {
      expect((paper.width - FRAME.width) / 2 - 10).toBeGreaterThan(18);
      expect((paper.height - FRAME.height) / 2 - 10).toBeGreaterThan(18);
    }
  });
});

describe("reading a sheet", () => {
  it.each<[string, Spec, Partial<Shot>]>([
    ["a phone held over 100 questions", { ...SPEC, questions: 100 }, {}],
    ["a sheet upside down", { ...SPEC, questions: 50, choices: 5 }, { turn: Math.PI }],
    [
      "a sheet on its side",
      { ...SPEC, digits: 6 },
      { turn: Math.PI / 2, width: 1280, height: 720 },
    ],
    ["a page that arches, on US Letter", { ...SPEC, questions: 100 }, { bend: 7, paper: "letter" }],
    ["a photo without a roll number", { ...SPEC, digits: 0, sets: false }, { height: 960 }],
  ])("gets every answer of %s", (_, spec, shot) => {
    const answers = randomAnswers(spec, 11);
    const roll = "204816".slice(0, spec.digits);
    const set = spec.sets ? 2 : -1;
    const gray = photograph(spec, fillsFor(spec, answers, roll, set), { ...PHONE, ...shot });
    const reading = readSheet(gray)?.reading;
    expect(reading?.spec).toEqual(spec);
    expect(letters(reading)).toEqual(answers);
    expect([reading?.roll, reading?.set, reading?.doubts]).toEqual([roll, set, []]);
  });

  it("reads the roll number that was printed for a student", () => {
    const gray = photograph(SPEC, fillsFor(SPEC, ["A"], "", 0), PHONE, {
      roll: "042",
      name: "Asha",
    });
    expect(readSheet(gray)?.reading.roll).toBe("042");
  });

  it("gives faint marks and two marks to the teacher, and never guesses", () => {
    const answers = ["A", "BC", "", "D"];
    const fills = [
      ...fillsFor(SPEC, answers, "123", 1),
      // A pencil that hardly touched the paper.
      ...fillsFor(SPEC, ["", "", "", "", "C"], "", -1, { ...dark, gray: 172 }),
      // An answer beside the remains of one that was rubbed out.
      ...fillsFor(SPEC, ["", "", "", "", "", "A"]),
      ...fillsFor(SPEC, ["", "", "", "", "", "B"], "", -1, { ...dark, gray: 190 }),
    ];
    const reading = readSheet(photograph(SPEC, fills, PHONE))?.reading;
    expect(reading?.doubts).toEqual([1, 4]);
    expect(letters(reading)?.slice(0, 6)).toEqual(["A", "BC", "", "D", "", "A"]);
  });

  it("marks an unclear roll number and set instead of choosing", () => {
    const fills = [...fillsFor(SPEC, [], "1", 0), ...fillsFor(SPEC, [], "2", 3)];
    const reading = readSheet(photograph(SPEC, fills, PHONE))?.reading;
    expect([reading?.roll, reading?.set]).toEqual(["???", -1]);
  });

  it("sees nothing where there is no whole sheet", () => {
    const empty = { width: 400, height: 600, data: new Uint8Array(240_000).fill(200) };
    expect(readSheet(empty)).toBeNull();
    const noise = random(3);
    const grain = { ...empty, data: empty.data.map(() => Math.floor(noise() * 256)) };
    expect(readSheet(grain)).toBeNull();
    const whole = photograph(SPEC, [], PHONE);
    // Without its lower quarter two corner marks are gone.
    const height = 900;
    const part = { width: 720, height, data: whole.data.slice(0, 720 * height) };
    expect(readSheet(part)).toBeNull();
  });

  it("lays the picture straight", () => {
    const gray = photograph(SPEC, fillsFor(SPEC, ["", "", "D"]), { ...PHONE, turn: Math.PI });
    const found = readSheet(gray);
    if (!found) throw new Error("not read");
    const flat = flatten(gray, found.place);
    const at = (x: number, y: number) =>
      flat.data[
        Math.round((y + EDGE) * FLAT_SCALE) * flat.width + Math.round((x + EDGE) * FLAT_SCALE)
      ] ?? 0;
    const row = layoutOf(SPEC).answers[2] ?? [];
    const [a, , , d] = row;
    expect(at(d?.x ?? 0, d?.y ?? 0)).toBeLessThan(at(a?.x ?? 0, a?.y ?? 0) * 0.6);
    expect(at(FRAME.width, FRAME.height)).toBeLessThan(80);
  });

  it("turns colours into grey", () => {
    const data = new Uint8ClampedArray([255, 255, 255, 255, 0, 0, 0, 255, 255, 0, 0, 255]);
    expect([...toGray({ width: 3, height: 1, data }).data]).toEqual([255, 0, 76]);
  });

  it.for([1, 2, 3, 4, 5, 6])(
    "makes no mistake over many sheets, pencils and lights, part %i",
    { tags: ["slow"] },
    (part) => {
      const specs: Spec[] = [
        { questions: 100, choices: 5, digits: 4, sets: true },
        { questions: 50, choices: 4, digits: 2, sets: false },
        { questions: 20, choices: 5, digits: 0, sets: false },
      ];
      let doubts = 0;
      for (const [index, spec] of specs.entries()) {
        const seed = part * 3 + index;
        const next = random(seed * 7);
        const answers = randomAnswers(spec, seed);
        const roll = "9071".slice(0, spec.digits);
        const fills = fillsFor(spec, answers, roll, spec.sets ? seed % 4 : -1).map((fill) => ({
          ...fill,
          stroke: {
            gray: 45 + next() * 90,
            size: 0.72 + next() * 0.3,
            dx: next() * 2 - 1,
            dy: next() * 2 - 1,
          },
        }));
        const shot = { width: 1080, height: 1440, seed, bend: next() * 12 - 6 };
        const reading = readSheet(photograph(spec, fills, shot))?.reading;
        const seen = letters(reading) ?? [];
        expect(seen).toHaveLength(spec.questions);
        doubts += reading?.doubts.length ?? 0;
        const wrong = seen.filter((one, i) => one !== answers[i] && !reading?.doubts.includes(i));
        expect(wrong).toEqual([]);
      }
      expect(doubts).toBeLessThanOrEqual(1);
    },
  );
});

const readingOf = (answers: string, change: Partial<Reading> = {}): Reading => ({
  spec: { ...SPEC, sets: false },
  answers: [...answers.padEnd(20, " ")].map((one) => Math.max(0, 1 << "ABCD".indexOf(one))),
  doubts: [],
  roll: "001",
  set: -1,
  corners: [],
  ...change,
});
const blank = (reading: Reading) => ({
  ...reading,
  answers: reading.answers.map((bits, i) => (i < 4 ? bits : 0)),
});

describe("the camera", () => {
  const one = blank(readingOf("ABCD"));
  const two = blank(readingOf("DDDD", { roll: "002" }));
  const feed = (readings: (Reading | null)[]) => {
    let live = startLive();
    return readings.map((reading) => {
      const next = look(live, reading);
      live = next.live;
      return next.ready?.roll ?? "";
    });
  };

  it("counts a sheet once two pictures agree, and only once", () => {
    expect(feed([one, one, one, null, one, two, two, two])).toEqual([
      ...["", "001", "", "", ""],
      ...["", "002", ""],
    ]);
    // The same sheet again after it left: what to do is for the page to ask.
    expect(feed([one, one, null, null, null, one, one])[6]).toBe("001");
  });

  it("gives an answer that wavers to the teacher in the end", () => {
    const other = { ...one, answers: one.answers.map((bits, i) => (i === 2 ? 0 : bits)) };
    let live = startLive();
    let ready: Reading | null = null;
    for (let i = 0; i < 6 && !ready; i += 1) {
      const next = look(live, i % 2 ? other : one);
      live = next.live;
      ready = next.ready;
    }
    expect(ready?.doubts).toEqual([2]);
  });
});

const test = (change: Partial<Test> = {}): Test => ({
  ...newTest(1),
  title: "Maths",
  keys: ["124-3".padEnd(20, "0")],
  ...change,
});
const sheet = (answers: string, change: Partial<Sheet> = {}): Sheet => ({
  id: 1,
  roll: "001",
  name: "",
  set: -1,
  answers: answers.padEnd(20, "0"),
  doubts: [],
  ...change,
});

describe("the answer key", () => {
  const { spec } = test();
  it("is read as letters, or with numbers", () => {
    expect(readKey("ab(ac) - d?", spec)).toEqual({ key: "125-80".padEnd(20, "0"), problem: "" });
    expect(readKey("1. A 2) C\n4-B", spec).key).toBe("1402".padEnd(20, "0"));
    const { key } = readKey("AABBC (BD)-CDA", spec);
    expect(keyText(key)).toBe("AABBC (BD)-CDA");
    expect(readKey(keyText(key), spec).key).toBe(key);
  });
  it("says what is wrong with it", () => {
    expect(readKey("ABE", spec).problem).toContain("“E” is not an answer of this test");
    expect(readKey("21. A", spec).problem).toBe("This test has no question 21.");
    expect(readKey("A".repeat(21), spec).problem).toContain("more than the 20 questions");
    expect(readKey("A*", spec).problem).toBe("“*” is not an answer.");
  });
  it("comes from a sheet the teacher filled in", () => {
    const reading = readingOf("ABCD", { answers: [1, 6, 0, 8], doubts: [1, 2] });
    const { test: made, check } = keyFrom(test(), reading, 0);
    // Two circles are two right answers; the faint third is to be looked at; the fourth stays cancelled.
    expect(made.keys[0]).toBe(`160${CANCELLED}`);
    expect(check).toEqual([3]);
    const sets = changeSpec(test(), { sets: true });
    expect(
      keyFrom(sets, { ...reading, set: 2 }, 0).test.keys.map((key) => key.slice(0, 2)),
    ).toEqual(["12", "00", "16", "00"]);
  });
  it("keeps the answers that still fit when the sheet changes", () => {
    const five = changeSpec(test(), { choices: 5, questions: 50 });
    const marked = withKey(five, 0, `g${five.keys[0]?.slice(1)}`);
    expect(changeSpec(marked, { choices: 4, questions: 20 }).keys).toEqual([
      "024-3".padEnd(20, "0"),
    ]);
  });
});

describe("scores", () => {
  it("count any one of the right answers, and neither cancelled nor missing questions", () => {
    const one = test({ right: 2, wrong: 0.5 });
    // Right, wrong, empty, cancelled, one of two right answers.
    expect(verdictsOf(one, sheet("11012")).slice(0, 6)).toEqual([
      "right",
      "wrong",
      "empty",
      "off",
      "right",
      "off",
    ]);
    const score = scoreOf(one, sheet("11012"));
    expect(score).toEqual({ right: 2, wrong: 1, empty: 1, marks: 3.5, most: 8 });
    expect(percentOf(score)).toBe(43.8);
    // Both of the two is more than was asked for.
    expect(verdictsOf(one, sheet("00003"))[4]).toBe("wrong");
  });

  it("wait for the teacher", () => {
    const one = test();
    const open = sheet("12", { doubts: [1], roll: "0?1" });
    expect(needsOf(one, open)).toEqual({ roll: true, set: false, all: 2 });
    expect(scoreOf(one, open).marks).toBeNull();
    const decided = { ...open, ...setAnswer(open, 1, 1), roll: "001" };
    expect(scoreOf(one, decided)).toMatchObject({ right: 1, wrong: 1, marks: 1 });
    const sets = changeSpec(one, { sets: true });
    expect(scoreOf(sets, sheet("12")).marks).toBeNull();
    expect(scoreOf(sets, sheet("12", { set: 0 })).marks).toBe(2);
  });

  it("make the statistics of the class", () => {
    let one = test({
      students: [
        { roll: "001", name: "Asha" },
        { roll: "003", name: "Ravi" },
      ],
    });
    one = addSheet(one, sheet("124"));
    one = addSheet(one, sheet("144", { roll: "002" }));
    one = addSheet(one, sheet("148", { roll: "004", doubts: [0] }));
    expect(one.sheets.map((each) => each.id)).toEqual([1, 2, 3]);
    expect(summaryOf(one)).toEqual({
      finished: 2,
      open: 1,
      average: 2.5,
      best: 3,
      lowest: 2,
      absent: [{ roll: "003", name: "Ravi" }],
    });
    const facts = questionFacts(one);
    expect(facts[1]).toMatchObject({ sheets: 3, right: 1, empty: 0, chosen: [0, 1, 2, 0] });
    expect(hardest(facts).map((each) => each.question + 1)).toEqual([5, 2, 3]);
    expect(labelOf(one, one.sheets[0] as Sheet)).toBe("Roll 001, Asha");
  });
});

describe("a sheet that comes twice", () => {
  const one = addSheet(test(), sheet("1248", { doubts: [3] }));
  it("is known by its number and its answers", () => {
    const again = (answers: string, roll = "001") => clashOf(one, sheet(answers, { roll }))?.kind;
    expect(again("1244")).toBe("same");
    expect(again("8848")).toBe("roll");
    expect(again("1248", "002")).toBe(void 0);
    expect(again("8848", "00?")).toBe(void 0);
  });
  it("is asked about when it has no number", () => {
    const none = { ...one, spec: { ...one.spec, digits: 0 as const } };
    expect(clashOf(none, sheet("1248", { roll: "" }))?.kind).toBe("answers");
    expect(clashOf(none, sheet("1241", { roll: "" }))).toBeNull();
  });
  it("of another layout is refused with both layouts", () => {
    expect(wrongSheet(one, one.spec)).toBe("");
    expect(wrongSheet(one, { ...one.spec, questions: 50 })).toMatch(/50 questions.*20 questions/);
  });
  it("starts from what was read", () => {
    const made = sheetFrom(one, readingOf("AB", { doubts: [7] }));
    expect(made).toMatchObject({ id: 2, roll: "001", set: -1, doubts: [7] });
    expect(changeSheet(one, 1, { roll: "009" }).sheets[0]?.roll).toBe("009");
  });
});

describe("the class list", () => {
  it("takes roll numbers with or without zeros, and names what it left out", () => {
    const rows = [
      ["Asha", "7"],
      ["Ravi", "007"],
      ["Mina", "12B"],
      ["Tom", "1234"],
      ["Zoe", ""],
      ["Lee", "010"],
    ];
    const { students, problems } = studentsFrom(rows, ["Name", "Roll No"], 3);
    expect(students).toEqual([
      { roll: "007", name: "Asha" },
      { roll: "010", name: "Lee" },
    ]);
    expect(problems.join(" ")).toMatch(/3 digits: 12B, 1234\..*once: 007\..*1 row left out/);
    expect(studentsFrom([["5", "Asha"]], ["Column A", "Column B"], 2).students).toEqual([
      { roll: "05", name: "Asha" },
    ]);
  });
});

describe("the files", () => {
  const made = addSheet(
    addSheet(
      test({ wrong: 0.25, students: [{ roll: "002", name: "=1+1" }] }),
      sheet("1214", { roll: "002" }),
    ),
    sheet("12", { doubts: [1] }),
  );
  it("hold the results, the answers and the questions", () => {
    const [results, answers, questions] = workbookOf(made);
    expect(results?.rows.map((row) => row.cells.map((cell) => cell.text))).toEqual([
      ["Roll number", "Name", "Right", "Wrong", "Empty", "Marks", "Out of", "Percent"],
      ["001", "", "1", "0", "2", "To check", "4", ""],
      ["002", "=1+1", "2", "1", "1", "1.75", "4", "43.8"],
    ]);
    expect(answers?.columns).toBe(22);
    expect(answers?.rows[1]?.cells[3]).toEqual({ text: "B?", tone: "warning" });
    expect(questions?.rows[4]?.cells[1]?.text).toBe("Cancelled");
    expect(questions?.rows).toHaveLength(21);
  });
  it("never let a name run as a formula in a CSV", () => {
    expect(resultsCsv(made)).toContain("002,'=1+1,2,1,1,1.75,4,43.8\r\n");
  });
});

describe("kept work", () => {
  const good = {
    tests: [
      addSheet(
        changeSpec(test(), { sets: true, choices: 5 }),
        sheet("v2", { set: 3, doubts: [0] }),
      ),
    ],
    open: 1,
  };
  it("comes back the same", () => {
    const text = packWork("test-paper-checker", VERSION, good);
    expect(unpackWork(text, "test-paper-checker", VERSION, readWork)).toEqual({
      ok: true,
      work: good,
    });
    expect(readWork(emptyWork())).toEqual(emptyWork());
  });
  it("is refused whole when anything in it is wrong", () => {
    const [one] = good.tests;
    const [read] = one?.sheets ?? [];
    const withSheet = (change: object) => ({ ...one, sheets: [{ ...read, ...change }] });
    const wrong: unknown[] = [
      { ...one, spec: { ...one?.spec, questions: 30 } },
      { ...one, keys: ["0"] },
      { ...one, right: 0 },
      withSheet({ answers: "w".repeat(20) }),
      withSheet({ answers: "1" }),
      withSheet({ roll: "12" }),
      withSheet({ set: 4 }),
      withSheet({ doubts: [20] }),
    ];
    for (const each of wrong) expect(() => readWork({ tests: [each], open: 1 })).toThrow();
    expect(() => readWork({ ...good, open: 2 })).toThrow();
  });
});
