import { packWork, unpackWork } from "@networksinsights/tool-sdk/saved-work";
import { describe, expect, it } from "vitest";
import {
  addCounter,
  addPoints,
  BADMINTON,
  type Ball,
  bowl,
  chaseText,
  clockEnded,
  clockRuns,
  clockText,
  closeInnings,
  endsAt,
  hasBegun,
  inkOn,
  inningsOver,
  type Match,
  matchWinner,
  newMatch,
  nextPart,
  oversText,
  partText,
  readMatch,
  resetClock,
  type Side,
  SPORT_IDS,
  SPORTS,
  secondInnings,
  setServer,
  setsWon,
  setWinner,
  shiftClock,
  shortEndsAt,
  shortLeft,
  spokenScore,
  startShort,
  statusText,
  toggleClock,
  VERSION,
} from "./logic";

const T = 1_800_000_000_000;
const points = (match: Match, side: Side, count: number) => {
  let next = match;
  for (let i = 0; i < count; i += 1) next = addPoints(next, side, 1);
  return next;
};
/** Both sides to this score, one after the other so neither wins on the way. */
const level = (match: Match, score: number) => {
  let next = match;
  for (let i = 0; i < score; i += 1) next = addPoints(addPoints(next, 0, 1), 1, 1);
  return next;
};
const scores = (match: Match) => match.teams.map((team) => team.score);
const balls = (match: Match, ...list: (number | Ball["kind"])[]) =>
  list.reduce<Match>(
    (next, one) =>
      bowl(
        next,
        typeof one === "number" ? { kind: "runs", runs: one } : ({ kind: one, runs: 0 } as Ball),
      ),
    match,
  );

describe("the clock", () => {
  it("counts from the device's clock, up for football, and goes on in the second half", () => {
    let match = toggleClock(newMatch("football"), T);
    expect(clockText(match, T + 61_999)).toBe("1:01");
    match = toggleClock(match, T + 90_000);
    expect(clockText(match, T + 999_999)).toBe("1:30");
    match = toggleClock(match, T + 100_000);
    expect(clockText(match, T + 110_000)).toBe("1:40");
    match = nextPart(match);
    expect([partText(match), clockText(match, T), match.startedAt]).toEqual([
      "2nd half",
      "45:00",
      null,
    ]);
    match = nextPart(match);
    expect([partText(match), clockText(match, T)]).toEqual(["Extra time", "90:00"]);
    expect(partText(nextPart(match))).toBe("Extra time 2");
    // It does not stop at 45 minutes: a referee adds time.
    expect(clockText(toggleClock(newMatch("football"), T), T + 47 * 60_000)).toBe("47:00");
  });

  it("counts down with tenths in the last minute, and stops at nothing", () => {
    const match = toggleClock(newMatch("basketball"), T);
    expect(clockText(match, T)).toBe("10:00");
    expect(clockText(match, T + 1)).toBe("10:00");
    expect(clockText(match, T + 1000)).toBe("9:59");
    expect(clockText(match, T + 540_000)).toBe("1:00");
    expect(clockText(match, T + 540_050)).toBe("1:00");
    expect(clockText(match, T + 540_100)).toBe("0:59.9");
    expect(clockText(match, T + 599_950)).toBe("0:00.1");
    expect(clockText(match, T + 700_000)).toBe("0:00");
    expect(endsAt(match)).toBe(T + 600_000);
    expect(clockRuns(match, T + 599_999)).toBe(true);
    expect(clockRuns(match, T + 600_000)).toBe(false);
    expect(clockEnded(match, T + 600_000)).toBe(true);
    expect(statusText(match, T + 600_000)).toBe("Time is up");
    expect(toggleClock(match, T + 700_000)).toBe(match);
    expect(clockText(resetClock(match), T)).toBe("10:00");
  });

  it("is put right by a second or a minute, whichever way it counts", () => {
    const down = toggleClock(newMatch("basketball"), T);
    expect(clockText(shiftClock(down, 1000, T + 10_000), T + 10_000)).toBe("9:51");
    expect(clockText(shiftClock(down, -60_000, T + 10_000), T + 11_000)).toBe("8:49");
    expect(clockText(shiftClock(down, 60_000, T + 10_000), T + 10_000)).toBe("10:00");
    const up = newMatch("football");
    expect(clockText(shiftClock(up, 60_000, T), T)).toBe("1:00");
    expect(clockText(shiftClock(up, -60_000, T), T)).toBe("0:00");
  });

  it("carries the shot clock with it", () => {
    let match = toggleClock(startShort(newMatch("basketball"), 24, T), T);
    expect(shortLeft(match, T + 500)).toBe(24);
    expect(shortLeft(match, T + 10_000)).toBe(14);
    expect(shortEndsAt(match)).toBe(T + 24_000);
    match = toggleClock(match, T + 10_000);
    expect(shortLeft(match, T + 60_000)).toBe(14);
    expect(shortEndsAt(match)).toBeNull();
    match = startShort(toggleClock(match, T + 60_000), 14, T + 60_000);
    expect(shortEndsAt(match)).toBe(T + 74_000);
    expect(shortLeft(match, T + 99_000)).toBe(0);
    // Moving the match clock leaves the shot clock as it was.
    expect(shortLeft(shiftClock(match, -60_000, T + 64_000), T + 64_000)).toBe(10);
    // Near the end of the quarter, the quarter ends first.
    const late = { ...toggleClock(newMatch("basketball"), T), counted: 590_000 };
    expect(shortEndsAt(startShort(late, 24, T))).toBeNull();
  });
});

