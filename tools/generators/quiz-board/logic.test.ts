import { packWork, unpackWork } from "@networksinsights/tool-sdk/saved-work";
import { describe, expect, it } from "vitest";
import {
  buzz,
  closeClue,
  countCategories,
  countClues,
  countTeams,
  emptyQuiz,
  endsAt,
  exampleQuiz,
  finish,
  judge,
  keyProblems,
  mostBet,
  newGame,
  openBuzzers,
  openClue,
  placeOf,
  type Quiz,
  questionsFrom,
  ROWS,
  readQuiz,
  secondsLeft,
  setTeam,
  showAnswer,
  shownOf,
  standings,
  startBets,
  startFinal,
  VERSION,
  winnerText,
} from "./logic";

const T = 1_800_000_000_000;
const quiz = (change: Partial<Quiz> = {}): Quiz => ({ ...exampleQuiz(emptyQuiz()), ...change });
const scores = (one: Quiz) => one.teams.map((team) => team.score);

describe("a question", () => {
  it("opens the buzzers when the host says so, and only the first press counts", () => {
    const one = quiz();
    let game = openClue(one, placeOf(0, 1), T);
    expect([game.open, game.startedAt]).toEqual([false, null]);
    expect(buzz(one, game, 0, T)).toBe(game);
    game = openBuzzers(game, T + 3000);
    expect(secondsLeft(one, game, T + 3001)).toBe(15);
    expect(endsAt(one, game)).toBe(T + 18_000);
    game = buzz(one, game, 1, T + 4000);
    expect([game.buzzed, game.open, game.startedAt]).toEqual([1, false, null]);
    expect(buzz(one, game, 0, T + 4001)).toBe(game);
  });

  it("gives the points for a right answer, and lets the others try after a wrong one", () => {
    const one = quiz({ minus: true, buzzer: "now" });
    let game = buzz(one, openClue(one, placeOf(1, 2), T), 0, T);
    const wrong = judge(one, game, 0, false, T + 5000);
    expect(scores(wrong.quiz)).toEqual([-300, 0]);
    expect([wrong.game.open, wrong.game.out, wrong.game.startedAt]).toEqual([true, [0], T + 5000]);
    // The team that was wrong is out of this question.
    expect(buzz(wrong.quiz, wrong.game, 0, T + 5001)).toBe(wrong.game);
    game = buzz(wrong.quiz, wrong.game, 1, T + 6000);
    const right = judge(wrong.quiz, game, 1, true, T + 7000);
    expect(scores(right.quiz)).toEqual([-300, 300]);
    expect([right.game.answer, right.game.open]).toEqual([true, false]);
    const closed = closeClue(right.quiz, right.game);
    expect(closed.quiz.used).toEqual([placeOf(1, 2)]);
    expect(closed.game.stage).toBe("board");
    expect(countClues(closed.quiz)).toEqual({ all: 15, left: 14 });
  });

  it("closes the buzzers when nobody is left or the time is up", () => {
    const one = quiz({ buzzer: "now", seconds: 10 });
    const game = openClue(one, 0, T);
    expect(secondsLeft(one, game, T + 10_000)).toBe(0);
    expect(buzz(one, game, 0, T + 10_000)).toBe(game);
    const first = judge(one, buzz(one, game, 0, T), 0, false, T);
    const both = judge(first.quiz, buzz(first.quiz, first.game, 1, T), 1, false, T);
    expect([both.game.open, both.game.startedAt]).toEqual([false, null]);
    // Without a cost for wrong answers nothing is lost.
    expect(scores(both.quiz)).toEqual([0, 0]);
    expect(secondsLeft({ seconds: 0 }, game, T)).toBeNull();
  });
});

describe("what the audience is sent", () => {
  it("has no answer until it is shown to everyone", () => {
    const one = quiz();
    const game = openClue(one, placeOf(0, 3), T);
    const hidden = shownOf(one, game);
    expect(hidden.question).toBe("What is the capital of Australia?");
    expect(hidden.heading).toBe("Capitals · 400");
    expect(JSON.stringify(hidden)).not.toContain("Canberra");
    expect(shownOf(one, showAnswer(game)).answer).toBe("Canberra");
    // On the board no question is sent either.
    expect(JSON.stringify(shownOf(one, closeClue(one, game).game))).not.toContain("capital of");
  });

  it("has neither the last question nor the bets while teams are betting", () => {
    const one = quiz();
    const bets = { ...startBets(one), bets: [450, 20] };
    const seen = shownOf(one, bets);
    expect(seen.heading).toBe("Oceans");
    expect(JSON.stringify(seen)).not.toMatch(/largest ocean|Pacific|450/);
    expect(shownOf(one, startFinal(bets, T)).question).toContain("largest ocean");
  });

  it("marks what was played and what has no question", () => {
    const one = countCategories(quiz({ used: [placeOf(0, 0)] }), 4);
    const { categories } = shownOf(one, closeClue(one, openClue(one, 1, T)).game);
    expect(categories[0]?.tiles).toEqual(["used", "open", "open", "open", "open"]);
    expect(categories[3]?.tiles).toEqual(["empty", "empty", "empty", "empty", "empty"]);
  });
});

