import {
  CHART_PAPERS,
  CHART_TURNS,
  type ChartPaper,
  type ChartTurn,
} from "@networksinsights/tool-sdk/chart";
import {
  asFlag,
  asList,
  asOneOf,
  asRecord,
  asText,
  asWhole,
  BadWork,
  MAX_ID,
  uniqueIds,
} from "@networksinsights/tool-sdk/saved-work";

// The tournaments of "Tournament Bracket Maker" (ADR 0096). Nothing but the teams, in the order of
// their strength, and the results are kept: every match follows from them. A result remembers whom it
// was between, so it never counts for two other teams after an earlier one was corrected. Pure.

export const KINDS = ["single", "double", "league"] as const;
export type Kind = (typeof KINDS)[number];
export const TEAM_LIMITS: Readonly<Record<Kind, { least: number; most: number }>> = {
  single: { least: 2, most: 64 },
  double: { least: 3, most: 32 },
  league: { least: 2, most: 20 },
};
export const LIMITS = { teams: 64, name: 60, heading: 100, score: 9999, points: 10 } as const;
export const VERSION = 1;

export interface Team {
  id: number;
  name: string;
}

export interface Result {
  match: string;
  /** Whom it was between. */
  a: number;
  b: number;
  x: number | null;
  y: number | null;
  /** Said by hand, when the score does not decide it. */
  winner: number | null;
}

export interface Tournament {
  heading: string;
  kind: Kind;
  /** The strongest first. */
  teams: Team[];
  /** The losers of the semi-finals play for the third place. */
  third: boolean;
  /** The best of the losers must win the final twice, as everyone else had to lose twice. */
  reset: boolean;
  /** Everyone meets everyone twice. */
  twice: boolean;
  points: { win: number; draw: number };
  /** Shows the place of each team in the list. */
  seeds: boolean;
  results: Result[];
  paper: ChartPaper;
  turn: ChartTurn;
}

export const emptyTournament = (): Tournament => ({
  heading: "",
  kind: "single",
  teams: [],
  third: false,
  reset: true,
  twice: false,
  points: { win: 3, draw: 1 },
  seeds: false,
  results: [],
  paper: "a4",
  turn: "auto",
});

// ---- Teams --------------------------------------------------------------------------------------

/**
 * The teams of a text, one on each line. A name that was there keeps its results; so does a line that
 * was only corrected.
 */
export function teamsFrom(text: string, old: readonly Team[]): Team[] {
  const names = text
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim().slice(0, LIMITS.name))
    .filter((name) => name !== "")
    .slice(0, LIMITS.teams);
  const free = new Map(old.map((team) => [team.id, team]));
  const same = names.map((name) => {
    const found = [...free.values()].find((team) => team.name === name);
    if (found) free.delete(found.id);
    return found?.id ?? null;
  });
  let last = old.reduce((most, team) => Math.max(most, team.id), 0);
  return names.map((name, index) => {
    const known = same[index] ?? null;
    if (known !== null) return { id: known, name };
    const before = old[index];
    if (before && free.delete(before.id)) return { id: before.id, name };
    last++;
    return { id: last, name };
  });
}

/** Whole numbers below a limit, each as likely as the others, out of random 32-bit numbers. */
export function evenly(random: () => number): (below: number) => number {
  return (below) => {
    // What is left over after the last whole round would favour the small numbers.
    const top = 2 ** 32 - (2 ** 32 % below);
    let value = random();
    while (value >= top) value = random();
    return value % below;
  };
}

/** A fair shuffle (Fisher and Yates). */
export function shuffled<T>(items: readonly T[], below: (limit: number) => number): T[] {
  const out = [...items];
  for (let last = out.length - 1; last > 0; last--) {
    const other = below(last + 1);
    const [one, two] = [out[last] as T, out[other] as T];
    out[last] = two;
    out[other] = one;
  }
  return out;
}

