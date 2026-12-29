// A match as data: the sports with their usual numbers, two teams, points, sets, the clock and the
// short clock that runs under it. Every change gives a new match. The clock is a moment on the
// device's clock, never a count of ticks, so a slow page is not late. Pure: the time is handed in.

export type Side = 0 | 1;

export type SportId =
  | "simple"
  | "football"
  | "basketball"
  | "kabaddi"
  | "volleyball"
  | "badminton"
  | "table-tennis"
  | "cricket";

export interface Sport {
  name: string;
  kind: "points" | "sets" | "cricket";
  /** What one press adds. */
  adds: readonly number[];
  /** What the match is cut into: "Half", "Quarter", "Set". */
  part: string;
  /** Counted for each team: fouls, time-outs. The first one starts again with each part. */
  counters: readonly string[];
  /** The short clocks, in seconds, such as the shot clock. */
  short: { name: string; seconds: readonly number[] } | null;
  rules: Rules;
}

/** The numbers a visitor can change. */
export interface Rules {
  /** How many halves or quarters. */
  parts: number;
  minutes: number;
  clock: "up" | "down" | "none";
  /** Sets: the most that are played, the points of a set and of the last one, and the highest score. */
  bestOf: number;
  points: number;
  lastPoints: number;
  /** 0: a set goes on until a team leads by two. */
  cap: number;
  /** Cricket: overs of an innings, 0 for no limit, and the players of a team. */
  overs: number;
  players: number;
}

const BASE: Rules = {
  parts: 2,
  minutes: 10,
  clock: "none",
  bestOf: 3,
  points: 21,
  lastPoints: 21,
  cap: 0,
  overs: 20,
  players: 11,
};

/** The usual numbers of each sport, to start from. A visitor changes them to the match's own. */
export const SPORTS: Record<SportId, Sport> = {
  simple: {
    name: "Simple score",
    kind: "points",
    adds: [1, 2, 5],
    part: "Round",
    counters: [],
    short: null,
    rules: { ...BASE, parts: 1 },
  },
  football: {
    name: "Football",
    kind: "points",
    adds: [1],
    part: "Half",
    counters: [],
    short: null,
    rules: { ...BASE, minutes: 45, clock: "up" },
  },
  basketball: {
    name: "Basketball",
    kind: "points",
    adds: [1, 2, 3],
    part: "Quarter",
    counters: ["Fouls", "Time-outs"],
    short: { name: "Shot clock", seconds: [24, 14] },
    rules: { ...BASE, parts: 4, clock: "down" },
  },
  kabaddi: {
    name: "Kabaddi",
    kind: "points",
    adds: [1, 2, 3],
    part: "Half",
    counters: ["Time-outs"],
    short: { name: "Raid clock", seconds: [30] },
    rules: { ...BASE, minutes: 20, clock: "down" },
  },
  volleyball: {
    name: "Volleyball",
    kind: "sets",
    adds: [1],
    part: "Set",
    counters: ["Time-outs"],
    short: null,
    rules: { ...BASE, bestOf: 5, points: 25, lastPoints: 15 },
  },
  badminton: {
    name: "Badminton",
    kind: "sets",
    adds: [1],
    part: "Game",
    counters: [],
    short: null,
    rules: { ...BASE, points: 15, lastPoints: 15, cap: 21 },
  },
  "table-tennis": {
    name: "Table tennis",
    kind: "sets",
    adds: [1],
    part: "Game",
    counters: ["Time-outs"],
    short: null,
    rules: { ...BASE, bestOf: 5, points: 11, lastPoints: 11 },
  },
  cricket: {
    name: "Cricket",
    kind: "cricket",
    adds: [],
    part: "Innings",
    counters: [],
    short: null,
    rules: BASE,
  },
};

/** Badminton to 15, the standard of the world federation from 4 January 2027, and to 21 as before. */
export const BADMINTON = {
  "15": { points: 15, lastPoints: 15, cap: 21 },
  "21": { points: 21, lastPoints: 21, cap: 30 },
} as const;

