import {
  chartColor,
  chartLook,
  drawInside,
  drawLines,
  framed,
  INK,
  LINE,
  leadingOf,
  MUTED,
  PALE,
  roundBox,
  rule,
  smallestText,
  textLines,
} from "@networksinsights/tool-sdk/chart";
import {
  type Mark,
  type PdfPage,
  type TextEnv,
  widthOf,
} from "@networksinsights/tool-sdk/pdf-marks";
import {
  dayOff,
  fromDay,
  MONTHS,
  type Plan,
  type Scale,
  type Schedule,
  showDay,
  weekday,
} from "./plan";

// The Gantt chart as marks (ADR 0096): a table of the tasks at the left, and beside it the days, with
// a bar for each task, a diamond for each milestone and an arrow from what ends to what may start.
// Pure.

/** Points for one day. */
const DAY_WIDTH = { day: 18, week: 5.2, month: 1.5 } as const;
const ROW = 22;
const BAR = 12;
const HEAD = 17;
const PAD = 5;
const LATE = "B91C1C";
const SHADE = "F1F5F9";

export interface DrawnPlan {
  page: PdfPage;
  /** The row of each task, over the whole width. */
  rows: { id: number; x: number; y: number; width: number; height: number }[];
  smallest: number | null;
}

/** The scale that keeps a plan of so many days readable. */
export function scaleFor(days: number, scale: Scale): keyof typeof DAY_WIDTH {
  if (scale !== "auto") return scale;
  return days <= 45 ? "day" : days <= 300 ? "week" : "month";
}

const parts = (day: number) => {
  const [year = 0, month = 1, date = 1] = fromDay(day).split("-").map(Number);
  return { year, month, date };
};

/** The first and last day drawn: whole weeks or months around the plan. */
function edges(first: number, last: number, scale: keyof typeof DAY_WIDTH): [number, number] {
  if (scale === "day") return [first - 1, last + 2];
  if (scale === "week") {
    // Weeks begin on Monday.
    const from = first - ((weekday(first) + 6) % 7);
    return [from, last + 7 - ((weekday(last) + 6) % 7) - 1];
  }
  const from = first - parts(first).date + 1;
  let to = last;
  while (parts(to + 1).date !== 1) to++;
  return [from, to];
}

/** Stretches of days with the same name, such as a month. */
function stretches(from: number, to: number, name: (day: number) => string) {
  const found: { name: string; from: number; to: number }[] = [];
  for (let day = from; day <= to; day++) {
    const last = found.at(-1);
    const text = name(day);
    if (last && last.name === text) last.to = day;
    else found.push({ name: text, from: day, to: day });
  }
  return found;
}

