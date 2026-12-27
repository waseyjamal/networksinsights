import {
  chartColor,
  chartLook,
  drawLines,
  framed,
  INK,
  leadingOf,
  MUTED,
  PALE,
  rule,
  textLines,
} from "@networksinsights/tool-sdk/chart";
import {
  drawPieces,
  type Mark,
  type PdfPage,
  type Piece,
  type TextEnv,
  widthOf,
} from "@networksinsights/tool-sdk/pdf-marks";
import { sheetName, type WriteCell, type WriteSheet } from "@networksinsights/tool-sdk/xlsx-write";
import {
  DAYS,
  keyOf,
  type Period,
  type Shown,
  schoolDays,
  shownAt,
  showTimes,
  type Timetable,
  type View,
  viewsOf,
  viewTitle,
} from "./timetable";

// One timetable as marks, and all of them as the sheets of a workbook (ADR 0096). A break is one band
// across the week, with its name in it. Pure.

const NAME = 74;
const COLUMN = 100;
const BAND = 24;
const PAD = 5;
const GRID = "94A3B8";

/** One row or one column: a day or a period. */
interface Axis {
  day?: number;
  period?: Period;
}

/** A colour for each subject of the school, the same in every timetable. */
export function subjectColors(table: Timetable): Map<string, string> {
  const colors = new Map<string, string>();
  for (const { subject } of table.lessons) {
    const key = keyOf(subject);
    if (key !== "" && !colors.has(key)) colors.set(key, chartColor(colors.size).fill);
  }
  return colors;
}

const heightOf = (parts: readonly (readonly Piece[][])[]) =>
  parts.reduce((sum, lines) => sum + lines.length * leadingOf(lines[0]?.[0]?.size ?? 0, lines), 0);

export const NOTHING = "Tick at least one school day and keep at least one period.";

