import type { TextEnv } from "@networksinsights/tool-sdk/pdf-marks";
import { packWork, unpackWork } from "@networksinsights/tool-sdk/saved-work";
import { describe, expect, it } from "vitest";
import {
  addTask,
  dateOrder,
  dayOff,
  drawPlan,
  editTask,
  emptyPlan,
  fromDay,
  guessColumns,
  inOrder,
  LIMITS,
  link,
  moveTask,
  NEVER,
  type Plan,
  planSheets,
  readDate,
  readPlan,
  removeTask,
  scaleFor,
  schedule,
  showDay,
  type Task,
  TOO_LONG,
  tasksFrom,
  toDay,
  unclearDate,
  unlink,
  waitingFor,
  weekday,
} from "./logic";

const env = (): TextEnv => ({
  measurer: {
    has: (code) => code < 0x2100,
    width: (text, _key, size) => ([...text].length * size) / 2,
  },
  tally: { missing: {} },
});
const TODAY = "2026-01-05";

const task = (id: number, start: string, days: number, after: number[] = []): Task => ({
  id,
  name: `Task ${id}`,
  owner: "",
  start,
  days,
  done: 0,
  after,
});
const plan = (tasks: Task[], change: Partial<Plan> = {}): Plan => ({
  ...emptyPlan(),
  tasks,
  ...change,
});
const made = (one: Plan) => {
  const result = schedule(one);
  if ("error" in result) throw new Error(result.error);
  return result;
};
const dates = (one: Plan) =>
  [...made(one).slots]
    .sort(([a], [b]) => a - b)
    .map(([, slot]) => `${fromDay(slot.start)} ${fromDay(slot.end)} ${slot.slack}`);

describe("days", () => {
  it("are whole numbers with the right weekday, in leap years too", () => {
    expect(toDay("1970-01-01")).toBe(0);
    expect(weekday(0)).toBe(4);
    for (const date of ["2024-02-29", "2026-01-05", "2099-12-31", "1969-12-31"]) {
      const day = toDay(date);
      expect(day === null ? null : fromDay(day)).toBe(date);
      expect(weekday(day ?? 0)).toBe(new Date(`${date}T00:00:00Z`).getUTCDay());
    }
    for (const wrong of ["2026-02-30", "2026-13-01", "2026-1-5", "", "tomorrow"])
      expect(toDay(wrong)).toBeNull();
    expect(showDay(toDay("2026-01-05") ?? 0)).toBe("5 Jan 2026");
  });
});