/** Why there is nothing to play yet, or null. */
export function teamProblem({ kind, teams }: Pick<Tournament, "kind" | "teams">): string | null {
  const { least, most } = TEAM_LIMITS[kind];
  const what = { single: "A knockout", double: "A double elimination", league: "A round robin" }[
    kind
  ];
  if (teams.length < least) return `${what} needs at least ${least} teams or players.`;
  if (teams.length > most) return `${what} takes up to ${most} teams or players here.`;
  return null;
}

// ---- Matches ------------------------------------------------------------------------------------

/** Where a side of a match comes from; null is nobody: the other side goes through. */
export type Source = { team: number } | { winner: string } | { loser: string } | null;

export interface Match {
  /** W is the knockout or the winners' side, L the losers' side, F the finals, T third place, R a league. */
  id: string;
  side: "W" | "L" | "F" | "T" | "R";
  round: number;
  /** Which round of its side it is, not counting those that are walkovers throughout. */
  stage: number;
  a: Source;
  b: Source;
  /** In the order they are played, from 1. */
  number: number;
  /** The second final, played only when the first was won from the losers' side. */
  ifNeeded: boolean;
}

/** The places of the seeds, so that the best two can only meet in the final: 1 8 4 5 2 7 3 6. */
export function seedOrder(size: number): number[] {
  let order = [1];
  while (order.length < size) {
    const sum = order.length * 2 + 1;
    order = order.flatMap((seed) => [seed, sum - seed]);
  }
  return order;
}

/** When a round is played: a losers' round needs the losers of the winners' round before it. */
const orderOf = (match: Pick<Match, "side" | "round">) =>
  match.side === "W"
    ? match.round === 1
      ? 0
      : 2 * match.round - 2.5
    : match.side === "L"
      ? match.round
      : match.side === "T"
        ? 1000
        : 1001 + match.round;

/** Every match that is really played, with walkovers taken out. */
export function matchesOf(tournament: Tournament): Match[] {
  if (teamProblem(tournament)) return [];
  if (tournament.kind === "league") return leagueMatches(tournament);
  const { teams, kind } = tournament;
  let size = 2;
  while (size < teams.length) size *= 2;
  const depth = Math.log2(size);
  const drafts = new Map<string, Omit<Match, "number" | "stage">>();
  const add = (side: Match["side"], round: number, index: number, a: Source, b: Source) => {
    const id = `${side}${round}-${index + 1}`;
    drafts.set(id, { id, side, round, a, b, ifNeeded: false });
  };
  const seeds = seedOrder(size).map((seed): Source => {
    const team = teams[seed - 1];
    return team ? { team: team.id } : null;
  });
  for (let round = 1; round <= depth; round++)
    for (let index = 0; index < size / 2 ** round; index++) {
      const from = (half: number): Source =>
        round === 1
          ? (seeds[2 * index + half] ?? null)
          : { winner: `W${round - 1}-${2 * index + half + 1}` };
      add("W", round, index, from(0), from(1));
    }
  const final = `W${depth}-1`;
  if (kind === "single") {
    if (tournament.third && depth > 1)
      add("T", 1, 0, { loser: `W${depth - 1}-1` }, { loser: `W${depth - 1}-2` });
  } else {
    // The losers' side: a round among themselves, then one against those who just lost, in turn.
    for (let round = 1; round <= 2 * (depth - 1); round++) {
      const upper = Math.floor(round / 2) + 1;
      const count = size / 2 ** (Math.ceil(round / 2) + 1);
      for (let index = 0; index < count; index++) {
        const [one, two] = [2 * index + 1, 2 * index + 2];
        if (round === 1) add("L", 1, index, { loser: `W1-${one}` }, { loser: `W1-${two}` });
        else if (round % 2 === 1)
          add(
            "L",
            round,
            index,
            { winner: `L${round - 1}-${one}` },
            { winner: `L${round - 1}-${two}` },
          );
        else {
          // Every other time from the far end, so that two teams do not meet again at once.
          const other = upper % 2 === 0 ? count - index : index + 1;
          add(
            "L",
            round,
            index,
            { loser: `W${upper}-${other}` },
            { winner: `L${round - 1}-${index + 1}` },
          );
        }
      }
    }
    const lower: Source = { winner: `L${2 * (depth - 1)}-1` };
    add("F", 1, 0, { winner: final }, lower);
    if (tournament.reset) {
      add("F", 2, 0, { winner: final }, lower);
      const again = drafts.get("F2-1");
      if (again) again.ifNeeded = true;
    }
  }

  /** The source behind walkovers: who has nobody to play goes through, and nobody loses. */
  const behind = (source: Source): Source => {
    if (source === null || "team" in source) return source;
    const match = drafts.get("winner" in source ? source.winner : source.loser);
    if (!match) return null;
    const [a, b] = [behind(match.a), behind(match.b)];
    if (a !== null && b !== null) return source;
    return "winner" in source ? (a ?? b) : null;
  };
  const real = [...drafts.values()]
    .map((match) => ({ ...match, a: behind(match.a), b: behind(match.b) }))
    .filter((match) => match.a !== null && match.b !== null)
    .sort((one, two) => orderOf(one) - orderOf(two))
    .map((match, index) => ({ ...match, number: index + 1 }));
  const rounds = (side: Match["side"]) => [
    ...new Set(real.flatMap((match) => (match.side === side ? [match.round] : []))),
  ];
  const stages = { W: rounds("W"), L: rounds("L"), F: [1, 2], T: [1], R: [] as number[] };
  return real.map((match) => ({ ...match, stage: stages[match.side].indexOf(match.round) + 1 }));
}