export function drawTimetable(table: Timetable, view: View, env: TextEnv): PdfPage {
  const days = schoolDays(table);
  const { periods, daysDown } = table;
  const colors = subjectColors(table);
  const partsOf = (shown: Shown | null) =>
    shown === null
      ? []
      : [
          textLines(shown.title, chartLook(10.5, INK, true), COLUMN - 2 * PAD, 2, env),
          ...shown.lines.map((line) =>
            textLines(line, chartLook(8.5, INK), COLUMN - 2 * PAD, 2, env),
          ),
        ].filter((lines) => lines.length > 0);
  const dayName = (day: number) => [
    textLines(
      DAYS[day] ?? "",
      chartLook(10, INK, true),
      (daysDown ? NAME : COLUMN) - 2 * PAD,
      1,
      env,
    ),
  ];
  const periodName = (period: Period) =>
    [
      textLines(period.name, chartLook(10, INK, true), NAME - 2 * PAD, 2, env),
      textLines(showTimes(period, table.twelve), chartLook(8, MUTED), NAME - 2 * PAD, 1, env),
    ].filter((lines) => lines.length > 0);

  // Down the side and across, whichever way it is turned; null is a break.
  const side: Axis[] = daysDown
    ? days.map((day) => ({ day }))
    : periods.map((period) => ({ period }));
  const across: Axis[] = daysDown
    ? periods.map((period) => ({ period }))
    : days.map((day) => ({ day }));
  const isRest = (one: Axis) => one.period?.rest === true;
  const cells = side.map((row) =>
    across.map((column) => {
      const { day = 0, period } = { ...row, ...column };
      const shown = !period || period.rest ? null : shownAt(table, view, day, period.id);
      return { shown, parts: partsOf(shown) };
    }),
  );
  const names = (one: Axis) => (one.period ? periodName(one.period) : dayName(one.day ?? 0));
  const widths = across.map((one) => (isRest(one) ? BAND : COLUMN));
  const heads = across.map((one) => (isRest(one) ? [] : names(one)));
  const top = Math.max(BAND, ...heads.map((parts) => heightOf(parts) + 2 * PAD));
  const heights = side.map((one, r) =>
    isRest(one)
      ? Math.max(18, heightOf(names(one)) + 4)
      : Math.max(
          38,
          heightOf(names(one)) + 2 * PAD,
          ...(cells[r] ?? []).map((cell) => heightOf(cell.parts) + 2 * PAD),
        ),
  );
  const width = NAME + widths.reduce((sum, one) => sum + one, 0);
  const height = top + heights.reduce((sum, one) => sum + one, 0);
  const marks: Mark[] = [];
  const write = (
    parts: readonly (readonly Piece[][])[],
    box: { x: number; y: number; width: number; height: number },
  ) => {
    let y = box.y + (box.height - heightOf(parts)) / 2;
    for (const lines of parts)
      y += drawLines(lines, { x: box.x + PAD, y, width: box.width - 2 * PAD }, "center", marks);
  };
  marks.push({ kind: "rect", x: 0, y: 0, width, height: top, color: PALE });
  marks.push({ kind: "rect", x: 0, y: top, width: NAME, height: height - top, color: "F1F5F9" });

  let y = top;
  side.forEach((one, r) => {
    const high = heights[r] ?? 0;
    if (isRest(one)) {
      // The name of a break stands in the middle of the week, with its times at the side.
      marks.push({ kind: "rect", x: 0, y, width, height: high, color: "F1F5F9" });
      const [name = [], times = []] = names(one);
      write([name], { x: NAME, y, width: width - NAME, height: high });
      write([times], { x: 0, y, width: NAME, height: high });
    } else {
      write(names(one), { x: 0, y, width: NAME, height: high });
      let x = NAME;
      across.forEach((column, c) => {
        const wide = widths[c] ?? 0;
        const cell = cells[r]?.[c];
        if (cell?.shown && !isRest(column)) {
          const color = table.colors ? colors.get(keyOf(cell.shown.subject)) : null;
          if (color) marks.push({ kind: "rect", x, y, width: wide, height: high, color });
          write(cell.parts, { x, y, width: wide, height: high });
        }
        x += wide;
      });
    }
    y += high;
  });
  let x = NAME;
  across.forEach((one, c) => {
    const wide = widths[c] ?? 0;
    if (one && isRest(one)) {
      // A break between two columns is a narrow band, its name written upwards.
      marks.push({ kind: "rect", x, y: 0, width: wide, height, color: "F1F5F9" });
      const { period } = one;
      const words = (period ? [period.name, showTimes(period, table.twelve)] : [])
        .filter((part) => part !== "")
        .join("  ");
      const [line = []] = textLines(words, chartLook(9, INK, true), height - 2 * PAD, 1, env);
      drawPieces(line, x + wide / 2 + 3, (height + widthOf(line)) / 2, 1, 90, marks);
    } else write(heads[c] ?? [], { x, y: 0, width: wide, height: top });
    x += wide;
  });

  // The lines: none runs through a break.
  /** The stretches across that no break between two columns cuts. */
  const open: [number, number][] = [[0, NAME]];
  x = NAME;
  across.forEach((one, c) => {
    const wide = widths[c] ?? 0;
    const last = open.at(-1);
    if (!isRest(one)) {
      if (last && last[1] === x) last[1] = x + wide;
      else open.push([x, x + wide]);
    }
    x += wide;
  });
  const level = (at: number, whole: boolean) => {
    for (const [from, to] of whole ? [[0, width] as const] : open)
      marks.push(rule(from, at, to, at, GRID, 0.7));
  };
  level(0, true);
  y = top;
  for (const high of heights) {
    level(y, false);
    y += high;
  }
  level(y, true);
  const upright = [
    0,
    NAME,
    ...widths.map((_, c) => NAME + widths.slice(0, c + 1).reduce((a, b) => a + b, 0)),
  ];
  for (const [index, at] of upright.entries()) {
    let from = 0;
    let to = top;
    const outer = index === 0 || index === upright.length - 1;
    side.forEach((one, r) => {
      const high = heights[r] ?? 0;
      if (isRest(one) && !outer) {
        if (to > from) marks.push(rule(at, from, at, to, GRID, 0.7));
        from = to + high;
      }
      to += high;
    });
    if (to > from) marks.push(rule(at, from, at, to, GRID, 0.7));
  }
  const note = [table.school.trim(), table.term.trim()].filter((part) => part !== "").join("  ·  ");
  return framed({ width, height, marks }, viewTitle(table, view), env, note).page;
}

/** A sheet for every class, then for every teacher and room. */
export function timetableSheets(table: Timetable): WriteSheet[] {
  const days = schoolDays(table);
  const taken = new Set<string>();
  const head = (text: string): WriteCell => ({ text, tone: "header" });
  return (["class", "teacher", "room"] as const).flatMap((of) =>
    viewsOf(table, of).map((view): WriteSheet => {
      const name = sheetName(viewTitle(table, view), taken);
      taken.add(name.toLowerCase());
      return {
        name,
        columns: days.length + 2,
        frozenRows: 1,
        rows: [
          { cells: [head("Period"), head("Time"), ...days.map((day) => head(DAYS[day] ?? ""))] },
          ...table.periods.map((period) => ({
            cells: [
              { text: period.name },
              { text: showTimes(period, table.twelve) },
              ...days.map((day): WriteCell => {
                const shown = period.rest ? null : shownAt(table, view, day, period.id);
                return { text: shown ? [shown.title, ...shown.lines].join(" · ") : "" };
              }),
            ],
          })),
        ],
      };
    }),
  );
}
