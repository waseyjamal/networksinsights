// A quiz as data, and one game of it. The quiz (questions, teams, scores) is what the browser keeps;
// the game (which question is on, who buzzed) lives in the page. What the audience sees is made here
// too, and an answer is left out of it until it is shown to everyone. Pure: the time is handed in.

export const ROWS = 5;

export const LIMITS = {
  title: 60,
  categories: 6,
  category: 40,
  question: 300,
  answer: 200,
  points: 100_000,
  teams: 8,
  team: 24,
  score: 100_000_000,
} as const;

export interface Clue {
  question: string;
  answer: string;
}

export interface Category {
  name: string;
  /** One for each row of points. */
  clues: Clue[];
}

export interface Team {
  name: string;
  /** The key that buzzes, in lower case. */
  key: string;
  score: number;
}

export const BUZZERS = {
  off: "No buzzers",
  now: "Open as soon as the question shows",
  press: "Open when I press the button",
} as const;
export type Buzzer = keyof typeof BUZZERS;

export const SECONDS = [0, 5, 10, 15, 20, 30, 45, 60, 90, 120] as const;

export interface Quiz {
  title: string;
  /** What each row is worth, from the top. */
  points: number[];
  categories: Category[];
  /** The last question, which teams bet on. */
  final: { category: string } & Clue;
  teams: Team[];
  /** The places that were played: category × ROWS + row. */
  used: number[];
  buzzer: Buzzer;
  /** Time for a question; 0 for none. */
  seconds: number;
  /** A wrong answer costs the points. */
  minus: boolean;
}

/** Keys far apart on a keyboard, so hands do not meet. */
const KEYS = ["a", "l", "q", "p", "z", "m", "1", "0"] as const;
export const TEAM_COLORS = [
  "#1d4ed8",
  "#b91c1c",
  "#15803d",
  "#7e22ce",
  "#b45309",
  "#0e7490",
  "#be185d",
  "#3f3f46",
] as const;

const noClue = (): Clue => ({ question: "", answer: "" });
export const newCategory = (name = ""): Category => ({
  name,
  clues: Array.from({ length: ROWS }, noClue),
});

export const emptyQuiz = (): Quiz => ({
  title: "",
  points: [100, 200, 300, 400, 500],
  categories: Array.from({ length: 5 }, () => newCategory()),
  final: { category: "", ...noClue() },
  teams: [
    { name: "Team 1", key: KEYS[0], score: 0 },
    { name: "Team 2", key: KEYS[1], score: 0 },
  ],
  used: [],
  buzzer: "press",
  seconds: 15,
  minus: false,
});

const sample = (name: string, ...pairs: [string, string][]): Category => ({
  name,
  clues: pairs.map(([question, answer]) => ({ question, answer })),
});

/** A short quiz to try the board with. */
export const exampleQuiz = (before: Quiz): Quiz => ({
  ...before,
  title: "Example quiz",
  points: [100, 200, 300, 400, 500],
  categories: [
    sample(
      "Capitals",
      ["What is the capital of France?", "Paris"],
      ["What is the capital of Japan?", "Tokyo"],
      ["What is the capital of Canada?", "Ottawa"],
      ["What is the capital of Australia?", "Canberra"],
      ["What is the capital of Kazakhstan?", "Astana"],
    ),
    sample(
      "Numbers",
      ["How many sides does a hexagon have?", "Six"],
      ["What is the only even prime number?", "Two"],
      ["What is the square root of 144?", "Twelve"],
      ["How many degrees do the angles of a triangle add up to?", "180"],
      ["What is two to the tenth power?", "1,024"],
    ),
    sample(
      "Science",
      ["Which planet is closest to the Sun?", "Mercury"],
      ["What is the chemical symbol of gold?", "Au"],
      ["What gas do plants take from the air to make sugar?", "Carbon dioxide"],
      ["Which part of a cell holds most of its DNA?", "The nucleus"],
      ["What is the unit of electrical resistance?", "The ohm"],
    ),
  ],
  final: {
    category: "Oceans",
    question: "Which is the largest ocean on Earth?",
    answer: "The Pacific Ocean",
  },
  used: [],
});

export const placeOf = (category: number, row: number): number => category * ROWS + row;
export const clueAt = (quiz: Quiz, place: number): Clue =>
  quiz.categories[Math.floor(place / ROWS)]?.clues[place % ROWS] ?? noClue();
export const pointsAt = (quiz: Quiz, place: number): number => quiz.points[place % ROWS] ?? 0;
export const isFilled = (clue: Clue): boolean => clue.question.trim() !== "";
export const hasFinal = (quiz: Quiz): boolean => isFilled(quiz.final);

