import type { TextEnv } from "@networksinsights/tool-sdk/pdf-marks";
import { packWork, unpackWork } from "@networksinsights/tool-sdk/saved-work";
import { describe, expect, it } from "vitest";
import {
  champion,
  drawTournament,
  emptyTournament,
  evenly,
  type Kind,
  matchesOf,
  type Played,
  play,
  readTournament,
  seedOrder,
  setResult,
  shuffled,
  standings,
  type Tournament,
  teamProblem,
  teamsFrom,
} from "./logic";

const env = (): TextEnv => ({
  measurer: { has: () => true, width: (text, _key, size) => ([...text].length * size) / 2 },
  tally: { missing: {} },
});
/** Teams 1 to n, "T1" the strongest. */
const cup = (kind: Kind, count: number, change: Partial<Tournament> = {}): Tournament => ({
  ...emptyTournament(),
  kind,
  teams: Array.from({ length: count }, (_, i) => ({ id: i + 1, name: `T${i + 1}` })),
  ...change,
});
const dice = (seed: number) => {
  let state = seed;
  return () => {
    // Mulberry32: unlike a simpler generator, its last bits are random too.
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed);
    return (mixed ^ (mixed >>> 14)) >>> 0;
  };
};
/** Plays every match; `wins` says whether the first side does. */
function playAll(start: Tournament, wins: (one: Played) => boolean): Tournament {
  let tournament = start;
  for (let step = 0; step < 1000; step++) {
    const next = [...play(tournament).values()].find(
      (one) => one.a !== null && one.b !== null && one.winner === null,
    );
    if (!next || next.a === null || next.b === null) return tournament;
    const [x, y] = wins(next) ? [2, 1] : [0, 3];
    tournament = setResult(tournament, {
      match: next.match.id,
      a: next.a,
      b: next.b,
      x,
      y,
      winner: null,
    });
  }
  throw new Error("It never ends.");
}
const defeats = (tournament: Tournament) => {
  const count = new Map(tournament.teams.map((team) => [team.id, 0]));
  for (const one of play(tournament).values())
    if (one.loser !== null) count.set(one.loser, (count.get(one.loser) ?? 0) + 1);
  return count;
};

describe("teams", () => {
  it("keep their results when a name is corrected or a line is added", () => {
    const old = teamsFrom("Lions\n Tigers \n\nBears", []);
    expect(old).toEqual([
      { id: 1, name: "Lions" },
      { id: 2, name: "Tigers" },
      { id: 3, name: "Bears" },
    ]);
    expect(teamsFrom("Lions\nTigersX\nBears", old).map((team) => team.id)).toEqual([1, 2, 3]);
    expect(teamsFrom("Eagles\nLions\nTigers\nBears", old).map((team) => team.id)).toEqual([
      4, 1, 2, 3,
    ]);
    expect(teamsFrom("Bears\nLions", old).map((team) => team.id)).toEqual([3, 1]);
    expect(new Set(teamsFrom("A\nA\nA", old).map((team) => team.id)).size).toBe(3);
  });

  it("are drawn fairly", () => {
    const counts = new Map<string, number>();
    const below = evenly(dice(7));
    for (let round = 0; round < 6000; round++) {
      const order = shuffled(["a", "b", "c"], below).join("");
      counts.set(order, (counts.get(order) ?? 0) + 1);
    }
    expect(counts.size).toBe(6);
    for (const count of counts.values()) expect(Math.abs(count - 1000)).toBeLessThan(130);
    // Numbers over the last whole round are drawn again.
    const values = [2 ** 32 - 1, 5];
    expect(evenly(() => values.shift() ?? 0)(3)).toBe(2);
  });

  it("are neither too few nor too many", () => {
    expect(teamProblem(cup("single", 1))).toContain("at least 2");
    expect(teamProblem(cup("double", 33))).toContain("up to 32");
    expect(teamProblem(cup("league", 20))).toBeNull();
    expect(matchesOf(cup("double", 2))).toEqual([]);
  });
});

