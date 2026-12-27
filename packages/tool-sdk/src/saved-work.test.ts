import { describe, expect, it } from "vitest";
import {
  asFlag,
  asList,
  asNumber,
  asOneOf,
  asRecord,
  asText,
  asWhole,
  BadWork,
  MAX_STEPS,
  nextId,
  packWork,
  redo,
  startHistory,
  stepHistory,
  undo,
  uniqueIds,
  unpackWork,
  WORK_MESSAGES,
} from "./saved-work";

const read = (data: unknown) => ({ title: asText(asRecord<{ title: string }>(data).title, 20) });
const open = (text: string) => unpackWork(text, "org-chart-maker", 2, read);

describe("saved work", () => {
  it("comes back as it was", () => {
    expect(open(packWork("org-chart-maker", 1, { title: "Team आशा" }))).toEqual({
      ok: true,
      work: { title: "Team आशा" },
    });
  });

  it("refuses what is not its own, and says why", () => {
    const error = (text: string) => {
      const result = open(text);
      return result.ok ? null : result.error;
    };
    expect(error("")).toBe(WORK_MESSAGES.notWork);
    expect(error("[1]")).toBe(WORK_MESSAGES.notWork);
    expect(error('{"title":"x"}')).toBe(WORK_MESSAGES.notWork);
    expect(error(packWork("family-tree-maker", 1, {}))).toBe(WORK_MESSAGES.otherTool);
    expect(error(packWork("org-chart-maker", 3, { title: "" }))).toBe(WORK_MESSAGES.newer);
    expect(error(packWork("org-chart-maker", 0, { title: "" }))).toBe(WORK_MESSAGES.damaged);
    expect(error(packWork("org-chart-maker", 1, { title: 5 }))).toBe(WORK_MESSAGES.damaged);
    expect(error(packWork("org-chart-maker", 1, null))).toBe(WORK_MESSAGES.damaged);
    expect(error("x".repeat(8 * 1024 * 1024 + 1))).toBe(WORK_MESSAGES.tooBig);
  });

  it("lets a mistake of the reader itself through", () => {
    expect(() =>
      unpackWork(packWork("t", 1, {}), "t", 1, () => {
        throw new TypeError("bug");
      }),
    ).toThrow("bug");
  });
});

describe("the readers", () => {
  it("take only what they name", () => {
    expect(asText("a\u0000b\nc", 5)).toBe("ab\nc");
    expect(asNumber(1.5, 0, 2)).toBe(1.5);
    expect(asWhole(2, 0, 2)).toBe(2);
    expect(asFlag(false)).toBe(false);
    expect(asOneOf("b", ["a", "b"])).toBe("b");
    expect(asList([1, 2], 2, (item) => asWhole(item, 0, 9))).toEqual([1, 2]);
    expect(uniqueIds([{ id: 1 }, { id: 2 }])).toHaveLength(2);
    for (const bad of [
      () => asText("abc", 2),
      () => asNumber("1", 0, 2),
      () => asNumber(Number.NaN, 0, 2),
      () => asWhole(1.5, 0, 2),
      () => asWhole(3, 0, 2),
      () => asFlag(0),
      () => asOneOf("c", ["a", "b"]),
      () => asList([1, 2, 3], 2, Number),
      () => asList({ length: 0 }, 2, Number),
      () => asRecord([]),
      () => asRecord(null),
      () => uniqueIds([{ id: 1 }, { id: 1 }]),
    ])
      expect(bad).toThrow(BadWork);
  });

  it("give the next free id", () => {
    expect(nextId([])).toBe(1);
    expect(nextId([{ id: 4 }, { id: 2 }])).toBe(5);
  });
});

describe("undo", () => {
  it("goes back and forth, and takes typing in one box as one step", () => {
    let history = startHistory("");
    history = stepHistory(history, "a", "name");
    history = stepHistory(history, "ab", "name");
    history = stepHistory(history, "ab!", null);
    history = undo(history);
    expect(history.now).toBe("ab");
    history = undo(history);
    expect(history.now).toBe("");
    expect(undo(history)).toBe(history);
    history = redo(redo(history));
    expect(history.now).toBe("ab!");
    expect(redo(history)).toBe(history);
    // After going back, the same box starts a new step.
    history = stepHistory(undo(history), "abc", "name");
    expect(history.future).toEqual([]);
    expect(undo(history).now).toBe("ab");
  });

  it("keeps a limited number of steps", () => {
    let history = startHistory(0);
    for (let step = 1; step <= MAX_STEPS + 20; step++) history = stepHistory(history, step, null);
    expect(history.past).toHaveLength(MAX_STEPS);
    expect(history.past[0]).toBe(20);
  });
});
