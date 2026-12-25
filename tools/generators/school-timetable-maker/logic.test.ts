import type { TextEnv } from "@networksinsights/tool-sdk/pdf-marks";
import { packWork, unpackWork } from "@networksinsights/tool-sdk/saved-work";
import { describe, expect, it } from "vitest";
import {
  addClasses,
  addPeriod,
  clashes,
  clashWords,
  drawTimetable,
  editPeriod,
  emptyTimetable,
  everyDay,
  FIRST_DAY,
  LIMITS,
  lessonAt,
  lessonCount,
  lessonKinds,
  makeDay,
  movePeriod,
  namesOf,
  readTimetable,
  removeClass,
  removePeriod,
  reshape,
  schoolDays,
  setLesson,
  shownAt,
  showTimes,
  type Timetable,
  timeProblem,
  timetableSheets,
} from "./logic";

const env = (): TextEnv => ({
  measurer: {
    has: (code) => code < 0x2100,
    width: (text, _key, size) => ([...text].length * size) / 2,
  },
  tally: { missing: {} },
});

/** Classes 1 (6A), 2 (6B) and 3 (7A); a lesson is "subject|teacher|room". */
function school(
  lessons: [of: number, day: number, period: number, words: string][] = [],
): Timetable {
  return lessons.reduce((table, [of, day, period, words]) => {
    const [subject = "", teacher = "", room = ""] = words.split("|");
    return setLesson(table, { class: of, day, period }, { subject, teacher, room });
  }, addClasses(emptyTimetable(), "6A, 6B; 7A").table);
}

describe("the day", () => {
  it("is made from its first lesson, the lengths and the break", () => {
    const day = makeDay(FIRST_DAY) ?? [];
    expect(day).toHaveLength(9);
    expect(day.map((one) => `${one.name} ${one.from}-${one.to}`).slice(3, 6)).toEqual([
      "4 10:30-11:10",
      "Break 11:10-11:40",
      "5 11:40-12:20",
    ]);
    expect(timeProblem(day)).toBeNull();
    expect(makeDay({ ...FIRST_DAY, breakAfter: 0 })).toHaveLength(8);
    // A break after the last lesson is only the way home.
    expect(makeDay({ ...FIRST_DAY, breakAfter: 8 })).toHaveLength(8);
    expect(makeDay({ ...FIRST_DAY, start: "20:00" })).toBeNull();
  });

  it("shows its times on either clock, and says when they cannot be", () => {
    const period = { id: 1, name: "7", from: "13:15", to: "14:00", rest: false };
    expect(showTimes(period, false)).toBe("13:15–14:00");
    expect(showTimes(period, true)).toBe("1:15–2:00");
    expect(showTimes({ ...period, from: "00:05", to: "" }, true)).toBe("");
    expect(timeProblem([{ ...period, to: "13:15" }])).toContain("end before they begin");
    expect(timeProblem([period, { ...period, name: "8", from: "13:59", to: "15:00" }])).toContain(
      "period 8 begin before period 7 has ended",
    );
    expect(timeProblem([{ ...period, from: "" }, period])).toBeNull();
  });

  it("grows by a period of the same length, up to the limit", () => {
    const more = addPeriod(emptyTimetable(), false);
    expect(more?.periods.at(-1)).toMatchObject({ name: "9", from: "14:20", to: "15:00" });
    let table: Timetable | null = emptyTimetable();
    let count = 8;
    while (table) {
      const next: Timetable | null = addPeriod(table, false);
      if (!next) break;
      table = next;
      count++;
    }
    expect(count).toBe(LIMITS.periods);
    expect(table && addPeriod(table, true)).not.toBeNull();
  });

  it("keeps lessons in the first, second, … period when the day changes", () => {
    const table = school([
      [1, 1, 1, "Maths"],
      [1, 1, 6, "Art"],
      [1, 1, 9, "Late"],
    ]);
    // Period 6 of the list is the fifth lesson: a break is before it.
    const next = reshape(table, makeDay({ ...FIRST_DAY, lessons: 6, breakAfter: 2 }) ?? []);
    expect(
      next.lessons.map((one) => [one.subject, next.periods.find((p) => p.id === one.period)?.name]),
    ).toEqual([
      ["Maths", "1"],
      ["Art", "5"],
    ]);
  });

  it("loses the lessons of a period that goes or becomes a break", () => {
    const table = school([
      [1, 1, 1, "Maths"],
      [1, 1, 2, "Art"],
    ]);
    expect(removePeriod(table, 1).lessons.map((one) => one.subject)).toEqual(["Art"]);
    expect(editPeriod(table, 2, { rest: true }).lessons.map((one) => one.subject)).toEqual([
      "Maths",
    ]);
    expect(movePeriod(table, 1, -1)).toBeNull();
    expect(
      movePeriod(table, 1, 1)
        ?.periods.slice(0, 2)
        .map((one) => one.id),
    ).toEqual([2, 1]);
  });
});