export function drawPlan(plan: Plan, made: Schedule, today: number, env: TextEnv): DrawnPlan {
  const { tasks } = plan;
  const { slots } = made;
  const scale = scaleFor(made.last - made.first + 1, plan.scale);
  const wide = DAY_WIDTH[scale];
  const [from, to] = edges(made.first, made.last, scale);
  const owners = [
    ...new Set(
      tasks.map((task) => task.owner.trim().toLowerCase()).filter((owner) => owner !== ""),
    ),
  ];
  const withOwners = plan.owners && owners.length > 0;
  const withDone = tasks.some((task) => task.done > 0);
  const columns = [
    { name: "", width: 24, align: "right" as const },
    { name: "Task", width: 176, align: "left" as const },
    ...(withOwners ? [{ name: "Owner", width: 82, align: "left" as const }] : []),
    { name: "Start", width: 62, align: "left" as const },
    { name: "End", width: 62, align: "left" as const },
    { name: "Days", width: 34, align: "right" as const },
    ...(withDone ? [{ name: "Done", width: 36, align: "right" as const }] : []),
  ];
  const left = columns.reduce((sum, column) => sum + column.width, 0) + PAD;
  const xOf = (day: number) => left + (day - from) * wide;
  const width = xOf(to + 1);

  // The rows, as high as the longest name needs.
  let y = 2 * HEAD;
  const lines = tasks.map((task) =>
    textLines(
      task.name.trim() || "No name yet",
      chartLook(9.5, INK, task.days === 0),
      176 - 2 * PAD,
      3,
      env,
    ),
  );
  const rows = tasks.map((task, index) => {
    const height = Math.max(ROW, (lines[index]?.length ?? 1) * leadingOf(9.5, lines[index]) + 7);
    const row = { id: task.id, x: 0, y, width, height };
    y += height;
    return row;
  });
  const bottom = y;
  const middle = new Map(rows.map((row) => [row.id, row.y + row.height / 2]));

  const marks: Mark[] = [];
  const isOff = dayOff(plan);
  // Days off, where a day is wide enough to see.
  if (scale !== "month")
    for (const { name, from: one, to: two } of stretches(from, to, (day) => String(isOff(day))))
      if (name === "true")
        marks.push({
          kind: "rect",
          x: xOf(one),
          y: 2 * HEAD,
          width: (two - one + 1) * wide,
          height: bottom - 2 * HEAD,
          color: SHADE,
        });
  // The two lines of names over the days.
  const over = stretches(from, to, (day) => {
    const { year, month } = parts(day);
    return scale === "month" ? String(year) : `${MONTHS[month - 1]} ${year}`;
  });
  const under =
    scale === "day"
      ? stretches(from, to, (day) => fromDay(day)).map((one) => ({
          ...one,
          name: String(parts(one.from).date),
        }))
      : scale === "week"
        ? stretches(from, to, (day) => fromDay(day - ((weekday(day) + 6) % 7))).map((one) => {
            const { month, date } = parts(one.from);
            return { ...one, name: `${date} ${MONTHS[month - 1]}` };
          })
        : stretches(from, to, (day) => fromDay(day).slice(0, 7)).map((one) => ({
            ...one,
            name: MONTHS[parts(one.from).month - 1] ?? "",
          }));
  marks.push({ kind: "rect", x: 0, y: 0, width, height: 2 * HEAD, color: PALE });
  for (const [row, names] of [over, under].entries())
    for (const one of names) {
      const x = xOf(one.from);
      const room = (one.to - one.from + 1) * wide;
      marks.push(rule(x, row * HEAD, x, row === 0 ? 2 * HEAD : bottom, "CBD5E1", 0.6));
      const look = chartLook(row === 0 ? 8.5 : 7.5, INK, row === 0);
      const text = textLines(one.name, look, 200, 1, env);
      // A month of which only a few days are drawn has no room for its name.
      if (widthOf(text[0] ?? []) <= room - 1)
        drawLines(text, { x, y: row * HEAD + 3, width: room }, "center", marks);
    }
  let x = 0;
  for (const column of columns) {
    const box = { x: x + PAD, y: HEAD, width: column.width - PAD, height: HEAD };
    if (column.name !== "")
      drawInside(column.name, chartLook(8.5, INK, true), box, column.align, env, marks);
    x += column.width;
  }
  for (const row of rows) marks.push(rule(0, row.y, width, row.y, "CBD5E1", 0.6));
  marks.push(rule(0, bottom, width, bottom, "94A3B8", 0.8));

  const critical = (id: number) => plan.critical && slots.get(id)?.slack === 0;
  // Arrows first: the bars lie over them.
  for (const task of tasks)
    for (const other of task.after) {
      const [one, two] = [slots.get(other), slots.get(task.id)];
      const [y1, y2] = [middle.get(other), middle.get(task.id)];
      if (!one || !two || typeof y1 === "undefined" || typeof y2 === "undefined") continue;
      const source = tasks.find((each) => each.id === other);
      const start = source?.days === 0 ? xOf(one.start) + wide / 2 : xOf(one.end + 1);
      const end =
        task.days === 0
          ? xOf(two.start) + wide / 2
          : xOf(two.start) + Math.min(4, ((two.end - two.start + 1) * wide) / 2);
      const color = critical(other) && critical(task.id) ? LATE : LINE;
      const down = y2 > y1;
      const tip = y2 + (down ? -1 : 1) * (task.days === 0 ? BAR / 2 + 1 : BAR / 2);
      marks.push(rule(start, y1, end, y1, color, 0.9), rule(end, y1, end, tip, color, 0.9));
      const back = down ? -4 : 4;
      marks.push({
        kind: "path",
        d: `M0 0L-2.4 ${back}L2.4 ${back}Z`,
        x: end,
        y: tip,
        scale: 1,
        fill: color,
      });
    }

  tasks.forEach((task, index) => {
    const slot = slots.get(task.id);
    const row = rows[index];
    if (!slot || !row) return;
    const owner = owners.indexOf(task.owner.trim().toLowerCase());
    const color = chartColor(withOwners && owner >= 0 ? owner : 0);
    const cells = [
      String(index + 1),
      "",
      ...(withOwners ? [task.owner] : []),
      showDay(slot.start),
      showDay(slot.end),
      task.days === 0 ? "–" : String(task.days),
      ...(withDone ? [`${task.done}%`] : []),
    ];
    let at = 0;
    for (const [n, column] of columns.entries()) {
      const box = { x: at + PAD, y: row.y, width: column.width - PAD, height: row.height };
      const text = lines[index] ?? [];
      if (column.name === "Task") {
        const high = text.length * leadingOf(9.5, text);
        drawLines(text, { ...box, y: row.y + (row.height - high) / 2 }, "left", marks);
      } else
        drawInside(
          cells[n] ?? "",
          chartLook(8.5, n === 0 ? MUTED : INK),
          box,
          column.align,
          env,
          marks,
        );
      at += column.width;
    }
    const high = row.y + row.height / 2;
    const edge = critical(task.id)
      ? { color: LATE, width: 1.8 }
      : { color: color.edge, width: 0.9 };
    if (task.days === 0) {
      const center = xOf(slot.start) + wide / 2;
      const r = BAR / 2 + 1;
      marks.push({
        kind: "path",
        d: `M0 ${-r}L${r} 0L0 ${r}L${-r} 0Z`,
        x: center,
        y: high,
        scale: 1,
        fill: task.done === 100 ? color.edge : INK,
        ...(critical(task.id) ? { stroke: { color: LATE, width: 1.8 } } : {}),
      });
    } else {
      const bar = {
        x: xOf(slot.start),
        y: high - BAR / 2,
        width: (slot.end - slot.start + 1) * wide,
        height: BAR,
      };
      marks.push(roundBox(bar, 2.5, color.fill));
      if (task.done > 0)
        marks.push(roundBox({ ...bar, width: (bar.width * task.done) / 100 }, 2.5, color.edge));
      marks.push(roundBox(bar, 2.5, null, edge));
    }
  });
  if (plan.today && today >= from && today <= to) {
    const at = xOf(today) + wide / 2;
    marks.push(rule(at, HEAD, at, bottom, "1D4ED8", 1.2, "dashed"));
  }

  const shown = [
    ...(plan.critical && tasks.some((task) => task.after.length > 0)
      ? ["Red edge: a delay here moves the end of the plan"]
      : []),
    ...(plan.today && today >= from && today <= to ? [`Dashed line: ${showDay(today)}`] : []),
  ];
  let height = bottom;
  if (shown.length > 0) {
    const legend = textLines(shown.join("   ·   "), chartLook(8.5, MUTED), width, 2, env);
    height += 6 + drawLines(legend, { x: 0, y: bottom + 6, width }, "left", marks);
  }
  const { page, dx, dy } = framed({ width, height, marks }, plan.heading, env);
  return {
    page,
    rows: rows.map((row) => ({ ...row, x: row.x + dx, y: row.y + dy })),
    smallest: smallestText(page),
  };
}
