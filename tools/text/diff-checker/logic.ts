// Pure logic of "Text Diff Checker": no DOM, no network, no top-level statements, and imports only
// from zod, the SDK or this folder (docs/tool-contract.md, "logic.ts: what pure means").
//
// The texts are split into lines and compared with the SDK's sequence matcher (Myers' O(ND)
// difference algorithm, `@networksinsights/tool-sdk/diff`, ADR 0090). The comparison is a
// generator that pauses every so often, so a caller can keep the page responsive on a very large
// text and drop the run when the text changes. A comparison that would take too long stops at a
// fixed amount of work and says so: the lines it did not get to compare are shown as removed and
// added.

import { MAX_WORK, matchSequences, STEP_WORK } from "@networksinsights/tool-sdk/diff";

export { MAX_WORK, STEP_WORK };

/** What the tool accepts. Keep it in step with `input` in tool.config.ts. */
export interface Input {
  original: string;
  modified: string;
}

/** What a line is: only in the modified text, only in the original, or in both. */
export type DiffKind = "added" | "removed" | "same";

/** One line of the comparison. Line numbers are 1-based; a line only one text has has one number. */
export interface DiffLine {
  kind: DiffKind;
  text: string;
  oldLine?: number;
  newLine?: number;
}

/** The comparison of two texts. */
export interface DiffResult {
  /** Every line of both texts, in reading order: removed lines come before the added ones that replace them. */
  lines: DiffLine[];
  added: number;
  removed: number;
  unchanged: number;
  /** True when the work limit was reached: some lines that match may be shown as removed and added. */
  approximate: boolean;
}

const LINE_BREAK = /\r\n|\r|\n/;

/**
 * The lines of a text. Any line break (Windows, Unix or old Mac) ends a line, a text with no
 * characters has no lines, and the line break that ends the last line does not start another.
 */
export function splitLines(text: string): string[] {
  if (text === "") return [];
  const lines = text.split(LINE_BREAK);
  if (lines[lines.length - 1] === "") lines.pop();
  return lines;
}

/** The comparison of one pair of texts, all at once. */
export function run(input: Input): DiffResult {
  const steps = diffInSteps(input, Number.POSITIVE_INFINITY);
  let step = steps.next();
  while (!step.done) step = steps.next();
  return step.value;
}

/**
 * The comparison of one pair of texts, in steps of about `stepWork` units of work: the generator
 * yields after each step and returns the result. The result is the same as `run()` for any step
 * size.
 */
export function* diffInSteps(
  input: Input,
  stepWork = STEP_WORK,
  maxWork = MAX_WORK,
): Generator<void, DiffResult> {
  const oldLines = splitLines(input.original);
  const newLines = splitLines(input.modified);

  // Each distinct line becomes a number, so the comparison compares numbers, not strings.
  const ids = new Map<string, number>();
  const idOf = (line: string): number => {
    if (!ids.has(line)) ids.set(line, ids.size);
    return ids.get(line) ?? 0;
  };
  const oldIds = oldLines.map(idOf);
  const newIds = newLines.map(idOf);

  const matched = yield* matchSequences(oldIds, newIds, stepWork, maxWork);

  const lines: DiffLine[] = [];
  let removed = 0;
  let added = 0;
  let unchanged = 0;
  let oldAt = 0;
  let newAt = 0;
  const same = () => {
    lines.push({
      kind: "same",
      text: oldLines[oldAt] ?? "",
      oldLine: oldAt + 1,
      newLine: newAt + 1,
    });
    oldAt++;
    newAt++;
    unchanged++;
  };
  const remove = () => {
    lines.push({ kind: "removed", text: oldLines[oldAt] ?? "", oldLine: oldAt + 1 });
    oldAt++;
    removed++;
  };
  const add = () => {
    lines.push({ kind: "added", text: newLines[newAt] ?? "", newLine: newAt + 1 });
    newAt++;
    added++;
  };

  for (const [index, matchOld] of matched.a.entries()) {
    const matchNew = matched.b[index] ?? 0;
    while (oldAt < matchOld) remove();
    while (newAt < matchNew) add();
    same();
  }
  while (oldAt < oldLines.length) remove();
  while (newAt < newLines.length) add();

  return { lines, added, removed, unchanged, approximate: matched.approximate };
}

/**
 * One line per row, in the unified diff style without the headers: "+" before an added line, "-"
 * before a removed one, a space before an unchanged one. Lines end with a line feed.
 */
export function formatDiff(lines: readonly DiffLine[]): string {
  const sign: Record<DiffKind, string> = { added: "+", removed: "-", same: " " };
  let out = "";
  for (const line of lines) out += `${sign[line.kind]}${line.text}\n`;
  return out;
}