describe("points", () => {
  it("add and take away, never below nothing, and fouls start again with a quarter", () => {
    let match = addPoints(newMatch("basketball"), 0, 3);
    match = addPoints(match, 1, -1);
    match = addCounter(addCounter(match, 1, 0, 1), 1, 1, 1);
    expect(scores(match)).toEqual([3, 0]);
    expect(match.teams[1].counters).toEqual([1, 1]);
    match = nextPart(match);
    expect(scores(match)).toEqual([3, 0]);
    expect(match.teams[1].counters).toEqual([0, 1]);
    expect(partText(match)).toBe("2nd quarter");
    expect(addCounter(match, 0, 0, -1).teams[0].counters[0]).toBe(0);
  });

  it("know whether a match has begun, and keep the names for the next", () => {
    const named = {
      ...newMatch("simple"),
      title: "Final",
    };
    expect(hasBegun(named)).toBe(false);
    expect(hasBegun(addPoints(named, 0, 1))).toBe(true);
    expect(newMatch("cricket", named).title).toBe("Final");
  });
});

describe("sets", () => {
  it("in volleyball go to 25 with two ahead, and the fifth to 15", () => {
    let match = level(newMatch("volleyball"), 24);
    expect(setWinner(match)).toBeNull();
    match = points(match, 0, 1);
    expect(setWinner(match)).toBeNull();
    match = points(match, 0, 1);
    expect(setWinner(match)).toBe(0);
    expect(statusText(match, T)).toBe("Team A won this set");
    // No more points until the next set starts, but a mistake can be taken back.
    expect(addPoints(match, 1, 1)).toBe(match);
    expect(setWinner(addPoints(match, 0, -1))).toBeNull();
    for (const side of [1, 0, 1] as const) match = points(nextPart(match), side, 25);
    expect(setsWon(match)).toEqual([2, 2]);
    match = nextPart(match);
    expect(partText(match)).toBe("Set 5");
    match = points(match, 1, 15);
    expect(matchWinner(match)).toBe(1);
    expect(statusText(match, T)).toBe("Team B won the match 3–2");
    expect(nextPart(match)).toBe(match);
    expect(match.sets).toEqual([
      [26, 24],
      [0, 25],
      [25, 0],
      [0, 25],
    ]);
  });

  it("in badminton stop at the highest score: 30 of 21, or 21 of 15", () => {
    const long: Match = {
      ...newMatch("badminton"),
      rules: { ...SPORTS.badminton.rules, ...BADMINTON["21"] },
    };
    let match = level(long, 29);
    expect(setWinner(match)).toBeNull();
    match = points(match, 1, 1);
    expect(setWinner(match)).toBe(1);
    const short = newMatch("badminton");
    expect(setWinner(points(level(short, 13), 0, 2))).toBe(0);
    expect(setWinner(points(level(short, 14), 0, 1))).toBeNull();
    expect(setWinner(points(level(short, 14), 0, 2))).toBe(0);
    expect(setWinner(points(level(short, 20), 0, 1))).toBe(0);
  });

  it("know who serves", () => {
    // Badminton and volleyball: whoever wins the point. The winner of a badminton game serves first.
    let match = points(newMatch("badminton"), 1, 15);
    expect(match.serving).toBe(1);
    match = nextPart(match);
    expect([match.serving, match.firstServer]).toEqual([1, 1]);
    expect(nextPart(points(newMatch("volleyball"), 0, 25)).serving).toBe(1);
    // Table tennis: two each, then one each from 10–10.
    let table = setServer(newMatch("table-tennis"), 1);
    const served: Side[] = [];
    for (let i = 0; i < 10; i += 1) {
      served.push(table.serving);
      table = addPoints(table, i % 2 === 0 ? 0 : 1, 1);
    }
    expect(served).toEqual([1, 1, 0, 0, 1, 1, 0, 0, 1, 1]);
    table = level(setServer(newMatch("table-tennis"), 1), 10);
    expect(table.serving).toBe(1);
    table = addPoints(table, 0, 1);
    expect(table.serving).toBe(0);
    table = addPoints(table, 1, 1);
    expect(table.serving).toBe(1);
    table = nextPart(points(table, 0, 2));
    expect(table.serving).toBe(0);
  });
});