/** How many questions the quiz has, and how many are still to be played. */
export function countClues(quiz: Quiz): { all: number; left: number } {
  let all = 0;
  let left = 0;
  quiz.categories.forEach((category, index) => {
    category.clues.forEach((clue, row) => {
      if (!isFilled(clue)) return;
      all += 1;
      if (!quiz.used.includes(placeOf(index, row))) left += 1;
    });
  });
  return { all, left };
}

export const setClue = (quiz: Quiz, place: number, change: Partial<Clue>): Quiz => ({
  ...quiz,
  categories: quiz.categories.map((category, index) =>
    index === Math.floor(place / ROWS)
      ? {
          ...category,
          clues: category.clues.map((clue, row) =>
            row === place % ROWS ? { ...clue, ...change } : clue,
          ),
        }
      : category,
  ),
});

export const nameCategory = (quiz: Quiz, index: number, name: string): Quiz => ({
  ...quiz,
  categories: quiz.categories.map((category, one) =>
    one === index ? { ...category, name } : category,
  ),
});

/** More or fewer categories. What was played of a category that goes is forgotten with it. */
export const countCategories = (quiz: Quiz, count: number): Quiz => ({
  ...quiz,
  categories: Array.from({ length: count }, (_, index) => quiz.categories[index] ?? newCategory()),
  used: quiz.used.filter((place) => place < count * ROWS),
});

/** More or fewer teams, each new one with a key nobody has. */
export function countTeams(quiz: Quiz, count: number): Quiz {
  const teams = quiz.teams.slice(0, count);
  while (teams.length < count) {
    const key = KEYS.find((one) => !teams.some((team) => team.key === one)) ?? "";
    teams.push({ name: `Team ${teams.length + 1}`, key, score: 0 });
  }
  return { ...quiz, teams };
}

export const setTeam = (quiz: Quiz, index: number, change: Partial<Team>): Quiz => ({
  ...quiz,
  teams: quiz.teams.map((team, one) => (one === index ? { ...team, ...change } : team)),
});

/** Two teams with one key, or a team without one: the teams it is about. */
export function keyProblems(quiz: Quiz): string[] {
  return quiz.teams
    .filter(
      (team, index) =>
        team.key === "" || quiz.teams.some((other, one) => one !== index && other.key === team.key),
    )
    .map((team) => team.name);
}

const addScore = (quiz: Quiz, index: number, by: number): Quiz => {
  const score = (quiz.teams[index]?.score ?? 0) + by;
  return setTeam(quiz, index, {
    score: Math.max(-LIMITS.score, Math.min(LIMITS.score, score)),
  });
};

export { addScore };

/** The same questions and teams, from the start. */
export const newGame = (quiz: Quiz): Quiz => ({
  ...quiz,
  used: [],
  teams: quiz.teams.map((team) => ({ ...team, score: 0 })),
});

// ---- One game -----------------------------------------------------------------------------------

export interface Game {
  stage: "board" | "clue" | "bets" | "final" | "end";
  /** The place that is on. */
  place: number;
  answer: boolean;
  /** Buzzers can be pressed. */
  open: boolean;
  /** The team that buzzed first. */
  buzzed: number | null;
  /** The teams that answered this one wrong. */
  out: number[];
  /** When the time for the question began; null while it stands. */
  startedAt: number | null;
  /** The last question: what each team bets, and whether it was right. */
  bets: number[];
  right: (boolean | null)[];
}

export const newRound = (): Game => ({
  stage: "board",
  place: 0,
  answer: false,
  open: false,
  buzzed: null,
  out: [],
  startedAt: null,
  bets: [],
  right: [],
});

/** The seconds left, rounded up; null while no time runs. */
export function secondsLeft(quiz: Pick<Quiz, "seconds">, game: Game, now: number): number | null {
  if (quiz.seconds === 0 || game.startedAt === null) return null;
  return Math.max(0, Math.ceil(quiz.seconds - (now - game.startedAt) / 1000));
}

export const endsAt = (quiz: Pick<Quiz, "seconds">, game: Game): number | null =>
  quiz.seconds === 0 || game.startedAt === null ? null : game.startedAt + quiz.seconds * 1000;

export function openClue(quiz: Quiz, place: number, now: number): Game {
  const waits = quiz.buzzer === "press";
  return {
    ...newRound(),
    stage: "clue",
    place,
    open: quiz.buzzer === "now",
    startedAt: waits ? null : now,
  };
}

export const openBuzzers = (game: Game, now: number): Game =>
  game.stage === "clue" && !game.answer && game.buzzed === null
    ? { ...game, open: true, startedAt: now }
    : game;

/** A press of a buzzer. Only the first one counts, in time, from a team that may still answer. */
export function buzz(quiz: Quiz, game: Game, team: number, now: number): Game {
  if (!game.open || game.buzzed !== null || game.out.includes(team) || !quiz.teams[team])
    return game;
  if (secondsLeft(quiz, game, now) === 0) return game;
  return { ...game, open: false, buzzed: team, startedAt: null };
}

