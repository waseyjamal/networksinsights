import {
  CHART_PAPERS,
  chartColor,
  chartLook,
  drawInside,
  drawLines,
  fitToPaper,
  framed,
  INK,
  LINE,
  leadingOf,
  MUTED,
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
import { CARD, nameOf, type Plan, seated, shapeOf, tableName } from "./seating";

// The room as marks, a point for each centimetre, and the lists that go with it (ADR 0096): who is at
// each table, and everyone from A to Z with their table. Pure.

const EMPTY = "94A3B8";

/** A colour for each group, in the order they come. */
export function groupColors(plan: Plan): Map<string, string> {
  const colors = new Map<string, string>();
  for (const guest of plan.guests) {
    const group = guest.group.trim().toLowerCase();
    if (group !== "" && !colors.has(group)) colors.set(group, chartColor(colors.size).fill);
  }
  return colors;
}

/** A name on its place card: smaller when it is long, so that it is not cut. */
function cardLines(text: string, color: string, env: TextEnv) {
  const width = CARD.width - 5;
  const quiet: TextEnv = { measurer: env.measurer, tally: { missing: {} } };
  for (const [size, most] of [
    [11, 2],
    [9, 2],
    [8, 2],
    [7, 3],
  ] as const) {
    const look = chartLook(size, color);
    const lines = textLines(text, look, width, most + 1, quiet);
    const fits = lines.length <= most && lines.length * leadingOf(size, lines) <= CARD.height;
    const whole = text
      .split(" ")
      .every((word) => textLines(word, look, width, 2, quiet).length <= 1);
    if (size === 7 || (fits && whole))
      return { lines: textLines(text, look, width, most, env), size };
  }
  return { lines: [], size: 9 };
}

/** The room, as large as life would be at a point for each centimetre. */
export interface DrawnRoom {
  page: PdfPage;
  smallest: number | null;
  /** Where the corner of the room is on the page. */
  left: number;
  top: number;
}

export function drawRoom(plan: Plan, env: TextEnv): DrawnRoom {
  const { width, depth: height } = plan;
  const marks: Mark[] = [
    roundBox({ x: 0, y: 0, width, height }, 4, null, { color: LINE, width: 2 }),
  ];
  if (plan.front.trim() !== "") {
    const box = {
      x: width / 2 - Math.min(width, 480) / 2,
      y: 8,
      width: Math.min(width, 480),
      height: 34,
    };
    marks.push(roundBox(box, 4, "E2E8F0", { color: LINE, width: 1 }));
    drawInside(plan.front, chartLook(16, INK, true), box, "center", env, marks);
  }
  const colors = groupColors(plan);
  for (const table of plan.tables) {
    const { top, seats } = shapeOf(table);
    const guests = seated(plan, table.id);
    const box = { x: table.x - top.width / 2, y: table.y - top.height / 2, ...top };
    const desk = table.shape === "desk";
    marks.push(
      roundBox(box, table.shape === "round" ? top.width / 2 : 5, desk ? "FFFFFF" : "F8FAFC", {
        color: LINE,
        width: 1.4,
      }),
    );
    seats.forEach((place, index) => {
      const guest = guests.get(index);
      const card = {
        x: table.x + place.x - CARD.width / 2,
        y: table.y + place.y - CARD.height / 2,
        ...CARD,
      };
      const fill = guest
        ? ((plan.colors ? colors.get(guest.group.trim().toLowerCase()) : null) ?? "F1F5F9")
        : null;
      marks.push(
        roundBox(card, 4, fill, {
          color: guest ? LINE : EMPTY,
          width: 0.8,
          ...(guest ? {} : { dash: [3, 3] as const }),
        }),
      );
      const text = guest ? nameOf(guest) : String(index + 1);
      const { lines, size } = cardLines(text, guest ? INK : MUTED, env);
      const high = lines.length * leadingOf(size, lines);
      drawLines(
        lines,
        { x: card.x + 2.5, y: card.y + (CARD.height - high) / 2, width: CARD.width - 5 },
        "center",
        marks,
      );
    });
    if (desk) continue;
    const words = textLines(tableName(table), chartLook(13, INK, true), top.width - 12, 2, env);
    const count = textLines(
      `${guests.size} of ${table.seats}`,
      chartLook(9, MUTED),
      top.width - 12,
      1,
      env,
    );
    let y = table.y - (words.length * leadingOf(13, words) + leadingOf(9)) / 2;
    for (const lines of [words, count])
      y += drawLines(lines, { x: box.x + 6, y, width: top.width - 12 }, "center", marks);
  }
  const { page, dx, dy } = framed({ width, height, marks }, plan.heading, env);
  return { page, smallest: smallestText(page), left: dx, top: dy };
}

// ---- The lists ----------------------------------------------------------------------------------

const POINTS = 72 / 25.4;
const COLUMNS = 3;
const MARGIN = 42;
const GUTTER = 18;
const TITLE = 46;

interface Line {
  left: string;
  right: string;
  /** A heading keeps the line after it in the same column. */
  heading: boolean;
}

/** Lines in columns, on as many sheets as it takes: A4, or Letter with the American papers. */
function listPages(
  title: string,
  blocks: readonly (readonly Line[])[],
  plan: Plan,
  env: TextEnv,
): PdfPage[] {
  const american = ["letter", "legal", "tabloid"].includes(plan.paper);
  const paper = CHART_PAPERS[american ? "letter" : "a4"];
  const [width, height] = [paper.width * POINTS, paper.height * POINTS];
  const room = (width - 2 * MARGIN - (COLUMNS - 1) * GUTTER) / COLUMNS;
  const pages: PdfPage[] = [];
  let marks: Mark[] = [];
  let column = COLUMNS;
  let y = height;
  const bottom = height - MARGIN;
  const next = () => {
    column++;
    y = MARGIN + TITLE;
    if (column < COLUMNS) return;
    column = 0;
    marks = [];
    pages.push({ width, height, marks });
    const box = { x: MARGIN, y: MARGIN - 6, width: width - 2 * MARGIN, height: 24 };
    drawInside(title, chartLook(16, INK, true), box, "left", env, marks);
    drawInside(
      plan.heading,
      chartLook(9.5, MUTED),
      { ...box, y: box.y + 22, height: 14 },
      "left",
      env,
      marks,
    );
  };
  // The right side takes what it needs, and leaves more than half to the name.
  const sideOf = (line: Line) => {
    const [text] = textLines(line.right, chartLook(8.5, MUTED), room, 1, env);
    return text ? Math.min(room * 0.45, widthOf(text) + 2) : 0;
  };
  for (const block of blocks) {
    const rows = block.map((line) => {
      const look = chartLook(line.heading ? 10.5 : 9.5, INK, line.heading);
      const lines = textLines(line.left, look, room - sideOf(line) - 4, 3, env);
      const high = lines.length * leadingOf(look.size, lines);
      return { ...line, lines, high, tall: Math.max(line.heading ? 20 : 15, high + 3) };
    });
    const high = rows.reduce((sum, row) => sum + row.tall, 0) + 8;
    // A table that fits in a column is not torn in two.
    if (y + high > bottom && high <= bottom - MARGIN - TITLE) next();
    for (const { lines, high: text, tall, ...line } of rows) {
      if (y + tall + (line.heading ? 15 : 0) > bottom) next();
      const x = MARGIN + column * (room + GUTTER);
      const side = sideOf(line);
      const from = y + (line.heading ? (tall - text) / 2 : 1.5);
      drawLines(lines, { x, y: from, width: room - side - 4 }, "left", marks);
      if (side > 0)
        drawInside(
          line.right,
          chartLook(8.5, MUTED),
          { x: x + room - side, y, width: side, height: line.heading ? tall : 15 },
          "right",
          env,
          marks,
        );
      if (line.heading) marks.push(rule(x, y + tall - 1, x + room, y + tall - 1, LINE, 0.7));
      y += tall;
    }
    y += 8;
  }
  pages.forEach((page, index) => {
    if (pages.length < 2) return;
    const box = { x: MARGIN, y: height - MARGIN + 8, width: width - 2 * MARGIN, height: 14 };
    drawInside(
      `${index + 1} of ${pages.length}`,
      chartLook(8.5, MUTED),
      box,
      "right",
      env,
      page.marks,
    );
  });
  return pages;
}

/** Everyone in the order of a phone book, digits by their value. */
const inOrder = (a: string, b: string) =>
  a.localeCompare(b, "en", { numeric: true, sensitivity: "base" });

export function tablePages(plan: Plan, env: TextEnv): PdfPage[] {
  const blocks = plan.tables.flatMap((table) => {
    const guests = [...seated(plan, table.id)].sort(([a], [b]) => a - b);
    if (guests.length === 0) return [];
    return [
      [
        { left: tableName(table), right: `${guests.length} of ${table.seats}`, heading: true },
        ...guests.map(([seat, guest]) => ({
          left: `${seat + 1}. ${nameOf(guest)}`,
          right: guest.note,
          heading: false,
        })),
      ],
    ];
  });
  const standing = plan.guests.filter((guest) => guest.table === null);
  if (standing.length > 0)
    blocks.push([
      { left: "Without a seat", right: String(standing.length), heading: true },
      ...standing.map((guest) => ({ left: nameOf(guest), right: guest.note, heading: false })),
    ]);
  return blocks.length > 0 ? listPages("Who sits at each table", blocks, plan, env) : [];
}

export function namePages(plan: Plan, env: TextEnv): PdfPage[] {
  const tables = new Map(plan.tables.map((table) => [table.id, tableName(table)]));
  const lines = [...plan.guests]
    .sort((a, b) => inOrder(nameOf(a), nameOf(b)))
    .map((guest) => [
      {
        left: nameOf(guest),
        right: guest.table === null ? "–" : (tables.get(guest.table) ?? ""),
        heading: false,
      },
    ]);
  // One block, so the names stand close.
  return lines.length > 0 ? listPages("Guests from A to Z", [lines.flat()], plan, env) : [];
}

/** The whole PDF: the room on the paper chosen, then the lists. */
export const allPages = (plan: Plan, env: TextEnv): PdfPage[] => [
  fitToPaper(drawRoom(plan, env).page, plan.paper, plan.turn).page,
  ...(plan.byTable ? tablePages(plan, env) : []),
  ...(plan.byName ? namePages(plan, env) : []),
];