describe("cricket", () => {
  const short = (overs: number, players = 11): Match => ({
    ...newMatch("cricket"),
    rules: { ...SPORTS.cricket.rules, overs, players },
  });

  it("counts balls, and not wides, no-balls or runs on top of them", () => {
    let match = balls(short(20), 1, 4, "wide", "extra", "noball", 6, "wicket", 0);
    const team = match.teams[0];
    expect([team.score, team.wickets, team.balls]).toEqual([14, 1, 5]);
    expect(oversText(team.balls)).toBe("0.5");
    expect(match.over).toEqual(["1", "4", "wd", "+1", "nb", "6", "W", "•"]);
    match = balls(match, 2);
    expect(oversText(match.teams[0].balls)).toBe("1.0");
    expect(match.over).toHaveLength(9);
    expect(balls(match, "wide").over).toEqual(["wd"]);
    expect(spokenScore(match)).toBe("Team A 16 for 1");
    expect(chaseText(match)).toBe("Run rate 16.00");
  });

  it("ends an innings after its overs, when all are out, or by hand", () => {
    let match = balls(short(1), 1, 1, 1, 1, 1);
    expect(inningsOver(match)).toBe(false);
    expect(secondInnings(match)).toBe(match);
    match = balls(match, 1);
    expect(inningsOver(match)).toBe(true);
    expect(balls(match, 6)).toBe(match);
    expect(inningsOver(balls(short(0, 3), "wicket"))).toBe(false);
    expect(inningsOver(balls(short(0, 3), "wicket", "wicket"))).toBe(true);
    expect(inningsOver(closeInnings(short(0)))).toBe(true);
  });

  it("follows the chase to a win by wickets, a win by runs, or a tie", () => {
    const first = secondInnings(balls(short(1), 1, 1, 1, 1, 1, 1));
    expect(first.serving).toBe(1);
    expect(chaseText(first)).toBe("Target 7. Team B need 7 runs from 6 balls");
    expect(chaseText(balls(first, 6))).toBe("Target 7. Team B need 1 run from 5 balls");
    expect(chaseText(balls(first, "wicket", 6, 1))).toBe("Team B won by 9 wickets");
    expect(chaseText(balls(first, 1, 1, 1, 1, 1, 0))).toBe("Team A won by 1 run");
    expect(chaseText(balls(first, 1, 1, 1, 1, 1, 1))).toBe("The match is a tie");
    const won = balls(first, 6, 1);
    expect(balls(won, 6)).toBe(won);
  });
});

describe("a kept match", () => {
  it("comes back the same for every sport", () => {
    for (const sport of SPORT_IDS) {
      const match = startShort(toggleClock(addPoints(newMatch(sport), 1, 1), T), 24, T + 5);
      const text = packWork("live-scoreboard", VERSION, match);
      expect(unpackWork(text, "live-scoreboard", VERSION, readMatch)).toEqual({
        ok: true,
        work: match,
      });
    }
  });

  it("is refused whole when anything in it is wrong", () => {
    const good = newMatch("basketball");
    const wrong: unknown[] = [
      null,
      { ...good, sport: "chess" },
      { ...good, teams: [good.teams[0]] },
      { ...good, teams: [good.teams[0], { ...good.teams[1], color: "red; }" }] },
      { ...good, teams: [good.teams[0], { ...good.teams[1], counters: [1] }] },
      { ...good, rules: { ...good.rules, minutes: 0 } },
      { ...good, sets: [[1, 2, 3]] },
      { ...good, startedAt: "now" },
      { ...good, short: { seconds: 0, from: 0 } },
    ];
    for (const data of wrong) expect(() => readMatch(data)).toThrow();
  });
});

it("chooses letters that can be read on the colour of a team", () => {
  expect(inkOn("#000000")).toBe("#ffffff");
  expect(inkOn("#ffffff")).toBe("#000000");
  expect(inkOn("#facc15")).toBe("#000000");
  expect(inkOn("#1d4ed8")).toBe("#ffffff");
});