describe("the knockout", () => {
  it("puts the seeds where the best meet last", () => {
    expect(seedOrder(8)).toEqual([1, 8, 4, 5, 2, 7, 3, 6]);
  });

  it("works for every number of teams from 2 to 64", () => {
    const random = dice(3);
    for (let count = 2; count <= 64; count++) {
      const start = cup("single", count);
      const matches = matchesOf(start);
      expect(matches).toHaveLength(count - 1);
      expect(matches.map((match) => match.number)).toEqual(matches.map((_, i) => i + 1));
      const entered = matches
        .flatMap((match) => [match.a, match.b])
        .flatMap((source) => (source && "team" in source ? [source.team] : []));
      expect(entered.sort((a, b) => a - b)).toEqual(start.teams.map((team) => team.id));
      const done = playAll(start, () => random() % 2 === 0);
      const winner = champion(done, play(done));
      for (const [team, lost] of defeats(done)) expect(lost).toBe(team === winner ? 0 : 1);
      // When the stronger always wins, the first two meet in the final.
      const fair = playAll(start, (one) => (one.a ?? 0) < (one.b ?? 0));
      const final = [...play(fair).values()].at(-1);
      expect([final?.a, final?.b].sort()).toEqual([1, 2]);
      expect(champion(fair, play(fair))).toBe(1);
    }
  });

  it("plays for the third place among those who lost a semi-final", () => {
    const done = playAll(cup("single", 8, { third: true }), (one) => (one.a ?? 0) < (one.b ?? 0));
    const third = play(done).get("T1-1");
    expect([third?.a, third?.b].sort()).toEqual([3, 4]);
    expect(champion(done, play(done))).toBe(1);
    // With three teams only one loses a semi-final: nothing to play for.
    expect(matchesOf(cup("single", 3, { third: true })).some((match) => match.side === "T")).toBe(
      false,
    );
  });

  it("moves the winner on, and forgets results that no longer fit", () => {
    const four = playAll(cup("single", 4), (one) => (one.a ?? 0) < (one.b ?? 0));
    expect(four.results).toHaveLength(3);
    const changed = setResult(four, { match: "W1-1", a: 1, b: 4, x: 0, y: 1, winner: null });
    expect(changed.results.map((result) => result.match).sort()).toEqual(["W1-1", "W1-2"]);
    expect(play(changed).get("W2-1")).toMatchObject({ a: 4, b: 2, winner: null });
    // A level score needs a word; a result between others is not taken.
    const level = setResult(cup("single", 2), {
      match: "W1-1",
      a: 1,
      b: 2,
      x: 1,
      y: 1,
      winner: null,
    });
    expect(champion(level, play(level))).toBeNull();
    const said = setResult(level, { match: "W1-1", a: 1, b: 2, x: 1, y: 1, winner: 2 });
    expect(champion(said, play(said))).toBe(2);
    expect(
      setResult(level, { match: "W1-1", a: 2, b: 1, x: 1, y: 0, winner: null }).results,
    ).toEqual([]);
  });
});