export const LIMITS = {
  name: 24,
  title: 60,
  score: 9999,
  parts: 12,
  minutes: 90,
  bestOf: 11,
  points: 99,
  overs: 100,
  players: 30,
} as const;

export interface Team {
  name: string;
  /** `#rrggbb`. */
  color: string;
  score: number;
  counters: number[];
  /** Cricket. */
  wickets: number;
  balls: number;
}

export interface Match {
  sport: SportId;
  title: string;
  rules: Rules;
  teams: [Team, Team];
  /** The half, quarter, set or innings that is on, from 1. */
  part: number;
  /** The sets that are over. */
  sets: [number, number][];
  /** Who serves, or who bats. */
  serving: Side;
  /** Who served first in this set. */
  firstServer: Side;
  /** What the clock had counted, in milliseconds, when it last started or stopped. */
  counted: number;
  /** When it was started, in milliseconds since 1970; null while it stands. */
  startedAt: number | null;
  /** The short clock: its length, and what the clock had counted when it began. */
  short: { seconds: number; from: number } | null;
  /** The teams have changed ends, so they are shown the other way round. */
  swapped: boolean;
  /** Cricket: what each ball of this over gave, and whether the innings was ended by hand. */
  over: string[];
  closed: boolean;
}

const COLORS = ["#1d4ed8", "#b91c1c"] as const;

export const otherSide = (side: Side): Side => (side === 0 ? 1 : 0);

const freshTeam = (name: string, color: string, sport: SportId): Team => ({
  name,
  color,
  score: 0,
  counters: SPORTS[sport].counters.map(() => 0),
  wickets: 0,
  balls: 0,
});

/** A match of this sport that has not begun, with the names and colours of the one before. */
export function newMatch(sport: SportId, before?: Match, rules = SPORTS[sport].rules): Match {
  return {
    sport,
    title: before?.title ?? "",
    rules,
    teams: [
      freshTeam(before?.teams[0].name ?? "Team A", before?.teams[0].color ?? COLORS[0], sport),
      freshTeam(before?.teams[1].name ?? "Team B", before?.teams[1].color ?? COLORS[1], sport),
    ],
    part: 1,
    sets: [],
    serving: 0,
    firstServer: 0,
    counted: 0,
    startedAt: null,
    short: null,
    swapped: false,
    over: [],
    closed: false,
  };
}

/** Whether anything of the match has been played. */
export const hasBegun = (match: Match): boolean =>
  match.part > 1 ||
  match.sets.length > 0 ||
  match.counted > 0 ||
  match.startedAt !== null ||
  match.teams.some(
    (team) => team.score > 0 || team.balls > 0 || team.wickets > 0 || team.counters.some(Boolean),
  );

export const withTeam = (match: Match, side: Side, change: Partial<Team>): Match => ({
  ...match,
  teams: [
    side === 0 ? { ...match.teams[0], ...change } : match.teams[0],
    side === 1 ? { ...match.teams[1], ...change } : match.teams[1],
  ],
});

// ---- The clock ----------------------------------------------------------------------------------

const lengthOf = (match: Match) => match.rules.minutes * 60_000;

/** What the clock has counted by now. One that counts down stops by itself at the end. */
export function countedAt(match: Match, now: number): number {
  const ran = match.startedAt === null ? 0 : Math.max(0, now - match.startedAt);
  const counted = match.counted + ran;
  return match.rules.clock === "down" ? Math.min(counted, lengthOf(match)) : counted;
}

export const clockRuns = (match: Match, now: number): boolean =>
  match.startedAt !== null &&
  (match.rules.clock !== "down" || countedAt(match, now) < lengthOf(match));

export const clockEnded = (match: Match, now: number): boolean =>
  match.rules.clock === "down" && countedAt(match, now) >= lengthOf(match);

/** When a clock that counts down gets to nothing, or null. */
export const endsAt = (match: Match): number | null =>
  match.rules.clock === "down" && match.startedAt !== null
    ? match.startedAt + lengthOf(match) - match.counted
    : null;

