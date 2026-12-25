import {
  chartLook,
  drawInside,
  framed,
  INK,
  LINE,
  MUTED,
  PALE,
  roundBox,
  rule,
  smallestText,
  treeLines,
} from "@networksinsights/tool-sdk/chart";
import type { Mark, PdfPage, TextEnv } from "@networksinsights/tool-sdk/pdf-marks";
import {
  champion,
  expected,
  isOver,
  type Match,
  type Played,
  play,
  roundName,
  standings,
  type Tournament,
} from "./tournament";

// The bracket or the league as marks (ADR 0096). In a bracket each match stands in the middle of the
// two it waits for, so walkovers leave no holes; a league is its table over its rounds. Pure.

const WIDTH = 168;
const HALF = 18;
const BOX = 2 * HALF;
/** From one match to the next below it, and from one round to the next. */
const PITCH = BOX + 16;
const STEP = WIDTH + 34;
const HEAD = 24;
const SCORE = 28;
const WON = "15803D";

export interface DrawnTournament {
  page: PdfPage;
  matches: { id: string; x: number; y: number; width: number; height: number }[];
  smallest: number | null;
}

export function drawTournament(tournament: Tournament, env: TextEnv): DrawnTournament {
  const { page, matches } =
    tournament.kind === "league" ? drawLeague(tournament, env) : drawBracket(tournament, env);
  return { page, matches, smallest: smallestText(page) };
}

type Drawn = Pick<DrawnTournament, "page" | "matches">;

function finish(
  tournament: Tournament,
  size: { width: number; height: number },
  marks: Mark[],
  matches: DrawnTournament["matches"],
  env: TextEnv,
): Drawn {
  const { page, dx, dy } = framed({ ...size, marks }, tournament.heading, env);
  return { page, matches: matches.map((box) => ({ ...box, x: box.x + dx, y: box.y + dy })) };
}