describe("the schedule", () => {
  it("counts working days over weekends and holidays", () => {
    // Monday 5 January 2026.
    expect(dates(plan([task(1, "2026-01-05", 5)]))).toEqual(["2026-01-05 2026-01-09 0"]);
    expect(dates(plan([task(1, "2026-01-05", 6)]))).toEqual(["2026-01-05 2026-01-12 0"]);
    // The example of the page: Friday 6 November with two holidays.
    const holidays = [
      { date: "2026-11-09", name: "Diwali" },
      { date: "2026-11-10", name: "" },
    ];
    expect(dates(plan([task(1, "2026-11-06", 5)], { holidays }))).toEqual([
      "2026-11-06 2026-11-16 0",
    ]);
    // A leap day is a day.
    expect(dates(plan([task(1, "2028-02-28", 3)]))).toEqual(["2028-02-28 2028-03-01 0"]);
    // Nobody rests.
    const daysOff = Array.from({ length: 7 }, () => false);
    expect(dates(plan([task(1, "2026-01-09", 3)], { daysOff }))).toEqual([
      "2026-01-09 2026-01-11 0",
    ]);
  });

  it("begins work on the next working day, and leaves a milestone where it is", () => {
    expect(dates(plan([task(1, "2026-01-10", 2), task(2, "2026-01-10", 0)]))).toEqual([
      "2026-01-12 2026-01-13 0",
      "2026-01-10 2026-01-10 2",
    ]);
  });

  it("lets tasks wait for each other, and finds what can slip", () => {
    const one = plan([
      task(1, "2026-01-05", 5),
      task(2, "", 3, [1]),
      task(3, "", 1, [1]),
      task(4, "", 0, [2, 3]),
      task(5, "", 2, [4]),
    ]);
    expect(dates(one)).toEqual([
      "2026-01-05 2026-01-09 0",
      "2026-01-12 2026-01-14 0",
      "2026-01-12 2026-01-12 2",
      // The milestone is on the day the last of them ends, and work goes on the day after.
      "2026-01-14 2026-01-14 0",
      "2026-01-15 2026-01-16 0",
    ]);
    // An earlier date changes nothing, a later one holds the task back.
    expect(dates(editTask(one, 3, { start: "2026-01-06" }))[2]).toBe("2026-01-12 2026-01-12 2");
    expect(dates(editTask(one, 3, { start: "2026-01-14" }))[2]).toBe("2026-01-14 2026-01-14 0");
  });

  it("keeps every tie and the slack honest, in 200 random plans", () => {
    let state = 11;
    const next = (below: number) => {
      state = (state * 1103515245 + 12345) % 2147483648;
      return Math.floor((state / 2147483648) * below);
    };
    for (let round = 0; round < 200; round++) {
      const tasks = Array.from({ length: 2 + next(12) }, (_, index) => {
        const after = Array.from({ length: next(3) }, () => 1 + next(index || 1)).filter(
          (id) => id <= index,
        );
        return task(index + 1, after.length > 0 ? "" : fromDay(20_000 + next(30)), next(8), [
          ...new Set(after),
        ]);
      });
      const one = plan(tasks, { holidays: [{ date: fromDay(20_010 + next(10)), name: "" }] });
      const { slots, last } = made(one);
      const off = dayOff(one);
      for (const each of tasks) {
        const slot = slots.get(each.id);
        if (!slot) throw new Error();
        let worked = 0;
        for (let day = slot.start; day <= slot.end; day++) if (!off(day)) worked++;
        if (each.days > 0) {
          expect(worked).toBe(each.days);
          expect(off(slot.start) || off(slot.end)).toBe(false);
          // Work starts the day after another task ends, or on the very day of a dated milestone.
          for (const other of each.after) {
            const end = slots.get(other)?.end ?? 0;
            const dated = tasks[other - 1]?.days === 0;
            expect(slot.start).toBeGreaterThanOrEqual(dated ? end : end + 1);
          }
        }
        expect(slot.slack).toBeGreaterThanOrEqual(0);
        // A task that takes its slack longer does not move the end; one day more does.
        if (each.days > 0) {
          const withTasks = (more: number) => {
            const changed = {
              ...one,
              tasks: tasks.map((t) => (t.id === each.id ? { ...t, days: t.days + more } : t)),
            };
            return made(changed).last;
          };
          // (The plan may end in a milestone with a date of its own, on a day off.)
          expect(withTasks(slot.slack)).toBe(last);
          expect(withTasks(slot.slack + 1)).toBeGreaterThanOrEqual(last);
        }
      }
    }
  });

  it("says what is wrong instead of guessing", () => {
    expect(schedule(plan([task(1, "2026-01-05", 1), task(2, "2032-01-05", 1)]))).toEqual({
      error: TOO_LONG,
    });
    expect(schedule(plan([task(1, "0002-01-05", 1), task(2, "2026-01-05", 1)]))).toEqual({
      error: TOO_LONG,
    });
    const long = Array.from({ length: 3 }, (_, i) =>
      task(i + 1, i ? "" : TODAY, 900, i ? [i] : []),
    );
    expect(schedule(plan(long))).toEqual({ error: TOO_LONG });
    const daysOff = Array.from({ length: 7 }, () => true);
    expect(schedule(plan([task(1, TODAY, 1)], { daysOff }))).toEqual({ error: NEVER });
    expect(inOrder([task(1, "", 1, [2]), task(2, "", 1, [1])])).toBeNull();
  });
});

describe("changing a plan", () => {
  const chain = () => plan([task(1, TODAY, 5), task(2, "", 3, [1]), task(3, "", 2, [2])]);

  it("adds a task under another one, on the day that one begins", () => {
    const added = addTask(chain(), 2, "2030-01-01");
    expect(added?.plan.tasks.map((one) => one.id)).toEqual([1, 2, 4, 3]);
    expect(added?.plan.tasks[2]).toMatchObject({ start: "2026-01-12", days: 5, after: [] });
    expect(addTask(emptyPlan(), null, TODAY)?.plan.tasks[0]?.start).toBe(TODAY);
    const full = plan(Array.from({ length: LIMITS.tasks }, (_, i) => task(i + 1, TODAY, 1)));
    expect(addTask(full, null, TODAY)).toBeNull();
  });

  it("never lets tasks wait in a circle", () => {
    expect([...waitingFor(chain().tasks, 1)].sort()).toEqual([2, 3]);
    expect(link(chain(), 1, 3)).toBeNull();
    expect(link(chain(), 1, 1)).toBeNull();
    expect(link(chain(), 3, 2)).toBeNull();
    expect(link(chain(), 3, 1)?.tasks[2]).toMatchObject({ after: [2, 1], start: "" });
  });

  it("leaves tasks where they are when a tie or a task goes", () => {
    expect(unlink(chain(), 2, 1, TODAY).tasks[1]).toMatchObject({ after: [], start: "2026-01-12" });
    const without = removeTask(chain(), 2, TODAY);
    expect(without.tasks[1]).toMatchObject({ id: 3, after: [1] });
    expect(removeTask(chain(), 1, TODAY).tasks[0]).toMatchObject({
      after: [],
      start: "2026-01-12",
    });
  });

  it("keeps a date for a task that waits for nothing, and moves rows", () => {
    expect(editTask(chain(), 1, { start: "" }).tasks[0]?.start).toBe(TODAY);
    expect(moveTask(chain(), 1, 1)?.tasks.map((one) => one.id)).toEqual([2, 1, 3]);
    expect(moveTask(chain(), 1, -1)).toBeNull();
  });
});