export function toggleClock(match: Match, now: number): Match {
  if (match.rules.clock === "none") return match;
  if (clockRuns(match, now)) return { ...match, counted: countedAt(match, now), startedAt: null };
  if (clockEnded(match, now)) return match;
  return { ...match, startedAt: now };
}

/** What the clock of a part begins with: the second half of a clock that counts up goes on. */
const partStart = (rules: Rules, part: number) =>
  rules.clock === "up" ? Math.min(part - 1, rules.parts) * rules.minutes * 60_000 : 0;

/** The clock of this part from its start, standing. */
export const resetClock = (match: Match): Match => ({
  ...match,
  counted: partStart(match.rules, match.part),
  startedAt: null,
  short: null,
});

/** Puts the shown time forward or back, whichever way the clock counts. */
export function shiftClock(match: Match, ms: number, now: number): Match {
  const down = match.rules.clock === "down";
  const next = countedAt(match, now) + (down ? -ms : ms);
  const counted = Math.max(0, down ? Math.min(next, lengthOf(match)) : next);
  // The short clock keeps what it shows.
  const moved = counted - countedAt(match, now);
  return {
    ...match,
    counted,
    startedAt: clockRuns(match, now) ? now : null,
    short: match.short && { ...match.short, from: match.short.from + moved },
  };
}

const two = (value: number) => String(value).padStart(2, "0");

/** `12:34`; the last minute of a clock that counts down shows tenths: `0:09.4`. */
export function clockText(match: Match, now: number): string {
  const counted = countedAt(match, now);
  if (match.rules.clock !== "down") {
    const seconds = Math.floor(counted / 1000);
    return `${Math.floor(seconds / 60)}:${two(seconds % 60)}`;
  }
  const left = lengthOf(match) - counted;
  if (left > 0 && left < 60_000) {
    const tenths = Math.ceil(left / 100);
    if (tenths < 600) return `0:${two(Math.floor(tenths / 10))}.${tenths % 10}`;
  }
  const seconds = Math.ceil(left / 1000);
  return `${Math.floor(seconds / 60)}:${two(seconds % 60)}`;
}

/** Starts the short clock. It runs and stands with the match clock. */
export const startShort = (match: Match, seconds: number, now: number): Match => ({
  ...match,
  short: { seconds, from: countedAt(match, now) },
});

/** The seconds left on the short clock, rounded up; null when there is none. */
export function shortLeft(match: Match, now: number): number | null {
  if (!match.short) return null;
  const used = (countedAt(match, now) - match.short.from) / 1000;
  return Math.max(0, Math.ceil(match.short.seconds - used));
}

/** When the short clock gets to nothing while the match clock runs, or null. */
export function shortEndsAt(match: Match): number | null {
  if (!match.short || match.startedAt === null) return null;
  const at = match.startedAt + match.short.from + match.short.seconds * 1000 - match.counted;
  const end = endsAt(match);
  // The end of the part comes first.
  return end !== null && at >= end ? null : at;
}

// ---- Points and sets ----------------------------------------------------------------------------

/** The points this set is played to. */
export const targetOf = (match: Match): number =>
  match.sets.length === match.rules.bestOf - 1 ? match.rules.lastPoints : match.rules.points;

/** Who has won the set that is on: two points ahead at the target, or first at the highest score. */
export function setWinner(match: Match): Side | null {
  if (SPORTS[match.sport].kind !== "sets") return null;
  const target = targetOf(match);
  const { cap } = match.rules;
  for (const side of [0, 1] as const) {
    const own = match.teams[side].score;
    const theirs = match.teams[otherSide(side)].score;
    if ((own >= target && own - theirs >= 2) || (cap >= target && own >= cap && own > theirs))
      return side;
  }
  return null;
}

/** The sets each team has won, with the one that has just been decided. */
export function setsWon(match: Match): [number, number] {
  const won: [number, number] = [0, 0];
  for (const [a, b] of match.sets) won[a > b ? 0 : 1] += 1;
  const last = setWinner(match);
  if (last !== null) won[last] += 1;
  return won;
}