export const showAnswer = (game: Game): Game => ({
  ...game,
  answer: true,
  open: false,
  buzzed: null,
  startedAt: null,
});

/**
 * The host's word on the team that buzzed, or on `team` when there are no buzzers. Right: it gets the
 * points and everyone sees the answer. Wrong: the others may buzz.
 */
export function judge(
  quiz: Quiz,
  game: Game,
  team: number,
  right: boolean,
  now: number,
): { quiz: Quiz; game: Game } {
  const points = pointsAt(quiz, game.place);
  if (right) return { quiz: addScore(quiz, team, points), game: showAnswer(game) };
  const out = [...game.out, team];
  const others = out.length < quiz.teams.length;
  const again = quiz.buzzer !== "off" && others;
  return {
    quiz: quiz.minus ? addScore(quiz, team, -points) : quiz,
    game: {
      ...game,
      out,
      buzzed: null,
      open: again,
      startedAt: again ? now : quiz.buzzer === "off" ? game.startedAt : null,
    },
  };
}

/** Back to the board; the place has been played. */
export const closeClue = (quiz: Quiz, game: Game): { quiz: Quiz; game: Game } => ({
  quiz: quiz.used.includes(game.place) ? quiz : { ...quiz, used: [...quiz.used, game.place] },
  game: newRound(),
});

/** The most a team may bet: its score, or the largest number of the board when that is more. */
export const mostBet = (quiz: Quiz, team: number): number =>
  Math.max(quiz.teams[team]?.score ?? 0, ...quiz.points);

export const startBets = (quiz: Quiz): Game => ({
  ...newRound(),
  stage: "bets",
  bets: quiz.teams.map(() => 0),
  right: quiz.teams.map(() => null),
});

export const startFinal = (game: Game, now: number): Game => ({
  ...game,
  stage: "final",
  startedAt: now,
});

/** Pays out the bets and ends the quiz. */
export function finish(quiz: Quiz, game: Game): { quiz: Quiz; game: Game } {
  const paid = quiz.teams.reduce((next, _, index) => {
    const right = game.right[index];
    const bet = Math.min(game.bets[index] ?? 0, mostBet(quiz, index));
    return typeof right === "boolean" ? addScore(next, index, right ? bet : -bet) : next;
  }, quiz);
  return { quiz: paid, game: { ...newRound(), stage: "end" } };
}

export interface Standing {
  name: string;
  score: number;
  /** Two teams with one score have one rank. */
  rank: number;
}

export function standings(teams: readonly Pick<Team, "name" | "score">[]): Standing[] {
  return [...teams]
    .sort((a, b) => b.score - a.score)
    .map(({ name, score }) => ({
      name,
      score,
      rank: 1 + teams.filter((other) => other.score > score).length,
    }));
}

export function winnerText(teams: readonly Pick<Team, "name" | "score">[]): string {
  const first = standings(teams).filter((team) => team.rank === 1);
  if (first.length === 1) return `${first[0]?.name} wins`;
  const names = first.map((team) => team.name);
  return `A tie: ${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

// ---- What the audience sees ---------------------------------------------------------------------

export interface Shown {
  title: string;
  points: number[];
  categories: { name: string; tiles: ("open" | "used" | "empty")[] }[];
  teams: { name: string; key: string; score: number }[];
  game: Game;
  buzzer: Buzzer;
  seconds: number;
  /** The words of the question that is on. */
  heading: string;
  question: string;
  /** Empty until everyone may see it. */
  answer: string;
}

export function shownOf(quiz: Quiz, game: Game): Shown {
  const last = game.stage === "bets" || game.stage === "final";
  const clue = last ? quiz.final : clueAt(quiz, game.place);
  const category = quiz.categories[Math.floor(game.place / ROWS)]?.name ?? "";
  const words = game.stage === "clue" || game.stage === "final";
  const heading = last
    ? quiz.final.category
    : game.stage === "clue"
      ? [category, pointsAt(quiz, game.place).toLocaleString("en")].filter(Boolean).join(" · ")
      : "";
  return {
    title: quiz.title,
    points: quiz.points,
    categories: quiz.categories.map(({ name, clues }, index) => ({
      name,
      tiles: clues.map((one, row) =>
        !isFilled(one) ? "empty" : quiz.used.includes(placeOf(index, row)) ? "used" : "open",
      ),
    })),
    teams: quiz.teams.map(({ name, key, score }) => ({ name, key, score })),
    // The bets stay with the host until they are paid.
    game: { ...game, bets: [], right: [] },
    buzzer: quiz.buzzer,
    seconds: quiz.seconds,
    heading,
    question: words ? clue.question : "",
    answer: words && game.answer ? clue.answer : "",
  };
}
