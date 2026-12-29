// Questions from a list: an Excel or CSV file, or cells pasted from a spreadsheet. The columns are found
// by their names, or taken in the order category, points, question, answer. Pure.

import { type Category, isFilled, LIMITS, newCategory, type Quiz, ROWS } from "./quiz";

type Column = "category" | "points" | "question" | "answer";

const NAMES: Record<Column, RegExp> = {
  category: /^(?:category|topic|subject|theme|round|श्रेणी|विषय)$/i,
  points: /^(?:points?|value|score|marks?|worth|अंक)$/i,
  question: /^(?:questions?|clue|प्रश्न|सवाल)$/i,
  answer: /^(?:answers?|solution|response|उत्तर|जवाब)$/i,
};
const COLUMNS = Object.keys(NAMES) as Column[];

export const isColumn = (cell: string): boolean =>
  COLUMNS.some((column) => NAMES[column].test(cell.trim()));

/** Where each column is. Without names, three columns are a list without points. */
function columnsOf(names: readonly string[], width: number): Record<Column, number> {
  const at = (column: Column) => names.findIndex((name) => NAMES[column].test(name.trim()));
  const named = {
    category: at("category"),
    points: at("points"),
    question: at("question"),
    answer: at("answer"),
  };
  if (named.question >= 0) return named;
  if (width >= 4) return { category: 0, points: 1, question: 2, answer: 3 };
  if (width === 3) return { category: 0, points: -1, question: 1, answer: 2 };
  return { category: -1, points: -1, question: 0, answer: 1 };
}

const asPoints = (text: string): number | null => {
  const value = Number(text.replace(/[,\s]/g, ""));
  return text.trim() !== "" && Number.isInteger(value) && value > 0 && value <= LIMITS.points
    ? value
    : null;
};

export interface Loaded {
  quiz: Quiz;
  /** How many questions were taken. */
  count: number;
  /** What was left out, and why. */
  problems: string[];
}

/** A quiz with the questions of the list, and the teams and rules of the quiz before. */
export function questionsFrom(
  rows: readonly (readonly string[])[],
  names: readonly string[],
  before: Quiz,
): Loaded {
  const width = Math.max(0, ...rows.map((row) => row.length));
  const at = columnsOf(names, width);
  const cell = (row: readonly string[], column: Column) => (row[at[column]] ?? "").trim();
  const problems: string[] = [];
  const values = new Set<number>();
  for (const row of rows) {
    const value = asPoints(cell(row, "points"));
    if (value !== null && cell(row, "question") !== "") values.add(value);
  }
  // Five numbers or fewer are the rows of the board; with more, the questions fill the rows in order.
  const listed = [...values].sort((a, b) => a - b);
  const fits = listed.length > 0 && listed.length <= ROWS;
  const step = listed.length > 1 ? (listed.at(-1) ?? 0) - (listed.at(-2) ?? 0) : (listed[0] ?? 100);
  while (fits && listed.length < ROWS) listed.push((listed.at(-1) ?? 0) + step);
  const points = fits ? listed.map((value) => Math.min(value, LIMITS.points)) : before.points;

  const categories: Category[] = [];
  let count = 0;
  let long = 0;
  let noAnswer = 0;
  const full = new Set<string>();
  let tooMany = 0;
  for (const row of rows) {
    const question = cell(row, "question");
    if (question === "") continue;
    const answer = cell(row, "answer");
    if (question.length > LIMITS.question || answer.length > LIMITS.answer) {
      long += 1;
      continue;
    }
    const name = cell(row, "category").slice(0, LIMITS.category);
    let category = categories.find((one) => one.name.toLowerCase() === name.toLowerCase());
    if (!category) {
      if (categories.length >= LIMITS.categories) {
        tooMany += 1;
        continue;
      }
      category = newCategory(name);
      categories.push(category);
    }
    const value = asPoints(cell(row, "points"));
    const wanted = fits && value !== null ? points.indexOf(value) : -1;
    const taken = category.clues[wanted];
    const free =
      taken && !isFilled(taken) ? wanted : category.clues.findIndex((clue) => !isFilled(clue));
    if (free < 0) {
      full.add(name || "the first category");
      continue;
    }
    category.clues[free] = { question, answer };
    if (answer === "") noAnswer += 1;
    count += 1;
  }
  const questions = (many: number) => `${many} ${many === 1 ? "question" : "questions"}`;
  if (long > 0)
    problems.push(
      `${questions(long)} left out: a question has at most ${LIMITS.question} characters, an answer ${LIMITS.answer}.`,
    );
  if (tooMany > 0)
    problems.push(
      `${questions(tooMany)} left out: a board has at most ${LIMITS.categories} categories.`,
    );
  if (full.size > 0)
    problems.push(
      `Only ${ROWS} questions fit in a category. There were more in: ${[...full].join(", ")}.`,
    );
  if (noAnswer > 0) problems.push(`${questions(noAnswer)} came without an answer.`);
  return {
    quiz: count === 0 ? before : { ...before, points, categories, used: [] },
    count,
    problems,
  };
}