describe("double elimination", () => {
  it("sends everyone home after two defeats, for every number from 3 to 32", () => {
    for (let count = 3; count <= 32; count++)
      for (const seed of [1, 2, 3]) {
        const random = dice(seed * 100 + count);
        const done = playAll(cup("double", count), () => random() % 2 === 0);
        const winner = champion(done, play(done));
        expect(winner).not.toBeNull();
        for (const [team, lost] of defeats(done))
          if (team === winner) expect(lost).toBeLessThan(2);
          else expect(lost).toBe(2);
        const real = [...play(done).values()].filter((one) => !one.idle).length;
        expect(real).toBeGreaterThanOrEqual(2 * count - 2);
        expect(real).toBeLessThanOrEqual(2 * count - 1);
      }
  });

  it("does not let two teams meet again in the losers' side as soon as they lost", () => {
    for (const count of [8, 16, 32]) {
      const random = dice(count);
      const done = playAll(cup("double", count), () => random() % 2 === 0);
      const played = [...play(done).values()];
      const first = new Set(
        played
          .filter((one) => one.match.side === "W" && one.match.round <= 2)
          .map((one) => [one.a, one.b].sort().join()),
      );
      for (const one of played.filter((each) => each.match.side === "L" && each.match.round <= 2))
        expect(first.has([one.a, one.b].sort().join())).toBe(false);
    }
  });

  it("plays the second final only when the first was won from the losers' side", () => {
    const upTo = playAll(cup("double", 4), () => true);
    expect(play(upTo).get("F2-1")?.idle).toBe(true);
    const turned = playAll(cup("double", 4), (one) => one.match.side !== "F");
    const second = play(turned).get("F2-1");
    expect(second?.idle).toBe(false);
    expect(champion(turned, play(turned))).toBe(second?.b);
    const once = playAll(cup("double", 4, { reset: false }), (one) => one.match.side !== "F");
    expect(play(once).has("F2-1")).toBe(false);
    expect(champion(once, play(once))).toBe(play(once).get("F1-1")?.b);
  });
});

describe("the round robin", () => {
  it("lets every pair meet exactly once, or twice, for 2 to 20 teams", () => {
    for (let count = 2; count <= 20; count++)
      for (const twice of [false, true]) {
        const matches = matchesOf(cup("league", count, { twice }));
        const pairs = new Map<string, number>();
        const rounds = new Map<number, number[]>();
        for (const { a, b, round } of matches) {
          if (!a || !b || !("team" in a) || !("team" in b)) throw new Error();
          // In the second half each pair is the other way round.
          const key = twice
            ? `${a.team}-${b.team}`
            : [a.team, b.team].sort((x, y) => x - y).join("-");
          pairs.set(key, (pairs.get(key) ?? 0) + 1);
          rounds.set(round, [...(rounds.get(round) ?? []), a.team, b.team]);
        }
        expect(pairs.size).toBe((count * (count - 1)) / (twice ? 1 : 2));
        expect([...pairs.values()].every((times) => times === 1)).toBe(true);
        for (const teams of rounds.values()) expect(new Set(teams).size).toBe(teams.length);
        expect(rounds.size).toBe((count % 2 === 0 ? count - 1 : count) * (twice ? 2 : 1));
      }
  });

  it("keeps a table by points, difference, goals, and the match between two level teams", () => {
    const scores = (
      rows: [a: number, b: number, x: number, y: number][],
      change: Partial<Tournament> = {},
    ) => {
      let league = cup("league", 4, change);
      for (const [one, two, x, y] of rows) {
        const match = [...play(league).values()].find(
          (each) => [each.a, each.b].sort().join() === [one, two].sort().join(),
        );
        if (!match || match.a === null || match.b === null) throw new Error();
        const turned = match.a !== one;
        league = setResult(league, {
          match: match.match.id,
          a: match.a,
          b: match.b,
          x: turned ? y : x,
          y: turned ? x : y,
          winner: null,
        });
      }
      return standings(league, play(league));
    };
    const table = scores([
      [1, 2, 2, 0],
      [3, 4, 1, 1],
      [1, 3, 0, 1],
    ]);
    expect(table.map((row) => [row.team, row.rank, row.points, row.played])).toEqual([
      [3, 1, 4, 2],
      [1, 2, 3, 2],
      [4, 3, 1, 1],
      [2, 4, 0, 1],
    ]);
    expect(scores([[1, 2, 1, 1]], { points: { win: 2, draw: 1 } })[0]).toMatchObject({
      points: 1,
      drawn: 1,
    });
    // 1 and 2 end level in everything, and 2 beat 1.
    const level = scores([
      [2, 1, 1, 0],
      [1, 3, 1, 0],
      [4, 2, 1, 0],
      [3, 4, 0, 0],
    ]);
    expect(level.filter((row) => row.team <= 2).map((row) => [row.team, row.rank])).toEqual([
      [2, 2],
      [1, 3],
    ]);
    // Nobody has played: all share the first place.
    expect(scores([]).map((row) => row.rank)).toEqual([1, 1, 1, 1]);
  });

  it("has a winner once everything is played", () => {
    const start = cup("league", 5);
    expect(champion(start, play(start))).toBeNull();
    const done = playAll(start, (one) => (one.a ?? 0) < (one.b ?? 0));
    expect(champion(done, play(done))).toBe(1);
  });
});