function drawBracket(tournament: Tournament, env: TextEnv): Drawn {
  const played = play(tournament);
  const list = [...played.values()].map((one) => one.match);
  const byId = new Map(list.map((match) => [match.id, match]));
  const names = new Map(
    tournament.teams.map((team, index) => [team.id, { name: team.name, seed: index + 1 }]),
  );
  const sideOf = (side: Match["side"]) => list.filter((match) => match.side === side);
  const feeders = (match: Match) =>
    [match.a, match.b].map((source) =>
      source && "winner" in source ? (byId.get(source.winner) ?? null) : null,
    );

  const y = new Map<string, number>();
  /** Places a match in the middle of those it waits for; one that waits for none takes the next row. */
  const place = (match: Match, next: { row: number }, top: number): number => {
    const known = y.get(match.id);
    if (typeof known === "number") return known;
    const from = feeders(match).flatMap((one) =>
      one && one.side === match.side ? [place(one, next, top)] : [],
    );
    const at =
      from.length > 0
        ? from.reduce((sum, one) => sum + one, 0) / from.length
        : top + PITCH * next.row++;
    y.set(match.id, at);
    return at;
  };
  /** The rounds of a side in which something is played, from left to right. */
  const columns = (matches: readonly Match[]) =>
    [...new Set(matches.map((match) => match.round))].sort((a, b) => a - b);

  const upper = sideOf("W");
  const lower = sideOf("L");
  const x = new Map<string, number>();
  const headings: { text: string; x: number; y: number }[] = [];
  const lastRound = Math.max(...upper.map((match) => match.round));
  let bottom = 0;
  let right = 0;
  for (const matches of [upper, lower]) {
    if (matches.length === 0) continue;
    const top = bottom + HEAD;
    const next = { row: 0 };
    const rounds = columns(matches);
    // From the last match back, so that the rows follow the bracket from top to bottom.
    for (const match of [...matches].reverse()) place(match, next, top);
    for (const match of matches) x.set(match.id, rounds.indexOf(match.round) * STEP);
    rounds.forEach((round, index) => {
      const match = matches.find((one) => one.round === round);
      if (match)
        headings.push({
          text: roundName(tournament, match, lastRound),
          x: index * STEP,
          y: top - HEAD,
        });
    });
    bottom = top + next.row * PITCH;
    right = Math.max(right, rounds.length * STEP);
  }
  const ends = [upper.at(-1), lower.at(-1)].flatMap((match) =>
    match ? [y.get(match.id) ?? 0] : [],
  );
  const [first, again] = sideOf("F");
  let lastX = right - STEP;
  if (first) {
    const at = ends.reduce((sum, one) => sum + one, 0) / Math.max(1, ends.length);
    for (const match of [first, again]) {
      if (!match) continue;
      lastX += STEP;
      x.set(match.id, lastX);
      y.set(match.id, at);
      headings.push({ text: roundName(tournament, match, lastRound), x: lastX, y: at - HEAD });
    }
  }
  const [third] = sideOf("T");
  const final = again ?? first ?? upper.at(-1);
  const finalY = final ? (y.get(final.id) ?? 0) : 0;
  if (third) {
    x.set(third.id, lastX);
    // Under the final, clear of the box of the winner.
    const at = finalY + BOX + 58;
    y.set(third.id, at);
    headings.push({ text: roundName(tournament, third, lastRound), x: lastX, y: at - HEAD });
    bottom = Math.max(bottom, at + PITCH);
  }

  const marks: Mark[] = [];
  const links: { points: [number, number][] }[] = [];
  for (const match of list) {
    if (match.side === "T" || match.ifNeeded) continue;
    const [to, at] = [x.get(match.id) ?? 0, y.get(match.id) ?? 0];
    feeders(match).forEach((from, half) => {
      if (!from) return;
      const y1 = (y.get(from.id) ?? 0) + HALF;
      const y2 = at + HALF * (half + 0.5);
      // The two lines into a match bend apart, so they never lie on each other.
      const bend = to - 17;
      links.push({
        points: [
          [(x.get(from.id) ?? 0) + WIDTH, y1],
          [bend, y1],
          [bend, y2],
          [to, y2],
        ],
      });
    });
  }
  marks.push(...treeLines(links));
  if (first && again)
    marks.push(
      rule(
        (x.get(first.id) ?? 0) + WIDTH,
        finalY + HALF,
        x.get(again.id) ?? 0,
        finalY + HALF,
        LINE,
        1.2,
        "dashed",
      ),
    );
  for (const { text, x: at, y: top } of headings)
    drawInside(
      text,
      chartLook(9.5, MUTED, true),
      { x: at, y: top, width: WIDTH, height: HEAD - 4 },
      "center",
      env,
      marks,
    );

  const boxes: DrawnTournament["matches"] = [];
  for (const one of played.values()) {
    const box = {
      x: x.get(one.match.id) ?? 0,
      y: y.get(one.match.id) ?? 0,
      width: WIDTH,
      height: BOX,
    };
    boxes.push({ id: one.match.id, ...box });
    drawMatch(one, box, tournament, names, byId, env, marks);
  }

  // Who won, over the last match.
  const winner = champion(tournament, played);
  const width = lastX + STEP + WIDTH;
  const cup = { x: lastX + STEP, y: finalY + HALF - 20, width: WIDTH, height: 40 };
  marks.push(rule(lastX + WIDTH, finalY + HALF, cup.x, finalY + HALF, LINE, 1.2));
  marks.push(
    roundBox(cup, 6, winner === null ? null : "DCFCE7", {
      color: winner === null ? LINE : WON,
      width: winner === null ? 1 : 1.8,
      ...(winner === null ? { dash: [4, 3] as const } : {}),
    }),
  );
  const inside = { x: cup.x + 6, width: cup.width - 12 };
  drawInside(
    "Winner",
    chartLook(8, MUTED),
    { ...inside, y: cup.y + 3, height: 12 },
    "center",
    env,
    marks,
  );
  if (winner !== null)
    drawInside(
      names.get(winner)?.name ?? "",
      chartLook(12, INK, true),
      { ...inside, y: cup.y + 15, height: 20 },
      "center",
      env,
      marks,
    );

  const height = Math.max(bottom - 16, cup.y + cup.height);
  return finish(tournament, { width, height }, marks, boxes, env);
}

function drawMatch(
  one: Played,
  box: { x: number; y: number; width: number; height: number },
  tournament: Tournament,
  names: ReadonlyMap<number, { name: string; seed: number }>,
  matches: ReadonlyMap<string, Match>,
  env: TextEnv,
  marks: Mark[],
) {
  const { match, result, winner } = one;
  const tag = 20;
  marks.push(
    roundBox(box, 4, "FFFFFF", {
      color: LINE,
      width: 1,
      ...(match.ifNeeded && one.idle ? { dash: [4, 3] as const } : {}),
    }),
  );
  drawInside(
    String(match.number),
    chartLook(7.5, MUTED),
    { x: box.x + 2, y: box.y, width: tag - 4, height: BOX },
    "center",
    env,
    marks,
  );
  marks.push(rule(box.x + tag, box.y, box.x + tag, box.y + BOX, PALE, 1));
  marks.push(rule(box.x + tag, box.y + HALF, box.x + box.width, box.y + HALF, PALE, 1));
  for (const [half, team, source, score] of [
    [0, one.a, match.a, result?.x ?? null],
    [1, one.b, match.b, result?.y ?? null],
  ] as const) {
    const row = { y: box.y + half * HALF, height: HALF };
    const known = team === null ? null : names.get(team);
    const won = team !== null && winner === team;
    let left = box.x + tag + 5;
    if (known && tournament.seeds) {
      drawInside(
        String(known.seed),
        chartLook(7, MUTED),
        { ...row, x: left, width: 12 },
        "right",
        env,
        marks,
      );
      left += 16;
    }
    const text = known?.name ?? (match.ifNeeded ? "" : expected(source, matches));
    const look = known
      ? chartLook(9.5, won || winner === null ? INK : MUTED, won)
      : chartLook(8.5, MUTED);
    drawInside(
      text,
      look,
      { ...row, x: left, width: box.x + box.width - SCORE - left },
      "left",
      env,
      marks,
    );
    // A win without a score, such as a walkover, has a mark of its own.
    const shown = score !== null ? String(score) : won ? "W" : "";
    drawInside(
      shown,
      chartLook(9.5, INK, won),
      { ...row, x: box.x + box.width - SCORE, width: SCORE - 6 },
      "right",
      env,
      marks,
    );
  }
}