describe("dates in a list", () => {
  it.each([
    ["2026-01-05", "2026-01-05"],
    ["5 Jan 2026", "2026-01-05"],
    ["5-Jan-26", "2026-01-05"],
    ["January 5, 2026", "2026-01-05"],
    ["5/1/2026", "2026-01-05"],
    ["05.01.2026 08:00", "2026-01-05"],
    ["Mon 05/01/26", "2026-01-05"],
    ["31/02/2026", null],
    ["soon", null],
    ["5 Foo 2026", null],
  ])("%s is %s with the day first", (text, date) => {
    expect(readDate(text, "dmy")).toBe(date);
  });

  it("tell their order when one of them can", () => {
    expect(readDate("5/1/2026", "mdy")).toBe("2026-05-01");
    expect(dateOrder(["5/1/2026", "13/1/2026"])).toBe("dmy");
    expect(dateOrder(["5/1/2026", "1/13/2026"])).toBe("mdy");
    expect(dateOrder(["5/1/2026"])).toBeNull();
    expect(unclearDate(["5/1/2026", "6/1/2026"])).toBe("5/1/2026");
    expect(unclearDate(["5/5/2026", "2026-01-05", ""])).toBeNull();
    expect(unclearDate(["5/1/2026", "13/1/2026"])).toBeNull();
  });
});

describe("a plan from a list", () => {
  const read = (names: string[], rows: string[][]) =>
    tasksFrom(rows, guessColumns(names), "dmy", emptyPlan(), TODAY);

  it("reads what a project program exports", () => {
    const { tasks, notes } = read(
      [
        "ID",
        "Task Name",
        "Duration",
        "Start",
        "Finish",
        "Predecessors",
        "Resource Names",
        "% Complete",
      ],
      [
        ["1", "Design", "10 days", "Mon 05/01/26", "Fri 16/01/26", "", "Asha", "100%"],
        ["2", "Build", "3 wks", "Mon 19/01/26", "Fri 06/02/26", "1", "Tom", "0.45"],
        ["3", "Launch", "0 days", "Fri 06/02/26", "Fri 06/02/26", "2FS+2 days;1SS", "", "0"],
      ],
    );
    expect(tasks).toMatchObject([
      { name: "Design", days: 10, start: "2026-01-05", done: 100, owner: "Asha", after: [] },
      { name: "Build", days: 15, start: "2026-01-19", done: 45, after: [1] },
      { name: "Launch", days: 0, start: "2026-02-06", after: [2, 1] },
    ]);
    expect(notes).toEqual([expect.stringContaining("2 ties have a delay")]);
  });

  it("works out the days from two dates, and follows tasks by name", () => {
    const { tasks, notes } = read(
      ["Task", "Start date", "End date", "Depends on"],
      [
        ["Paint, first coat", "5 Jan 2026", "12 Jan 2026", ""],
        ["Dry", "", "", "Paint, first coat"],
        ["Move in", "", "", "Dry; Sell the old house"],
        ["Party", "bad date", "", ""],
        ["", "5 Jan 2026", "", ""],
        ["Loop", "5 Jan 2026", "", "Loop"],
      ],
    );
    expect(tasks.map(({ days, after, start }) => ({ days, after, start }))).toEqual([
      { days: 6, after: [], start: "2026-01-05" },
      { days: 1, after: [1], start: "" },
      { days: 1, after: [2], start: "" },
      { days: 1, after: [], start: "2026-01-05" },
      { days: 1, after: [], start: "2026-01-05" },
    ]);
    expect(notes).toEqual([
      expect.stringContaining("could not be read: Party"),
      expect.stringContaining("Sell the old house"),
      expect.stringContaining("Loop"),
    ]);
  });

  it("comes back the same from the workbook it writes", () => {
    const one = plan(
      [
        { ...task(4, TODAY, 5), name: "Design", owner: "Asha", done: 40 },
        { ...task(7, "", 0, [4]), name: "Signed" },
        { ...task(2, "", 8, [4, 7]), name: "Build" },
      ],
      { holidays: [{ date: "2026-01-14", name: "Pongal" }] },
    );
    const [sheet, holidays] = planSheets(one, made(one));
    const rows = sheet?.rows.map((row) => row.cells.map((cell) => cell.text)) ?? [];
    const back = tasksFrom(rows.slice(1), guessColumns(rows[0] ?? []), "dmy", one, TODAY);
    expect(back.notes).toEqual([]);
    expect(dates({ ...one, tasks: back.tasks })).toEqual(
      // Numbers of the rows take the place of the ids.
      [4, 7, 2].map((id) => {
        const slot = made(one).slots.get(id);
        return slot ? `${fromDay(slot.start)} ${fromDay(slot.end)} ${slot.slack}` : "";
      }),
    );
    expect(back.tasks[2]).toMatchObject({ days: 8, after: [1, 2] });
    // Excel's own number for 5 January 2026.
    expect(sheet?.rows[1]?.cells[3]?.date).toBe(46_027);
    expect(holidays?.rows[1]?.cells.map((cell) => cell.text)).toEqual(["2026-01-14", "Pongal"]);
  });
});

