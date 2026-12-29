// Pure logic of "Quiz Board with Scores and Buzzer": the quiz and its game (quiz.ts), questions from a
// list (questions.ts), and reading a quiz back from what the browser kept or from a file. No DOM, no
// network and no top-level statements (docs/tool-contract.md).

import type { ListSheet } from "@networksinsights/tool-sdk/lists";
import {
  asFlag,
  asList,
  asOneOf,
  asRecord,
  asText,
  asWhole,
  BadWork,
} from "@networksinsights/tool-sdk/saved-work";
import {
  BUZZERS,
  type Buzzer,
  type Category,
  type Clue,
  emptyQuiz,
  LIMITS,
  type Quiz,
  ROWS,
  type Team,
} from "./quiz";

export * from "./questions";
export * from "./quiz";

/** What the tool accepts. Keep it in step with `input` in tool.config.ts. */
export interface Input {
  title: string;
  categories: { name: string; clues: { question: string; answer: string }[] }[];
  teams: { name: string }[];
}

/** The worker opens a list of questions. */
export interface Job {
  file: File;
}
export interface JobResult {
  sheets: ListSheet[];
}

export const VERSION = 1;

const readClue = (value: unknown): Clue => {
  const clue = asRecord<Clue>(value);
  return {
    question: asText(clue.question, LIMITS.question),
    answer: asText(clue.answer, LIMITS.answer),
  };
};

/** A list with exactly this many things in it. */
function asExactly<T>(value: unknown, count: number, each: (item: unknown) => T): T[] {
  const list = asList(value, count, each);
  if (list.length !== count) throw new BadWork();
  return list;
}

/** A quiz, field by field; anything wrong refuses it whole. */
export function readQuiz(data: unknown): Quiz {
  const quiz = asRecord<Quiz>(data);
  const final = asRecord<Quiz["final"]>(quiz.final);
  const categories = asList(quiz.categories, LIMITS.categories, (value) => {
    const category = asRecord<Category>(value);
    return {
      name: asText(category.name, LIMITS.category),
      clues: asExactly(category.clues, ROWS, readClue),
    };
  });
  const teams = asList(quiz.teams, LIMITS.teams, (value) => {
    const team = asRecord<Team>(value);
    return {
      name: asText(team.name, LIMITS.team),
      key: asText(team.key, 2),
      score: asWhole(team.score, -LIMITS.score, LIMITS.score),
    };
  });
  if (categories.length === 0 || teams.length < 2) throw new BadWork();
  return {
    title: asText(quiz.title, LIMITS.title),
    points: asExactly(quiz.points, ROWS, (value) => asWhole(value, 1, LIMITS.points)),
    categories,
    final: { category: asText(final.category, LIMITS.category), ...readClue(quiz.final) },
    teams,
    used: [
      ...new Set(
        asList(quiz.used, categories.length * ROWS, (value) =>
          asWhole(value, 0, categories.length * ROWS - 1),
        ),
      ),
    ],
    buzzer: asOneOf(quiz.buzzer, Object.keys(BUZZERS) as Buzzer[]),
    seconds: asWhole(quiz.seconds, 0, 600),
    minus: asFlag(quiz.minus),
  };
}

export { emptyQuiz };