describe("the last question and the end", () => {
  it("pays the bets, never more than a team may bet", () => {
    const one = setTeam(setTeam(quiz(), 0, { score: 900 }), 1, { score: 200 });
    expect([mostBet(one, 0), mostBet(one, 1)]).toEqual([900, 500]);
    const game = { ...startBets(one), bets: [900, 9999], right: [false, true] };
    const done = finish(one, game);
    expect(scores(done.quiz)).toEqual([0, 700]);
    expect(done.game.stage).toBe("end");
    expect(winnerText(done.quiz.teams)).toBe("Team 2 wins");
    // A team without a verdict keeps its score.
    expect(scores(finish(one, startBets(one)).quiz)).toEqual([900, 200]);
  });

  it("gives equal scores one rank", () => {
    const teams = [
      { name: "A", score: 5 },
      { name: "B", score: 9 },
      { name: "C", score: 9 },
    ];
    expect(standings(teams).map((team) => [team.name, team.rank])).toEqual([
      ["B", 1],
      ["C", 1],
      ["A", 3],
    ]);
    expect(winnerText(teams)).toBe("A tie: B and C");
    expect(scores(newGame(setTeam(quiz(), 0, { score: 5 })))).toEqual([0, 0]);
  });
});

describe("teams", () => {
  it("each have a key of their own, and a clash is named", () => {
    const eight = countTeams(quiz(), 8);
    expect(new Set(eight.teams.map((team) => team.key)).size).toBe(8);
    expect(keyProblems(eight)).toEqual([]);
    expect(keyProblems(setTeam(eight, 1, { key: "a" }))).toEqual(["Team 1", "Team 2"]);
    expect(keyProblems(setTeam(eight, 2, { key: "" }))).toEqual(["Team 3"]);
    // A team that leaves gives its key back.
    expect(countTeams(countTeams(eight, 2), 3).teams[2]?.key).toBe("q");
  });
});

describe("questions from a list", () => {
  it("go where their points say, by the names of the columns", () => {
    const {
      quiz: made,
      count,
      problems,
    } = questionsFrom(
      [
        ["Paris", "France?", "20", "Capitals"],
        ["Rome", "Italy?", "10", "capitals"],
        ["Oxygen", "O?", "30", "Science"],
      ],
      ["Answer", "Question", "Points", "Category"],
      quiz({ used: [3] }),
    );
    expect([count, problems]).toEqual([3, []]);
    expect(made.points).toEqual([10, 20, 30, 40, 50]);
    expect(made.categories.map((one) => one.name)).toEqual(["Capitals", "Science"]);
    expect(made.categories[0]?.clues[0]).toEqual({ question: "Italy?", answer: "Rome" });
    expect(made.categories[1]?.clues[2]?.answer).toBe("Oxygen");
    expect(made.used).toEqual([]);
  });

  it("fill the rows in order without points", () => {
    const names = ["Column A", "Column B", "Column C"];
    const { quiz: made } = questionsFrom(
      [
        ["Art", "Q1", "A1"],
        ["Art", "Q2", "A2"],
      ],
      names,
      quiz(),
    );
    expect(made.categories[0]?.clues.map((clue) => clue.answer)).toEqual(["A1", "A2", "", "", ""]);
    expect(made.points).toEqual([100, 200, 300, 400, 500]);
  });

  it("say what was left out", () => {
    const names = ["Category", "Points", "Question", "Answer"];
    const rows = [
      ...Array.from({ length: 6 }, (_, i) => ["One", "100", `Q${i}`, "A"]),
      ...["b", "c", "d", "e", "f", "g"].map((name) => [name, "200", "Q", ""]),
      ["One", "100", "x".repeat(301), "A"],
      ["", "", "", ""],
    ];
    const { count, problems } = questionsFrom(rows, names, quiz());
    expect(count).toBe(10);
    expect(problems.join(" ")).toMatch(
      /1 question left out: a question has at most 300.*1 question left out: a board has at most 6.*more in: One.*5 questions came without/,
    );
    const nothing = questionsFrom([["", "", ""]], names, quiz());
    expect([nothing.count, nothing.quiz.title]).toEqual([0, "Example quiz"]);
  });
});

describe("a kept quiz", () => {
  it("comes back the same", () => {
    const one = countTeams(quiz({ used: [1, 7], title: "प्रश्नोत्तरी" }), 3);
    const text = packWork("quiz-board", VERSION, one);
    expect(unpackWork(text, "quiz-board", VERSION, readQuiz)).toEqual({ ok: true, work: one });
  });

  it("is refused whole when anything in it is wrong", () => {
    const good = quiz();
    const wrong: unknown[] = [
      { ...good, categories: [] },
      { ...good, categories: [{ name: "x", clues: [] }] },
      { ...good, teams: good.teams.slice(1) },
      { ...good, used: [15] },
      { ...good, points: [1, 2, 3] },
      { ...good, buzzer: "loud" },
      { ...good, final: null },
    ];
    for (const data of wrong) expect(() => readQuiz(data)).toThrow();
    expect(good.categories.every((category) => category.clues.length === ROWS)).toBe(true);
  });
});