describe("saved plans", () => {
  const open = (work: unknown) => unpackWork(packWork("t", 1, work), "t", 1, readPlan);
  it("come back as they were, and are refused when they make no sense", () => {
    const one = plan([task(1, TODAY, 5), task(2, "", 0, [1])], {
      holidays: [{ date: TODAY, name: "x" }],
    });
    expect(open(one)).toEqual({ ok: true, work: one });
    for (const wrong of [
      { ...one, tasks: [task(1, "", 5)] },
      { ...one, tasks: [task(1, "2026-02-30", 5)] },
      { ...one, tasks: [task(1, TODAY, 5, [9])] },
      { ...one, tasks: [task(1, "", 5, [2]), task(2, "", 5, [1])] },
      { ...one, tasks: [task(1, TODAY, -1)] },
      { ...one, daysOff: [true] },
      { ...one, holidays: [{ date: "", name: "" }] },
      { ...one, scale: "hour" },
    ])
      expect(open(wrong).ok).toBe(false);
  });
});

describe("the drawing", () => {
  const drawn = (one: Plan, today = TODAY) => drawPlan(one, made(one), toDay(today) ?? 0, env());

  it("chooses days, weeks or months by the length of the plan", () => {
    expect([scaleFor(45, "auto"), scaleFor(46, "auto"), scaleFor(301, "auto")]).toEqual([
      "day",
      "week",
      "month",
    ]);
    expect(scaleFor(1000, "day")).toBe("day");
  });

  it("gives each task a row, and each bar the width of its days", () => {
    const one = plan([task(1, TODAY, 6), task(2, "", 2, [1])], { scale: "day", critical: false });
    const { page, rows } = drawn(one);
    expect(rows.map((row) => row.id)).toEqual([1, 2]);
    expect(rows[1]?.y).toBeCloseTo((rows[0]?.y ?? 0) + (rows[0]?.height ?? 0), 5);
    const bars = page.marks.flatMap((mark) =>
      mark.kind === "path" && mark.fill === "DBEAFE"
        ? [{ x: mark.x, right: Number(/L([\d.]+) 0C/.exec(mark.d)?.[1]) + 2.5 }]
        : [],
    );
    // Six working days from a Monday are eight days on the calendar.
    expect(bars.map((bar) => bar.right)).toEqual([8 * 18, 2 * 18]);
    expect((bars[1]?.x ?? 0) - (bars[0]?.x ?? 0)).toBeCloseTo(8 * 18, 5);
  });

  it("keeps everything on the page, on every scale and for the longest plan", () => {
    const long = plan(
      Array.from({ length: LIMITS.tasks }, (_, i) => ({
        ...task(i + 1, i % 9 ? "" : fromDay(20_000 + i * 8), i % 7, i % 9 ? [i] : []),
        name: "A name that needs more than one line to be read in full "
          .repeat((i % 3) + 1)
          .slice(0, LIMITS.name),
        owner: `Owner ${i % 12}`,
        done: (i * 7) % 101,
      })),
    );
    for (const scale of ["day", "week", "month"] as const) {
      const { page, rows } = drawn({ ...long, scale, today: true }, "2026-01-05");
      expect(rows).toHaveLength(LIMITS.tasks);
      for (const mark of page.marks) {
        const xs = mark.kind === "line" ? [mark.x1, mark.x2] : "x" in mark ? [mark.x] : [];
        for (const x of xs) {
          expect(x).toBeGreaterThanOrEqual(0);
          expect(x).toBeLessThanOrEqual(page.width);
        }
      }
    }
  });

  it("draws the line of today only when it is in view, and says what it is", () => {
    const words = (today: string) =>
      drawn(plan([task(1, TODAY, 5)], { today: true }), today)
        .page.marks.flatMap((mark) => (mark.kind === "text" ? [mark.text] : []))
        .join(" ");
    expect(words("2026-01-07")).toContain("7 Jan 2026");
    expect(words("2027-01-07")).not.toContain("Dashed");
  });
});