// ---- The league ---------------------------------------------------------------------------------

const BLOCK = 236;
const GAP = 20;
const ROW = 17;

function drawLeague(tournament: Tournament, env: TextEnv): Drawn {
  const played = play(tournament);
  const names = new Map(tournament.teams.map((team) => [team.id, team.name]));
  const rounds = new Map<number, Played[]>();
  for (const one of played.values())
    rounds.set(one.match.round, [...(rounds.get(one.match.round) ?? []), one]);
  const perRound = Math.max(...[...rounds.values()].map((list) => list.length));
  // About as wide as a sheet of paper lying down.
  const block = HEAD + perRound * ROW + 12;
  let across = 1;
  while (across < rounds.size && across * BLOCK < 1.3 * Math.ceil(rounds.size / across) * block)
    across++;
  across = Math.max(2, across);
  const width = across * BLOCK + (across - 1) * GAP;
  const marks: Mark[] = [];

  const columns = [
    { name: "", width: 24 },
    { name: "Team", width: 0 },
    ...["Played", "Won", "Drawn", "Lost", "For", "Against", "Diff", "Points"].map((name) => ({
      name,
      width: 52,
    })),
  ];
  const wide = Math.min(width, 640);
  const rest = wide - columns.reduce((sum, column) => sum + column.width, 0);
  const left = (width - wide) / 2;
  const line = (cells: readonly string[], y: number, bold: boolean) => {
    let x = left;
    columns.forEach((column, index) => {
      const room = column.name === "Team" ? rest : column.width;
      const look = chartLook(9.5, INK, bold || column.name === "Points");
      const align = index === 1 ? "left" : "right";
      drawInside(
        cells[index] ?? "",
        look,
        { x: x + 4, y, width: room - 8, height: ROW },
        align,
        env,
        marks,
      );
      x += room;
    });
  };
  marks.push({ kind: "rect", x: left, y: 0, width: wide, height: ROW, color: PALE });
  line(
    columns.map((column) => column.name),
    0,
    true,
  );
  let y = ROW;
  for (const row of standings(tournament, played)) {
    const difference = row.scored - row.conceded;
    line(
      [
        String(row.rank),
        names.get(row.team) ?? "",
        ...[row.played, row.won, row.drawn, row.lost, row.scored, row.conceded].map(String),
        difference > 0 ? `+${difference}` : String(difference).replace("-", "−"),
        String(row.points),
      ],
      y,
      false,
    );
    y += ROW;
    marks.push(rule(left, y, left + wide, y, "CBD5E1", 0.6));
  }
  y += 22;

  const boxes: DrawnTournament["matches"] = [];
  [...rounds.values()].forEach((list, index) => {
    const x = (index % across) * (BLOCK + GAP);
    let top = y + Math.floor(index / across) * block;
    const [one] = list;
    if (one)
      drawInside(
        roundName(tournament, one.match, 0),
        chartLook(10, INK, true),
        { x, y: top, width: BLOCK, height: HEAD - 6 },
        "left",
        env,
        marks,
      );
    top += HEAD - 6;
    for (const match of list) {
      const { a, b, result, winner } = match;
      boxes.push({ id: match.match.id, x, y: top, width: BLOCK, height: ROW });
      marks.push(rule(x, top, x + BLOCK, top, "CBD5E1", 0.6));
      const half = (BLOCK - 48) / 2;
      const look = (team: number | null) => chartLook(9, INK, winner !== null && winner === team);
      drawInside(
        names.get(a ?? 0) ?? "",
        look(a),
        { x: x + 2, y: top, width: half - 4, height: ROW },
        "right",
        env,
        marks,
      );
      drawInside(
        names.get(b ?? 0) ?? "",
        look(b),
        { x: x + half + 50, y: top, width: half - 4, height: ROW },
        "left",
        env,
        marks,
      );
      const score =
        isOver(match) && result
          ? result.x !== null && result.y !== null
            ? `${result.x}–${result.y}`
            : winner === a
              ? "W–L"
              : "L–W"
          : "–";
      drawInside(
        score,
        chartLook(9.5, INK, isOver(match)),
        { x: x + half, y: top, width: 48, height: ROW },
        "center",
        env,
        marks,
      );
      top += ROW;
    }
  });
  const height = y + Math.ceil(rounds.size / across) * block - 12;
  return finish(tournament, { width, height }, marks, boxes, env);
}