export function matchWinner(match: Match): Side | null {
  const [a, b] = setsWon(match);
  const needed = Math.ceil(match.rules.bestOf / 2);
  return a >= needed ? 0 : b >= needed ? 1 : null;
}

/** Who serves after this point. In table tennis it changes every two points, and every one at the end. */
function nextServer(match: Match, scorer: Side, a: number, b: number): Side {
  if (match.sport !== "table-tennis") return scorer;
  const edge = targetOf(match) - 1;
  const changes = a >= edge && b >= edge ? true : (a + b) % 2 === 0;
  return changes ? otherSide(match.serving) : match.serving;
}

/** Points for a team. A set that is won takes no more until the next one starts. */
export function addPoints(match: Match, side: Side, points: number): Match {
  const { kind } = SPORTS[match.sport];
  if (kind === "cricket" || (points > 0 && setWinner(match) !== null)) return match;
  const team = match.teams[side];
  const score = Math.min(LIMITS.score, Math.max(0, team.score + points));
  if (score === team.score) return match;
  const next = withTeam(match, side, { score });
  if (kind !== "sets" || points < 0) return next;
  return {
    ...next,
    serving: nextServer(match, side, next.teams[0].score, next.teams[1].score),
  };
}

export function addCounter(match: Match, side: Side, counter: number, by: number): Match {
  const counters = match.teams[side].counters.map((value, index) =>
    index === counter ? Math.min(99, Math.max(0, value + by)) : value,
  );
  return withTeam(match, side, { counters });
}

/** The next half, quarter or set. The first counter of each team starts again. */
export function nextPart(match: Match): Match {
  const { kind } = SPORTS[match.sport];
  if (kind === "cricket" || match.part >= LIMITS.parts) return match;
  const clear = (team: Team): Team => ({
    ...team,
    score: kind === "sets" ? 0 : team.score,
    counters: team.counters.map((value, index) => (index === 0 ? 0 : value)),
  });
  const teams: [Team, Team] = [clear(match.teams[0]), clear(match.teams[1])];
  if (kind === "points") return resetClock({ ...match, teams, part: match.part + 1 });
  const winner = setWinner(match);
  if (winner === null || matchWinner(match) !== null) return match;
  // Badminton: the side that won serves first. Elsewhere the first service changes sides.
  const firstServer = match.sport === "badminton" ? winner : otherSide(match.firstServer);
  return {
    ...match,
    teams,
    part: match.part + 1,
    sets: [...match.sets, [match.teams[0].score, match.teams[1].score]],
    serving: firstServer,
    firstServer,
  };
}

/** Says who serves, before the set begins or to put it right. */
export const setServer = (match: Match, side: Side): Match => ({
  ...match,
  serving: side,
  firstServer: match.teams[0].score + match.teams[1].score === 0 ? side : match.firstServer,
});

const ORDINALS = ["1st", "2nd", "3rd"];
const ordinal = (value: number) => ORDINALS[value - 1] ?? `${value}th`;

/** `2nd half`, `Set 3`, and past the last part `Extra time`. */
export function partText(match: Match): string {
  const { kind, part } = SPORTS[match.sport];
  if (kind === "sets") return `${part} ${match.part}`;
  if (kind === "cricket") return `${ordinal(match.part)} innings`;
  if (match.rules.parts === 1 && match.part === 1) return "";
  if (match.part <= match.rules.parts) return `${ordinal(match.part)} ${part.toLowerCase()}`;
  const extra = match.part - match.rules.parts;
  return extra === 1 ? "Extra time" : `Extra time ${extra}`;
}

/** Black or white, whichever is easier to read on this colour. */
export function inkOn(color: string): "#000000" | "#ffffff" {
  const part = (from: number) => {
    const value = Number.parseInt(color.slice(from, from + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  const light = 0.2126 * part(1) + 0.7152 * part(3) + 0.0722 * part(5);
  return (light + 0.05) / 0.05 > 1.05 / (light + 0.05) ? "#000000" : "#ffffff";
}
