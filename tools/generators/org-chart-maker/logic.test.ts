import type { TextEnv } from "@networksinsights/tool-sdk/pdf-marks";
import { packWork, unpackWork } from "@networksinsights/tool-sdk/saved-work";
import { describe, expect, it } from "vitest";
import {
  addPerson,
  below,
  drawChart,
  editPerson,
  emptyChart,
  guessColumns,
  LIMITS,
  movePerson,
  nameOf,
  type OrgChart,
  type Person,
  peopleFrom,
  readChart,
  removePerson,
} from "./logic";

const env = (): TextEnv => ({
  measurer: {
    has: (code) => code < 0x2100,
    width: (text, _key, size) => ([...text].length * size) / 2,
  },
  tally: { missing: {} },
});

/** "Asha>" is at the top; "Imran>Asha" reports to Asha. */
const chartOf = (...lines: string[]): OrgChart => {
  const names = lines.map((line) => line.split(">")[0] ?? "");
  return {
    ...emptyChart(),
    people: lines.map((line, index): Person => {
      const boss = names.indexOf(line.split(">")[1] ?? "") + 1;
      return { id: index + 1, name: names[index] ?? "", title: "", group: "", boss: boss || null };
    }),
  };
};
const team = () => chartOf("Asha>", "Imran>Asha", "Mei>Asha", "Tom>Imran", "Ravi>Imran");
const order = (chart: OrgChart) => chart.people.map((person) => `${person.name}>${person.boss}`);

describe("changing the chart", () => {
  it("adds people under someone, up to the limit", () => {
    const made = addPerson(team(), 2, "Sales");
    expect(made?.id).toBe(6);
    expect(made?.chart.people.at(-1)).toMatchObject({ boss: 2, group: "Sales", name: "" });
    const full = {
      ...emptyChart(),
      people: Array.from({ length: LIMITS.people }, (_, i) => ({
        id: i + 1,
        name: "",
        title: "",
        group: "",
        boss: null,
      })),
    };
    expect(addPerson(full, null)).toBeNull();
  });

  it("finds everyone below, and never makes a circle", () => {
    expect([...below(team().people, 1)].sort()).toEqual([2, 3, 4, 5]);
    expect(editPerson(team(), 1, { boss: 4 })).toEqual(team());
    expect(editPerson(team(), 1, { boss: 1 })).toEqual(team());
    expect(order(editPerson(team(), 4, { boss: 3 }))[3]).toBe("Tom>3");
  });

  it("hands the reports of a removed person to the boss, in their place", () => {
    expect(order(removePerson(team(), 2))).toEqual(["Asha>null", "Tom>1", "Ravi>1", "Mei>1"]);
    expect(order(removePerson(team(), 1))).toEqual(["Imran>null", "Mei>null", "Tom>2", "Ravi>2"]);
  });

  it("moves people only among those with the same boss", () => {
    const moved = movePerson(team(), 3, -1);
    expect(moved && order(moved)).toEqual(["Asha>null", "Mei>1", "Imran>1", "Tom>2", "Ravi>2"]);
    expect(movePerson(team(), 1, 1)).toBeNull();
    expect(movePerson(team(), 5, 1)).toBeNull();
  });

  it("names a place nobody fills", () => {
    const [person] = team().people;
    if (!person) throw new Error();
    expect(nameOf({ ...person, name: " ", title: "Cook" })).toBe("Vacant: Cook");
  });
});