describe("classes and lessons", () => {
  it("adds several classes, each once, up to the limit", () => {
    const { table, added } = addClasses(emptyTimetable(), " 6A,6a ,, 6  B;7A");
    expect(table.classes.map((one) => one.name)).toEqual(["6A", "6 B", "7A"]);
    expect(added).toEqual([1, 2, 3]);
    const many = Array.from({ length: 60 }, (_, i) => `C${i}`).join(",");
    expect(addClasses(emptyTimetable(), many).table.classes).toHaveLength(LIMITS.classes);
    expect(removeClass(school([[1, 1, 1, "Maths"]]), 1)).toMatchObject({ lessons: [] });
  });

  it("puts a lesson in one place, repeats it, and takes it away", () => {
    const place = { class: 1, day: 1, period: 1 };
    let table = school([[1, 3, 1, "Art"]]);
    table = everyDay(
      setLesson(table, place, { subject: "Maths", teacher: "Rao", room: "" }),
      place,
    );
    expect(schoolDays(table).map((day) => lessonAt(table, { ...place, day })?.subject)).toEqual(
      Array.from({ length: 5 }, () => "Maths"),
    );
    expect(lessonCount(table, { of: "class", id: 1 })).toBe(5);
    expect(lessonCount(table, { of: "teacher", name: "rao" })).toBe(5);
    table = setLesson(table, place, { subject: " ", teacher: "", room: "" });
    expect(lessonAt(table, place)).toBeNull();
    expect(lessonKinds(table, 1)).toEqual([
      { subject: "Maths", teacher: "Rao", room: "", count: 4 },
    ]);
  });
});

describe("clashes", () => {
  const words = (table: Timetable) => clashes(table).map((clash) => clashWords(table, clash));

  it("are a teacher or a room in two places at once", () => {
    const table = school([
      [1, 1, 1, "Maths|A. Rao|12"],
      [2, 1, 1, "Physics|a rao|14"],
      [3, 1, 1, "Art|Hill|12"],
      // Another day, another period: no clash.
      [2, 2, 1, "Physics|A. Rao|12"],
      [3, 1, 2, "Physics|A. Rao|12"],
    ]);
    expect(words(table)).toEqual([
      "Monday, period 1: Room 12 is in 6A and 7A at once.",
      "Monday, period 1: A. Rao is in 6A and 6B at once.",
    ]);
  });

  it("are not classes taught together, but only when nothing differs", () => {
    const together = school([
      [1, 1, 1, "PE|Rao / Hill|Hall"],
      [2, 1, 1, "PE|Rao / Hill|hall"],
    ]);
    expect(clashes(together)).toEqual([]);
    expect(
      clashes(
        school([
          [1, 1, 1, "PE|Rao"],
          [2, 1, 1, "PE|Rao"],
        ]),
      ),
    ).toHaveLength(1);
    expect(
      clashes(
        school([
          [1, 1, 1, "PE|Rao|Hall"],
          [2, 1, 1, "Art|Rao|Hall"],
        ]),
      ),
    ).toHaveLength(2);
    expect(clashes(school([[1, 1, 1, "PE|Rao / Rao|Hall"]]))).toEqual([]);
    // Two teachers named in one lesson, one of them somewhere else.
    expect(
      words(
        school([
          [1, 1, 1, "PE|Rao / Hill|"],
          [2, 1, 1, "Art|Hill|"],
        ]),
      ),
    ).toEqual(["Monday, period 1: Hill is in 6A and 6B at once."]);
  });

  it("do not count on days without school", () => {
    const table = school([
      [1, 6, 1, "Maths|Rao"],
      [2, 6, 1, "Art|Rao"],
    ]);
    expect(clashes(table)).toEqual([]);
    expect(clashes({ ...table, days: table.days.map(() => true) })).toHaveLength(1);
  });

  it("are exactly the ones a plain count finds, in 100 random schools", () => {
    let state = 3;
    const next = (below: number) => {
      state = (state * 1103515245 + 12345) % 2147483648;
      return Math.floor((state / 2147483648) * below);
    };
    for (let round = 0; round < 100; round++) {
      const table = school(
        Array.from({ length: 30 }, () => [
          1 + next(3),
          1 + next(5),
          1 + next(3),
          `S${next(9)}|T${next(4)}|`,
        ]),
      );
      const seen = new Map<string, number>();
      for (const one of table.lessons) {
        const key = `${one.day} ${one.period} ${one.teacher}`;
        seen.set(key, (seen.get(key) ?? 0) + 1);
      }
      expect(clashes(table)).toHaveLength([...seen.values()].filter((count) => count > 1).length);
    }
  });
});

