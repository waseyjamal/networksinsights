// Cricket: two innings, one for each team. A press is one ball, or something that is not a ball: a wide,
// a no-ball, or runs that come on top of one. Pure.

import { LIMITS, type Match, otherSide, type Side, withTeam } from "./match";

/** How many balls an over has. */
export const BALLS = 6;

export type Ball =
  /** Runs from a ball that counts, 0 to 6. */
  | { kind: "runs"; runs: number }
  | { kind: "wicket" }
  /** One run, and the ball is bowled again. */
  | { kind: "wide" }
  | { kind: "noball" }
  /** One more run that takes no ball, such as runs taken off a wide. */
  | { kind: "extra" };

/** What the other team has to get, once the first innings is over. */
export const chaseTarget = (match: Match): number | null =>
  match.part === 2 ? match.teams[otherSide(match.serving)].score + 1 : null;

export const allOut = (match: Match, side: Side): boolean =>
  match.teams[side].wickets >= match.rules.players - 1;

const oversDone = (match: Match, side: Side): boolean =>
  match.rules.overs > 0 && match.teams[side].balls >= match.rules.overs * BALLS;

/** Whether the innings that is on is over. */
export function inningsOver(match: Match): boolean {
  const target = chaseTarget(match);
  const side = match.serving;
  return (
    match.closed ||
    allOut(match, side) ||
    oversDone(match, side) ||
    (target !== null && match.teams[side].score >= target)
  );
}

export const cricketOver = (match: Match): boolean => match.part === 2 && inningsOver(match);

const MARKS = { wicket: "W", wide: "wd", noball: "nb", extra: "+1" } as const;

/** One press of a button of the scorer. */
export function bowl(match: Match, ball: Ball): Match {
  if (inningsOver(match)) return match;
  const team = match.teams[match.serving];
  const counts = ball.kind === "runs" || ball.kind === "wicket";
  const runs = ball.kind === "runs" ? ball.runs : ball.kind === "wicket" ? 0 : 1;
  const mark =
    ball.kind === "runs" ? (ball.runs === 0 ? "•" : String(ball.runs)) : MARKS[ball.kind];
  // The over that is complete stays on the board until the next ball.
  const starts = team.balls % BALLS === 0 && match.over.filter(isBall).length >= BALLS;
  return {
    ...withTeam(match, match.serving, {
      score: Math.min(LIMITS.score, team.score + runs),
      wickets: team.wickets + (ball.kind === "wicket" ? 1 : 0),
      balls: team.balls + (counts ? 1 : 0),
    }),
    over: [...(starts ? [] : match.over), mark].slice(-24),
  };
}

const isBall = (mark: string) => mark !== "wd" && mark !== "nb" && mark !== "+1";

/** Ends the innings by hand: a declaration, or rain. */
export const closeInnings = (match: Match): Match => ({ ...match, closed: true });

/** The other team bats. */
export function secondInnings(match: Match): Match {
  if (match.part !== 1 || !inningsOver(match)) return match;
  return { ...match, part: 2, serving: otherSide(match.serving), over: [], closed: false };
}

/** `16.2`: sixteen overs and two balls. */
export const oversText = (balls: number): string => `${Math.floor(balls / BALLS)}.${balls % BALLS}`;

/** Runs for each over so far: `8.25`; empty before the first ball. */
export const runRate = (runs: number, balls: number): string =>
  balls === 0 ? "" : ((runs * BALLS) / balls).toFixed(2);

const plural = (count: number, one: string) => `${count} ${one}${count === 1 ? "" : "s"}`;

/** The line under the score: what is needed, or how the match ended. */
export function chaseText(match: Match): string {
  const target = chaseTarget(match);
  const side = match.serving;
  const batting = match.teams[side];
  if (target === null) {
    if (inningsOver(match)) return `${batting.name} finished on ${batting.score}`;
    const rate = runRate(batting.score, batting.balls);
    return rate ? `Run rate ${rate}` : "";
  }
  if (batting.score >= target) {
    const left = match.rules.players - 1 - batting.wickets;
    return `${batting.name} won by ${plural(left, "wicket")}`;
  }
  const short = target - 1 - batting.score;
  if (cricketOver(match)) {
    if (short === 0) return "The match is a tie";
    return `${match.teams[otherSide(side)].name} won by ${plural(short, "run")}`;
  }
  const needs = `Target ${target}. ${batting.name} need ${plural(target - batting.score, "run")}`;
  if (match.rules.overs === 0) return needs;
  return `${needs} from ${plural(match.rules.overs * BALLS - batting.balls, "ball")}`;
}