describe("a chart from a list", () => {
  const build = (names: string[], ...rows: string[][]) => peopleFrom(rows, guessColumns(names));

  it("knows the columns by their headings", () => {
    expect(
      guessColumns(["Emp ID", "First Name", "Last Name", "Designation", "Reports To", "Dept"]),
    ).toEqual({ number: 0, name: 1, last: 2, title: 3, boss: 4, group: 5 });
    expect(guessColumns(["नाम", "पद", "विभाग"])).toMatchObject({ name: 0, title: 1, group: 2 });
    expect(guessColumns(["Column A", "Column B"])).toMatchObject({ name: 0, title: 1, boss: -1 });
  });

  it("finds managers by name whatever the case, or by number", () => {
    const byName = build(["Name", "Manager"], ["Asha Rao", ""], ["Imran", "asha  RAO"]);
    expect(byName).toMatchObject({ people: [{ boss: null }, { boss: 1 }], notes: [] });
    const byNumber = build(["ID", "Name", "Manager ID"], ["7", "Asha", ""], ["9", "Asha", "7"]);
    expect(byNumber).toMatchObject({ people: [{ boss: null }, { boss: 1 }], notes: [] });
  });

  it("takes someone who is their own manager as the top", () => {
    expect(build(["Name", "Manager"], ["Asha", "Asha"], ["Tom", "Asha"])).toMatchObject({
      people: [{ boss: null }, { boss: 1 }],
      notes: [],
    });
  });

  it("names managers that are missing or that two people could be", () => {
    const { people, notes } = build(
      ["Name", "Manager"],
      ["Asha", "Zoe"],
      ["Tom", ""],
      ["Tom", ""],
      ["Mei", "Tom"],
    );
    expect(people.map((person) => person.boss)).toEqual([null, null, null, 2]);
    expect(notes).toEqual([
      expect.stringContaining("stand at the top: Zoe."),
      expect.stringContaining("taken as the manager: Tom."),
    ]);
  });

  it("opens circles, and says where", () => {
    const { people, notes } = build(
      ["Name", "Manager"],
      ["A", "C"],
      ["B", "A"],
      ["C", "B"],
      ["D", "C"],
    );
    expect(people.map((person) => person.boss)).toEqual([null, 1, 2, 3]);
    expect(notes).toEqual([
      expect.stringContaining("in a circle, so they were put at the top: A."),
    ]);
  });

  it("cuts a list that is too long, and says so", () => {
    const rows = Array.from({ length: LIMITS.people + 5 }, (_, index) => [`P${index}`]);
    const { people, notes } = build(["Name"], ...rows);
    expect(people).toHaveLength(LIMITS.people);
    expect(notes[0]).toContain("505 people");
  });
});

describe("saved charts", () => {
  const open = (chart: unknown) => unpackWork(packWork("t", 1, chart), "t", 1, readChart);

  it("come back as they were", () => {
    expect(open(team())).toEqual({ ok: true, work: team() });
    expect(open(emptyChart())).toEqual({ ok: true, work: emptyChart() });
  });

  it("are refused with a circle, an unknown boss, or a wrong field", () => {
    const [first, second] = team().people;
    for (const wrong of [
      { ...team(), people: [{ ...first, boss: 2 }, second] },
      { ...team(), people: [{ ...first, boss: 9 }] },
      { ...team(), people: [first, first] },
      { ...team(), paper: "a9" },
      { ...team(), people: [{ ...first, name: "x".repeat(81) }] },
      { ...team(), compact: "yes" },
    ])
      expect(open(wrong).ok).toBe(false);
  });
});

describe("the drawing", () => {
  it("puts everyone on the page once, reports under their boss, and says how small letters are", () => {
    const { page, boxes, smallest } = drawChart({ ...team(), heading: "Our team" }, env());
    expect(boxes.map((box) => box.id).sort()).toEqual([1, 2, 3, 4, 5]);
    const at = new Map(boxes.map((box) => [box.id, box]));
    for (const { id, boss } of team().people)
      if (boss) expect(at.get(id)?.y).toBeGreaterThan((at.get(boss)?.y ?? 0) + 30);
    for (const box of boxes) {
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(page.width);
      expect(box.y + box.height).toBeLessThanOrEqual(page.height);
    }
    expect(smallest).toBe(11);
  });

  it("stands several tops beside each other without a line between them", () => {
    const { page, boxes } = drawChart(chartOf("A>", "B>"), env());
    expect(boxes.map((box) => box.y)).toEqual([16, 16]);
    expect(page.marks.filter((mark) => mark.kind === "line")).toEqual([]);
  });

  it("gives each department one colour, whatever the case", () => {
    const chart = team();
    const groups = ["Sales", "sales ", "IT", "", "IT"];
    const people = chart.people.map((person, index) => ({ ...person, group: groups[index] ?? "" }));
    const fills = (colors: boolean) =>
      drawChart({ ...chart, people, colors }, env()).page.marks.flatMap((mark) =>
        mark.kind === "path" ? [mark.fill] : [],
      );
    expect(new Set(fills(true)).size).toBe(3);
    expect(new Set(fills(false)).size).toBe(1);
  });

  it("draws the largest chart in either shape without boxes that touch", () => {
    const people = Array.from(
      { length: LIMITS.people },
      (_, index): Person => ({
        id: index + 1,
        name: `Person ${index + 1}`,
        title: index % 3 ? "Engineer" : "",
        group: `Team ${index % 12}`,
        boss: index === 0 ? null : Math.floor((index - 1) / 5) + 1,
      }),
    );
    for (const layout of ["down", "right"] as const) {
      const { boxes } = drawChart({ ...emptyChart(), people, layout }, env());
      expect(boxes).toHaveLength(LIMITS.people);
      const touching = boxes.filter((a, i) =>
        boxes
          .slice(i + 1)
          .some(
            (b) =>
              a.x < b.x + b.width &&
              b.x < a.x + a.width &&
              a.y < b.y + b.height &&
              b.y < a.y + a.height,
          ),
      );
      expect(touching).toEqual([]);
    }
  });
});
