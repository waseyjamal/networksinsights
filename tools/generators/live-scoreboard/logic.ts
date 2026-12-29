// Pure logic of "Live Scoreboard": the match (match.ts), cricket (cricket.ts), the words under the
// score, and reading a match back from what the browser kept or from a file. No DOM, no network and no
// top-level statements (docs/tool-contract.md).

import {
  asFlag,
  asList,
  asNumber,
  asOneOf,
  asRecord,
  asText,
  asWhole,
  BadWork,
} from "@networksinsights/tool-sdk/saved-work";
import { chaseText } from "./cricket";
import {
  clockEnded,
  LIMITS,
  type Match,
  matchWinner,
  newMatch,
  type Rules,
  type Side,
  SPORTS,
  type SportId,
  setsWon,
  setWinner,
  type Team,
} from "./match";

export * from "./cricket";
export * from "./match";

/** What the tool accepts. Keep it in step with `input` in tool.config.ts. */
export interface Input {
  sport: SportId;
  title: string;
  teams: string[];
}

export const VERSION = 1;
export const SPORT_IDS = Object.keys(SPORTS) as SportId[];

export const emptyMatch = (): Match => newMatch("simple");

/** The line under the score. */
export function statusText(match: Match, now: number): string {
  const { kind, part } = SPORTS[match.sport];
  if (kind === "cricket") return chaseText(match);
  if (kind === "points") return clockEnded(match, now) ? "Time is up" : "";
  const won = setWinner(match);
  if (won === null) return "";
  const winner = matchWinner(match);
  if (winner === null) return `${match.teams[won].name} won this ${part.toLowerCase()}`;
  const [a, b] = setsWon(match);
  return `${match.teams[winner].name} won the match ${Math.max(a, b)}–${Math.min(a, b)}`;
}

/** What a screen reader hears when the score changes. */
export function spokenScore(match: Match): string {
  const [a, b] = match.teams;
  if (SPORTS[match.sport].kind !== "cricket") return `${a.name} ${a.score}, ${b.name} ${b.score}`;
  const team = match.teams[match.serving];
  return `${team.name} ${team.score} for ${team.wickets}`;
}

// ---- Reading a match ----------------------------------------------------------------------------

const asSide = (value: unknown): Side => (asWhole(value, 0, 1) === 0 ? 0 : 1);

function asPair<T>(value: unknown, each: (item: unknown) => T): [T, T] {
  const [first, second, ...rest] = asList(value, 2, each);
  if (typeof first === "undefined" || typeof second === "undefined" || rest.length > 0)
    throw new BadWork();
  return [first, second];
}

function readRules(value: unknown): Rules {
  const rules = asRecord<Rules>(value);
  return {
    parts: asWhole(rules.parts, 1, LIMITS.parts),
    minutes: asWhole(rules.minutes, 1, LIMITS.minutes),
    clock: asOneOf(rules.clock, ["up", "down", "none"]),
    bestOf: asWhole(rules.bestOf, 1, LIMITS.bestOf),
    points: asWhole(rules.points, 1, LIMITS.points),
    lastPoints: asWhole(rules.lastPoints, 1, LIMITS.points),
    cap: asWhole(rules.cap, 0, LIMITS.points),
    overs: asWhole(rules.overs, 0, LIMITS.overs),
    players: asWhole(rules.players, 2, LIMITS.players),
  };
}

function readTeam(value: unknown, counters: number): Team {
  const team = asRecord<Team>(value);
  const color = asText(team.color, 7);
  const counted = asList(team.counters, counters, (one) => asWhole(one, 0, 99));
  if (!/^#[0-9a-f]{6}$/i.test(color) || counted.length !== counters) throw new BadWork();
  return {
    name: asText(team.name, LIMITS.name),
    color,
    score: asWhole(team.score, 0, LIMITS.score),
    counters: counted,
    wickets: asWhole(team.wickets, 0, LIMITS.players),
    balls: asWhole(team.balls, 0, 1_000_000),
  };
}

/** Times are milliseconds since 1970; none is after the year 2286. */
const MOST_TIME = 10_000_000_000_000;

/** A match, field by field; anything wrong refuses it whole. */
export function readMatch(data: unknown): Match {
  const match = asRecord<Match>(data);
  const sport = asOneOf(match.sport, SPORT_IDS);
  const short = match.short === null ? null : asRecord<NonNullable<Match["short"]>>(match.short);
  return {
    sport,
    title: asText(match.title, LIMITS.title),
    rules: readRules(match.rules),
    teams: asPair(match.teams, (team) => readTeam(team, SPORTS[sport].counters.length)),
    part: asWhole(match.part, 1, LIMITS.parts),
    sets: asList(match.sets, LIMITS.bestOf, (set) =>
      asPair(set, (score) => asWhole(score, 0, LIMITS.score)),
    ),
    serving: asSide(match.serving),
    firstServer: asSide(match.firstServer),
    counted: asNumber(match.counted, 0, MOST_TIME),
    startedAt: match.startedAt === null ? null : asNumber(match.startedAt, 0, MOST_TIME),
    short: short && {
      seconds: asWhole(short.seconds, 1, 600),
      from: asNumber(short.from, -MOST_TIME, MOST_TIME),
    },
    swapped: asFlag(match.swapped),
    over: asList(match.over, 24, (mark) => asText(mark, 2)),
    closed: asFlag(match.closed),
  };
}