/** Everyone against everyone: one stands still and the others go round (the circle method). */
function leagueMatches({ teams, twice }: Tournament): Match[] {
  const circle: (number | null)[] = teams.map((team) => team.id);
  if (circle.length % 2 === 1) circle.push(null);
  const size = circle.length;
  const matches: Match[] = [];
  const legs = twice ? 2 : 1;
  for (let round = 0; round < (size - 1) * legs; round++) {
    let index = 0;
    for (let pair = 0; pair < size / 2; pair++) {
      const place = (at: number) => (at === 0 ? 0 : 1 + ((at - 1 + round) % (size - 1)));
      const [one, two] = [circle[place(pair)] ?? null, circle[place(size - 1 - pair)] ?? null];
      if (one === null || two === null) continue;
      index++;
      // Who is named first, "at home", changes from round to round, and in the second half.
      const second = round >= size - 1;
      const turned = ((pair === 0 ? round % (size - 1) : pair) % 2 === 1) !== second;
      const [a, b] = turned ? [two, one] : [one, two];
      matches.push({
        id: `R${round + 1}-${index}`,
        side: "R",
        round: round + 1,
        stage: round + 1,
        a: { team: a },
        b: { team: b },
        number: matches.length + 1,
        ifNeeded: false,
      });
    }
  }
  return matches;
}

// ---- Results ------------------------------------------------------------------------------------

export interface Played {
  match: Match;
  /** Who plays, once it is known. */
  a: number | null;
  b: number | null;
  result: Result | null;
  winner: number | null;
  loser: number | null;
  /** The second final, when it does not have to be played or nobody knows yet. */
  idle: boolean;
}

/** Who won by a result: the score, or what was said when the score is level or missing. */
export const winnerOf = (result: Result): number | null =>
  result.x !== null && result.y !== null && result.x !== result.y
    ? result.x > result.y
      ? result.a
      : result.b
    : result.winner;