describe("timetables of teachers and rooms", () => {
  const table = school([
    [1, 1, 1, "Maths|Rao|12"],
    [2, 1, 1, "Maths|Rao|12"],
    [3, 2, 1, "PE|rao / Hill|Lab 1/2"],
  ]);
  it("are read out of the lessons", () => {
    expect(namesOf(table, "teacher")).toEqual(["Hill", "Rao"]);
    expect(namesOf(table, "room")).toEqual(["12", "Lab 1/2"]);
    const rao = { of: "teacher", name: "RAO" } as const;
    expect(shownAt(table, rao, 1, 1)).toEqual({
      title: "6A, 6B",
      lines: ["Maths", "12"],
      subject: "Maths",
    });
    expect(shownAt(table, rao, 2, 1)).toMatchObject({ title: "7A", lines: ["PE", "Lab 1/2"] });
    expect(shownAt(table, rao, 3, 1)).toBeNull();
    expect(shownAt(table, { of: "room", name: "12" }, 1, 1)?.lines).toEqual(["Maths", "Rao"]);
  });

  it("have a sheet each in the workbook, with names Excel takes", () => {
    const sheets = timetableSheets(table);
    expect(sheets.map((sheet) => sheet.name)).toEqual([
      "6A",
      "6B",
      "7A",
      "Hill",
      "Rao",
      "12",
      "Lab 1 2",
    ]);
    expect(sheets[4]?.rows[1]?.cells.map((cell) => cell.text).slice(0, 4)).toEqual([
      "1",
      "8:30–9:10",
      "6A, 6B · Maths · 12",
      "7A · PE · Lab 1/2",
    ]);
  });
});

describe("saved timetables", () => {
  const open = (work: unknown) => unpackWork(packWork("t", 1, work), "t", 1, readTimetable);
  it("come back as they were, and are refused when they make no sense", () => {
    const table = school([[1, 1, 1, "Maths|Rao|12"]]);
    expect(open(table)).toEqual({ ok: true, work: table });
    const [lesson] = table.lessons;
    for (const wrong of [
      { ...table, lessons: [{ ...lesson, class: 9 }] },
      // The fifth row is the break.
      { ...table, lessons: [{ ...lesson, period: 5 }] },
      { ...table, lessons: [lesson, lesson] },
      { ...table, lessons: [{ ...lesson, day: 7 }] },
      { ...table, days: [true] },
      { ...table, periods: [{ ...table.periods[0], from: "25:00" }] },
    ])
      expect(open(wrong).ok).toBe(false);
  });
});

describe("the drawing", () => {
  const table = {
    ...school([
      [1, 1, 1, "Maths|Rao|12"],
      [1, 5, 9, "A subject with a very long name|A teacher with a long name|Room 12"],
    ]),
    school: "Green Valley School",
  };
  const view = { of: "class", id: 1 } as const;

  it("puts each lesson in its row and column, whichever way it is turned", () => {
    for (const daysDown of [false, true]) {
      const { marks, width, height } = drawTimetable({ ...table, daysDown }, view, env());
      const at = (text: string) => {
        const mark = marks.find((one) => one.kind === "text" && one.text === text);
        if (mark?.kind !== "text") throw new Error(text);
        return mark;
      };
      expect(at("6A").y).toBeLessThan(at("Green Valley School").y);
      const [day, period] = [at("Monday"), at("1")];
      const lesson = at("Maths");
      const [column, row] = daysDown ? [period, day] : [day, period];
      expect(Math.abs(lesson.x - column.x)).toBeLessThan(45);
      expect(Math.abs(lesson.y - row.y)).toBeLessThan(20);
      for (const mark of marks)
        if (mark.kind === "rect" || mark.kind === "text") {
          expect(mark.x).toBeGreaterThanOrEqual(0);
          expect(mark.x + (mark.kind === "rect" ? mark.width : 0)).toBeLessThanOrEqual(width);
          expect(mark.y + (mark.kind === "rect" ? mark.height : 0)).toBeLessThanOrEqual(
            height + 0.001,
          );
        }
    }
  });

  it("gives one subject one colour in every timetable, or none", () => {
    const fills = (one: Timetable) =>
      drawTimetable(one, view, env()).marks.flatMap((mark) =>
        mark.kind === "rect" ? [mark.color] : [],
      );
    expect(fills(table)).toContain("DBEAFE");
    expect(fills({ ...table, colors: false })).not.toContain("DBEAFE");
  });
});