describe("saved tournaments", () => {
  const open = (work: unknown) => unpackWork(packWork("t", 1, work), "t", 1, readTournament);
  it("come back as they were, and are refused when they make no sense", () => {
    const done = playAll(cup("double", 6), (one) => (one.a ?? 0) < (one.b ?? 0));
    expect(open(done)).toEqual({ ok: true, work: done });
    const [first] = done.results;
    for (const wrong of [
      { ...done, kind: "swiss" },
      { ...done, results: [{ ...first, a: 99 }] },
      { ...done, results: [{ ...first, winner: 6, a: 1, b: 2 }] },
      { ...done, results: [{ ...first, x: -1 }] },
      { ...done, points: { win: 3 } },
    ])
      expect(open(wrong).ok).toBe(false);
  });
});

describe("the drawing", () => {
  it("never lets two matches touch, or a line run through one, at any size", () => {
    const starts = [
      ...Array.from({ length: 63 }, (_, i) => cup("single", i + 2, { third: i % 2 === 0 })),
      ...Array.from({ length: 30 }, (_, i) => cup("double", i + 3)),
      ...Array.from({ length: 19 }, (_, i) => cup("league", i + 2, { twice: i % 2 === 0 })),
    ];
    for (const start of starts) {
      const { page, matches } = drawTournament({ ...start, heading: "Cup" }, env());
      const name = `${start.kind} ${start.teams.length}`;
      expect(matches, name).toHaveLength(matchesOf(start).length);
      const sorted = [...matches].sort((a, b) => a.x - b.x);
      sorted.forEach((a, index) => {
        expect(a.x + a.width).toBeLessThanOrEqual(page.width);
        expect(a.y + a.height).toBeLessThanOrEqual(page.height);
        for (const b of sorted.slice(index + 1)) {
          if (b.x >= a.x + a.width) break;
          const apart = a.y + a.height <= b.y || b.y + b.height <= a.y;
          expect(apart, `${name}: ${a.id} ${b.id}`).toBe(true);
        }
      });
      if (start.kind === "league") continue;
      for (const mark of page.marks) {
        // The lines of the tree; those inside a match are paler.
        if (mark.kind !== "line" || mark.color !== "6B7280") continue;
        const hit = matches.find(
          (box) =>
            Math.min(mark.x1, mark.x2) < box.x + box.width - 2 &&
            Math.max(mark.x1, mark.x2) > box.x + 2 &&
            Math.min(mark.y1, mark.y2) < box.y + box.height - 1 &&
            Math.max(mark.y1, mark.y2) > box.y + 1,
        );
        expect(hit?.id, name).toBeUndefined();
      }
    }
  });

  it("shows scores, the winner, and who is expected", () => {
    const words = (tournament: Tournament) =>
      drawTournament(tournament, env()).page.marks.flatMap((mark) =>
        mark.kind === "text" ? [mark.text] : [],
      );
    const start = cup("single", 4);
    expect(words(start)).toEqual(
      expect.arrayContaining(["Semi-finals", "Final", "Winner of 1", "Winner of 2"]),
    );
    const one = setResult(start, { match: "W1-1", a: 1, b: 4, x: 31, y: 7, winner: null });
    expect(words(one)).toEqual(expect.arrayContaining(["31", "7"]));
    expect(words(one)).not.toContain("Winner of 1");
    const walkover = setResult(start, { match: "W1-1", a: 1, b: 4, x: null, y: null, winner: 4 });
    expect(words(walkover)).toContain("W");
  });
});