/** Every match with who plays it and how it ended, in the order they are played. */
export function play(tournament: Tournament): Map<string, Played> {
  const results = new Map(tournament.results.map((result) => [result.match, result]));
  const played = new Map<string, Played>();
  const team = (source: Source): number | null => {
    if (source === null) return null;
    if ("team" in source) return source.team;
    const from = played.get("winner" in source ? source.winner : source.loser);
    return ("winner" in source ? from?.winner : from?.loser) ?? null;
  };
  for (const match of matchesOf(tournament)) {
    const first = played.get("F1-1");
    // The second final is only for a first one that was won from the losers' side.
    const idle = match.ifNeeded && (!first || first.winner === null || first.winner === first.a);
    const [a, b] = idle ? [null, null] : [team(match.a), team(match.b)];
    const found = results.get(match.id) ?? null;
    const result =
      found && a !== null && b !== null && found.a === a && found.b === b ? found : null;
    const winner = result ? winnerOf(result) : null;
    const loser = winner === null ? null : winner === a ? b : a;
    played.set(match.id, { match, a, b, result, winner, loser, idle });
  }
  return played;
}

/** Writes a result down, and drops those that no longer fit: their teams have changed. */
export function setResult(tournament: Tournament, result: Result): Tournament {
  const results = tournament.results.filter((one) => one.match !== result.match);
  if (result.x !== null || result.y !== null || result.winner !== null) results.push(result);
  return settled({ ...tournament, results });
}

export function settled(tournament: Tournament): Tournament {
  const played = play(tournament);
  return {
    ...tournament,
    results: tournament.results.filter((result) => played.get(result.match)?.result === result),
  };
}

/** Who has won it all, or null. */
export function champion(
  tournament: Tournament,
  played: ReadonlyMap<string, Played>,
): number | null {
  if (tournament.kind === "league") {
    const table = standings(tournament, played);
    const done = [...played.values()].every((one) => isOver(one));
    const first = table.filter((row) => row.rank === 1);
    return done && first.length === 1 ? (first[0]?.team ?? null) : null;
  }
  if (tournament.kind === "single")
    return [...played.values()].filter((one) => one.match.side === "W").at(-1)?.winner ?? null;
  const [one, two] = [played.get("F1-1"), played.get("F2-1")];
  return two && !two.idle ? two.winner : (one?.winner ?? null);
}

/** A league match counts once both scores are there, or somebody was said to have won. */
export const isOver = ({ result }: Played) =>
  result !== null && ((result.x !== null && result.y !== null) || result.winner !== null);

export interface Row {
  team: number;
  rank: number;
  played: number;
  won: number;
  drawn: number;
  lost: number;
  scored: number;
  conceded: number;
  points: number;
}

/**
 * The table of a league: points, then the difference, then what was scored, then the points and the
 * difference in the matches among those still level. Who is level even then shares the place.
 */
export function standings(tournament: Tournament, played: ReadonlyMap<string, Played>): Row[] {
  const { teams, points } = tournament;
  const over = [...played.values()].filter(isOver);
  const count = (ids: ReadonlySet<number>): Row[] => {
    const rows = new Map(
      [...ids].map((team) => [
        team,
        { team, rank: 0, played: 0, won: 0, drawn: 0, lost: 0, scored: 0, conceded: 0, points: 0 },
      ]),
    );
    for (const { a, b, result, winner } of over) {
      if (a === null || b === null || !ids.has(a) || !ids.has(b)) continue;
      for (const [team, own, other] of [
        [a, result?.x ?? 0, result?.y ?? 0],
        [b, result?.y ?? 0, result?.x ?? 0],
      ] as const) {
        const row = rows.get(team);
        if (!row) continue;
        row.played++;
        row.scored += own;
        row.conceded += other;
        if (winner === null) row.drawn++;
        else if (winner === team) row.won++;
        else row.lost++;
        row.points += winner === null ? points.draw : winner === team ? points.win : 0;
      }
    }
    return [...rows.values()];
  };
  const difference = (row: Row) => row.scored - row.conceded;
  const compare = (a: Row, b: Row) =>
    b.points - a.points || difference(b) - difference(a) || b.scored - a.scored;
  const rows = count(new Set(teams.map((team) => team.id))).sort(compare);
  const sorted: Row[] = [];
  for (let at = 0; at < rows.length; ) {
    const [first] = rows.slice(at);
    if (!first) break;
    const level = rows.slice(at).filter((row) => compare(first, row) === 0);
    const among = new Map(
      count(new Set(level.map((row) => row.team))).map((row) => [row.team, row]),
    );
    const versus = (a: Row, b: Row) => {
      const [one, two] = [among.get(a.team), among.get(b.team)];
      return one && two ? two.points - one.points || difference(two) - difference(one) : 0;
    };
    level.sort(versus);
    level.forEach((row, index) => {
      const above = level[index - 1];
      row.rank = above && versus(above, row) === 0 ? above.rank : at + index + 1;
    });
    sorted.push(...level);
    at += level.length;
  }
  return sorted;
}

