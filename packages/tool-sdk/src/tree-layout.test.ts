import { describe, expect, it } from "vitest";
import { layTree, type TreeDrawing, type TreeNode, type TreeOptions } from "./tree-layout";

const options: TreeOptions = { direction: "down", gap: 10, branchGap: 20, levelGap: 40 };
const leaf = (id: string, width = 100, height = 40): TreeNode => ({
  id,
  width,
  height,
  children: [],
});

/** A repeatable stream of numbers from 0 to 1. */
function numbers(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state / 2147483648;
  };
}

function randomTree(next: () => number, size: number): TreeNode {
  type Draft = Omit<TreeNode, "children"> & { children: Draft[] };
  const make = (id: number): Draft => {
    const width = 40 + Math.round(next() * 160);
    return {
      id: String(id),
      width,
      height: 20 + Math.round(next() * 60),
      entry: width * (0.2 + next() * 0.6),
      children: [],
    };
  };
  const all = [make(0)];
  for (let id = 1; id < size; id++) {
    const parent = all[Math.floor(next() * all.length)] as Draft;
    const child = make(id);
    parent.children.push(child);
    all.push(child);
  }
  // Two starts for the lines of some parents, as in a family with two marriages.
  for (const node of all)
    if (node.children.length > 1 && next() < 0.4)
      node.children.forEach((child, index) => {
        child.from = node.width * (index < node.children.length / 2 ? 0.25 : 0.75);
      });
  return all[0] as Draft;
}

const SLACK = 1e-6;

/** Boxes that touch or stand closer than the gap. */
function tooClose({ boxes }: TreeDrawing, gap: number) {
  return boxes.flatMap((a, i) =>
    boxes
      .slice(i + 1)
      .filter(
        (b) =>
          a.y < b.y + b.height &&
          b.y < a.y + a.height &&
          a.x < b.x + b.width + gap - SLACK &&
          b.x < a.x + a.width + gap - SLACK,
      )
      .map((b) => `${a.id}/${b.id}`),
  );
}

type Segment = { x1: number; y1: number; x2: number; y2: number; key: string };
/** The parts of every line, with the group they belong to. */
const segments = ({ links }: TreeDrawing): Segment[] =>
  links.flatMap(({ parent, points }) =>
    points.slice(1).map(([x2, y2], index) => {
      const [x1, y1] = points[index] as [number, number];
      return {
        x1: Math.min(x1, x2),
        x2: Math.max(x1, x2),
        y1: Math.min(y1, y2),
        y2: Math.max(y1, y2),
        key: `${parent}:${points[0]?.[0]}`,
      };
    }),
  );

/** Lines of different groups that meet. */
function crossings(drawing: TreeDrawing) {
  const all = segments(drawing);
  return all.flatMap((a, i) =>
    all
      .slice(i + 1)
      .filter(
        (b) =>
          a.key !== b.key &&
          a.x1 <= b.x2 + SLACK &&
          b.x1 <= a.x2 + SLACK &&
          a.y1 <= b.y2 + SLACK &&
          b.y1 <= a.y2 + SLACK,
      )
      .map((b) => `${a.key} x ${b.key}`),
  );
}

/** Lines that run through a box. */
const throughBoxes = (drawing: TreeDrawing) =>
  segments(drawing).flatMap((line) =>
    drawing.boxes
      .filter(
        (box) =>
          line.x1 < box.x + box.width - SLACK &&
          line.x2 > box.x + SLACK &&
          line.y1 < box.y + box.height - SLACK &&
          line.y2 > box.y + SLACK,
      )
      .map((box) => `${line.key} through ${box.id}`),
  );

describe("layTree", () => {
  it("puts one parent over the middle of its children", () => {
    const drawing = layTree({ ...leaf("a"), children: [leaf("b"), leaf("c"), leaf("d")] }, options);
    const at = Object.fromEntries(drawing.boxes.map((box) => [box.id, [box.x, box.y]]));
    expect(at).toEqual({ a: [110, 0], b: [0, 80], c: [110, 80], d: [220, 80] });
    expect([drawing.width, drawing.height]).toEqual([320, 120]);
    expect(drawing.links[0]?.points).toEqual([
      [160, 40],
      [160, 60],
      [50, 60],
      [50, 80],
    ]);
  });

  it("keeps a chart of equal branches even", () => {
    const branch = (id: string, count: number): TreeNode => ({
      ...leaf(id),
      children: Array.from({ length: count }, (_, index) => leaf(`${id}${index}`)),
    });
    const { boxes, width } = layTree(
      { ...leaf("r"), children: [branch("a", 3), branch("b", 1), branch("c", 3)] },
      options,
    );
    const middle = (id: string) => {
      const box = boxes.find((one) => one.id === id);
      return (box?.x ?? 0) + (box?.width ?? 0) / 2;
    };
    expect(middle("r")).toBeCloseTo(width / 2);
    expect(middle("b")).toBeCloseTo(width / 2);
  });

  it("never lets boxes or lines meet, in 300 random trees", () => {
    const next = numbers(7);
    for (let round = 0; round < 300; round++) {
      const tree = randomTree(next, 2 + Math.floor(next() * 40));
      const drawing = layTree(tree, options);
      expect(tooClose(drawing, options.gap), `tree ${round}`).toEqual([]);
      expect(crossings(drawing), `tree ${round}`).toEqual([]);
      expect(throughBoxes(drawing), `tree ${round}`).toEqual([]);
      expect(Math.min(...drawing.boxes.map((box) => box.x))).toBeGreaterThanOrEqual(-SLACK);
      expect(Math.max(...drawing.boxes.map((box) => box.x + box.width))).toBeLessThanOrEqual(
        drawing.width + SLACK,
      );
    }
  });

  it("never lets stacks meet anything either, and keeps every box", () => {
    const next = numbers(11);
    const stack = { from: 3, rows: 4, indent: 14, gap: 8 };
    for (let round = 0; round < 200; round++) {
      const size = 5 + Math.floor(next() * 60);
      const drawing = layTree(randomTree(next, size), { ...options, stack });
      expect(drawing.boxes).toHaveLength(size);
      expect(drawing.links).toHaveLength(size - 1);
      expect(tooClose(drawing, Math.min(options.gap, stack.gap)), `tree ${round}`).toEqual([]);
      expect(crossings(drawing), `tree ${round}`).toEqual([]);
      expect(throughBoxes(drawing), `tree ${round}`).toEqual([]);
    }
  });

  it("grows up and to the right by turning the same arrangement", () => {
    const tree = randomTree(numbers(3), 25);
    const down = layTree(tree, options);
    const up = layTree(tree, { ...options, direction: "up" });
    expect(up.boxes.map((box) => down.height - box.y - box.height)).toEqual(
      down.boxes.map((box) => expect.closeTo(box.y)),
    );
    const right = layTree(tree, { ...options, direction: "right" });
    expect(tooClose({ ...right, boxes: right.boxes }, 0)).toEqual([]);
    const root = right.boxes.find((box) => box.id === "0");
    expect(root?.x).toBe(0);
    expect(right.boxes.every((box) => box.id === "0" || box.x >= (root?.width ?? 0) + 40)).toBe(
      true,
    );
  });

  it("lays 1,000 boxes out in under a second", () => {
    const start = performance.now();
    expect(layTree(randomTree(numbers(5), 1000), options).boxes).toHaveLength(1000);
    expect(performance.now() - start).toBeLessThan(1000);
  });
});