// ---- Words --------------------------------------------------------------------------------------

/** What a round is called: the last ones have names of their own. */
export function roundName(tournament: Tournament, match: Match, rounds: number): string {
  switch (match.side) {
    case "T":
      return "Third place";
    case "F":
      return match.ifNeeded ? "Second final, if needed" : "Grand final";
    case "L":
      return `Losers' round ${match.stage}`;
    case "R":
      return `Round ${match.round}`;
    case "W": {
      const left = rounds - match.round;
      if (tournament.kind === "double")
        return left === 0 ? "Winners' final" : `Winners' round ${match.round}`;
      return left === 0
        ? "Final"
        : left === 1
          ? "Semi-finals"
          : left === 2
            ? "Quarter-finals"
            : `Round ${match.round}`;
    }
  }
}

/** Who is expected where nobody is known yet: "Winner of 5". */
export function expected(source: Source, matches: ReadonlyMap<string, Match>): string {
  if (source === null || "team" in source) return "";
  const from = matches.get("winner" in source ? source.winner : source.loser);
  return `${"winner" in source ? "Winner" : "Loser"} of ${from?.number ?? ""}`;
}

// ---- Reading saved work -------------------------------------------------------------------------

export function readTournament(data: unknown): Tournament {
  const from = asRecord<Tournament>(data);
  const teams = uniqueIds(
    asList(from.teams, LIMITS.teams, (item): Team => {
      const team = asRecord<Team>(item);
      return { id: asWhole(team.id, 1, MAX_ID), name: asText(team.name, LIMITS.name) };
    }),
  );
  const ids = new Set(teams.map((team) => team.id));
  const team = (value: unknown) => {
    const id = asWhole(value, 1, MAX_ID);
    if (!ids.has(id)) throw new BadWork();
    return id;
  };
  const score = (value: unknown) => (value === null ? null : asWhole(value, 0, LIMITS.score));
  const points = asRecord<Tournament["points"]>(from.points);
  const tournament: Tournament = {
    heading: asText(from.heading, LIMITS.heading),
    kind: asOneOf(from.kind, KINDS),
    teams,
    third: asFlag(from.third),
    reset: asFlag(from.reset),
    twice: asFlag(from.twice),
    points: {
      win: asWhole(points.win, 0, LIMITS.points),
      draw: asWhole(points.draw, 0, LIMITS.points),
    },
    seeds: asFlag(from.seeds),
    results: asList(from.results, 1000, (item): Result => {
      const result = asRecord<Result>(item);
      const [a, b] = [team(result.a), team(result.b)];
      const winner = result.winner === null ? null : team(result.winner);
      if (a === b || (winner !== null && winner !== a && winner !== b)) throw new BadWork();
      return {
        match: asText(result.match, 10),
        a,
        b,
        x: score(result.x),
        y: score(result.y),
        winner,
      };
    }),
    paper: asOneOf(from.paper, Object.keys(CHART_PAPERS) as ChartPaper[]),
    turn: asOneOf(from.turn, CHART_TURNS),
  };
  return settled(tournament);
}
