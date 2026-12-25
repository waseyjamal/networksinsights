// Where the boxes of a tree go (ADR 0096): every parent over the middle of its children, whole
// branches as close together as they can stand without touching, and the lines between them. Family
// Tree Maker and Org Chart Maker share it. Each branch is known by its outline, a list of bands with
// how far left and right it reaches in each, so a small branch may stand beside a deep one. Packing
// once from the left and once from the right, and taking the middle, keeps a chart even: the mean of
// two arrangements that hold every distance holds them too. Pure.

export interface TreeNode {
  id: string;
  width: number;
  height: number;
  /** Where the line from the parent ends, from the left of the box. The middle when left out. */
  entry?: number;
  /** Where the line to the parent starts, from the left of the parent's box; the middle if left out. */
  from?: number;
  children: readonly TreeNode[];
}

export interface TreeOptions {
  /** Which way the children lie from their parent. */
  direction: "down" | "up" | "right";
  /** The space between neighbours, and more of it between two branches. */
  gap: number;
  branchGap: number;
  /** The space between two generations, where the lines run. */
  levelGap: number;
  /** Children without children of their own, from this many, stand under each other. Not for "right". */
  stack?: { from: number; rows: number; indent: number; gap: number };
}

export interface TreeBox {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface TreeLink {
  parent: string;
  child: string;
  /** From the parent to the child, with square corners. */
  points: [number, number][];
}

export interface TreeDrawing {
  boxes: TreeBox[];
  links: TreeLink[];
  width: number;
  height: number;
}

interface Band {
  top: number;
  bottom: number;
  left: number;
  right: number;
  /** The branch's own box: its neighbours may stand at `gap` instead of `branchGap`. */
  own: boolean;
}

interface Branch {
  node: TreeNode;
  level: number;
  /** The left edge of the box, with the entry of the box at 0. */
  left: number;
  bands: Band[];
  kids: { branch: Branch; at: number }[];
  /** The columns of a stack: where each spine runs, and the children along it. */
  columns: { spine: number; nodes: { node: TreeNode; top: number }[] }[];
  /** The height of the line that children sharing a `from` hang on. */
  buses: Map<number, number>;
}

const entryOf = (node: TreeNode) => node.entry ?? node.width / 2;
const fromOf = (child: TreeNode, parent: TreeNode) => child.from ?? parent.width / 2;

/** Bands of the same height made one: a branch cannot be entered from the side. */
function tidy(bands: readonly Band[]): Band[] {
  const kept = new Map<string, Band>();
  for (const band of bands) {
    const key = `${band.top}:${band.bottom}`;
    const same = kept.get(key);
    if (same) {
      same.left = Math.min(same.left, band.left);
      same.right = Math.max(same.right, band.right);
      same.own &&= band.own;
    } else kept.set(key, { ...band });
  }
  return [...kept.values()];
}

/** How far the second branch must stand from the first, entry to entry. */
function distance(first: Branch, second: Branch, extra: number): number {
  let most = 0;
  for (const a of first.bands)
    for (const b of second.bands)
      if (a.top < b.bottom && b.top < a.bottom)
        most = Math.max(most, a.right - b.left + (a.own && b.own ? 0 : extra));
  return most;
}

/** The entries of neighbours, the first near 0. */
function pack(branches: readonly Branch[], extra: number): number[] {
  const far = branches.map((second, j) =>
    branches.slice(0, j).map((first) => distance(first, second, extra)),
  );
  const fromLeft: number[] = [];
  for (const j of branches.keys())
    fromLeft.push((far[j] ?? []).reduce((most, d, i) => Math.max(most, (fromLeft[i] ?? 0) + d), 0));
  const last = fromLeft.at(-1) ?? 0;
  const fromRight = branches.map(() => last);
  for (let i = branches.length - 1; i >= 0; i--)
    for (let j = i + 1; j < branches.length; j++)
      fromRight[i] = Math.min(fromRight[i] ?? last, (fromRight[j] ?? last) - (far[j]?.[i] ?? 0));
  return fromLeft.map((x, i) => (x + (fromRight[i] ?? x)) / 2);
}

/**
 * The height, from 0 to 1 of the space between two generations, of the line each group hangs on.
 * Where one group's line runs over the start of another's, it runs below it, so no lines cross.
 */
function busLevels(groups: { from: number; left: number; right: number }[]): number[] {
  const rank = groups.map(() => 0);
  for (let round = 0; round < groups.length; round++) {
    let changed = false;
    for (const [i, a] of groups.entries())
      for (const [j, b] of groups.entries()) {
        const covers = i !== j && a.left < b.from && a.right > b.from;
        if (covers && (rank[i] ?? 0) <= (rank[j] ?? 0)) {
          rank[i] = (rank[j] ?? 0) + 1;
          changed = true;
        }
      }
    if (!changed) break;
  }
  const most = Math.max(0, ...rank);
  return rank.map((at) => (at + 1) / (most + 2));
}

/** Lays a tree out. The left and the top of the drawing are 0. */
export function layTree(root: TreeNode, options: TreeOptions): TreeDrawing {
  if (options.direction === "right") {
    const turned = (node: TreeNode): TreeNode => ({
      ...node,
      width: node.height,
      height: node.width,
      children: node.children.map(turned),
    });
    const { stack: _, ...rest } = options;
    const drawing = layTree(turned(root), { ...rest, direction: "down" });
    return {
      boxes: drawing.boxes.map((box) => ({
        id: box.id,
        x: box.y,
        y: box.x,
        width: box.height,
        height: box.width,
      })),
      links: drawing.links.map((link) => ({
        ...link,
        points: link.points.map(([x, y]): [number, number] => [y, x]),
      })),
      width: drawing.height,
      height: drawing.width,
    };
  }

  const { gap, levelGap, stack } = options;
  const extra = Math.max(0, options.branchGap - gap);
  const stacked = (node: TreeNode) =>
    stack !== undefined &&
    node.children.length >= stack.from &&
    node.children.every((child) => child.children.length === 0);

  // The height of each generation; a stack is as high as it needs to be.
  const heights: number[] = [];
  const measure = (node: TreeNode, level: number) => {
    heights[level] = Math.max(heights[level] ?? 0, node.height);
    if (stacked(node)) return;
    for (const child of node.children) measure(child, level + 1);
  };
  measure(root, 0);
  const tops: number[] = [];
  let sum = 0;
  for (const height of heights) {
    tops.push(sum);
    sum += height + levelGap;
  }
  const topOf = (level: number) => tops[level] ?? sum;
  const bottomOf = (level: number) => topOf(level) + (heights[level] ?? 0);

  const grow = (node: TreeNode, level: number): Branch => {
    const top = topOf(level);
    const bottom = bottomOf(level);
    const next = bottom + levelGap;
    const branch: Branch = {
      node,
      level,
      left: -entryOf(node),
      bands: [],
      kids: [],
      columns: [],
      buses: new Map(),
    };
    const box = (left: number): Band => ({
      top,
      bottom,
      left: left - gap / 2,
      right: left + node.width + gap / 2,
      own: true,
    });
    if (node.children.length === 0) {
      branch.bands = [box(branch.left)];
      return branch;
    }
    if (stack && stacked(node)) {
      const columns = Math.ceil(node.children.length / stack.rows);
      const rows = Math.ceil(node.children.length / columns);
      const parts = Array.from({ length: columns }, (_, index) =>
        node.children.slice(index * rows, (index + 1) * rows),
      );
      const widths = parts.map(
        (part) => stack.indent + Math.max(0, ...part.map((child) => child.width)),
      );
      const wide = widths.reduce((total, width) => total + width, 0) + gap * (columns - 1);
      let spine = branch.left + node.width / 2 - wide / 2;
      const bands = [box(branch.left)];
      const first = spine;
      for (const [index, part] of parts.entries()) {
        let y = next;
        const nodes = part.map((child) => {
          const placed = { node: child, top: y };
          y += child.height + stack.gap;
          return placed;
        });
        branch.columns.push({ spine, nodes });
        const right = spine + (widths[index] ?? 0);
        bands.push({
          top: next,
          bottom: y - stack.gap,
          left: spine - gap / 2,
          right: right + gap / 2,
          own: false,
        });
        spine = right + gap;
      }
      const last = branch.columns.at(-1)?.spine ?? first;
      const middle = branch.left + node.width / 2;
      bands.push({
        top: bottom,
        bottom: next,
        left: Math.min(first, middle) - gap / 4,
        right: Math.max(last, middle) + gap / 4,
        own: false,
      });
      branch.buses.set(node.width / 2, 0.5);
      branch.bands = tidy(bands);
      return branch;
    }

    const kids = node.children.map((child) => grow(child, level + 1));
    const places = pack(kids, extra);
    const froms = node.children.map((child) => fromOf(child, node));
    // The middle of the starts of the lines stands over the middle of their ends.
    const middle = ((places[0] ?? 0) + (places.at(-1) ?? 0)) / 2;
    const starts = (Math.min(...froms) + Math.max(...froms)) / 2;
    // Everything moves so that the entry of this box is at 0.
    const move = branch.left + starts - middle;
    branch.kids = kids.map((kid, index) => ({ branch: kid, at: (places[index] ?? 0) + move }));
    const groups = [...new Set(froms)].map((from) => {
      const ends = branch.kids.flatMap((kid, index) => (froms[index] === from ? [kid.at] : []));
      const start = branch.left + from;
      return {
        key: from,
        from: start,
        left: Math.min(start, ...ends),
        right: Math.max(start, ...ends),
      };
    });
    const levels = busLevels(groups);
    groups.forEach((group, index) => {
      branch.buses.set(group.key, levels[index] ?? 0.5);
    });
    branch.bands = tidy([
      box(branch.left),
      ...groups.map((group) => ({
        top: bottom,
        bottom: next,
        left: group.left - gap / 4,
        right: group.right + gap / 4,
        own: false,
      })),
      ...branch.kids.flatMap((kid) =>
        kid.branch.bands.map((band) => ({
          ...band,
          left: band.left + kid.at,
          right: band.right + kid.at,
          own: false,
        })),
      ),
    ]);
    return branch;
  };

  const boxes: TreeBox[] = [];
  const links: TreeLink[] = [];
  const put = (branch: Branch, at: number) => {
    const { node, level } = branch;
    const x = at + branch.left;
    const y = topOf(level);
    boxes.push({ id: node.id, x, y, width: node.width, height: node.height });
    const busOf = (from: number) => bottomOf(level) + levelGap * (branch.buses.get(from) ?? 0.5);
    for (const { spine, nodes } of branch.columns)
      for (const { node: child, top } of nodes) {
        const left = at + spine + (stack?.indent ?? 0);
        const start = x + node.width / 2;
        const bus = busOf(node.width / 2);
        const middle = top + child.height / 2;
        boxes.push({ id: child.id, x: left, y: top, width: child.width, height: child.height });
        links.push({
          parent: node.id,
          child: child.id,
          points: [
            [start, y + node.height],
            [start, bus],
            [at + spine, bus],
            [at + spine, middle],
            [left, middle],
          ],
        });
      }
    for (const kid of branch.kids) {
      const from = fromOf(kid.branch.node, node);
      const bus = busOf(from);
      const end = at + kid.at;
      links.push({
        parent: node.id,
        child: kid.branch.node.id,
        points: [
          [x + from, y + node.height],
          [x + from, bus],
          [end, bus],
          [end, topOf(level + 1)],
        ],
      });
      put(kid.branch, end);
    }
  };
  put(grow(root, 0), 0);

  const left = Math.min(
    ...boxes.map((box) => box.x),
    ...links.flatMap((l) => l.points.map(([x]) => x)),
  );
  const width = Math.max(...boxes.map((box) => box.x + box.width)) - left;
  const height = Math.max(...boxes.map((box) => box.y + box.height));
  const up = options.direction === "up";
  return {
    boxes: boxes.map((box) => ({
      ...box,
      x: box.x - left,
      y: up ? height - box.y - box.height : box.y,
    })),
    links: links.map((link) => ({
      ...link,
      points: link.points.map(([x, y]): [number, number] => [x - left, up ? height - y : y]),
    })),
    width,
    height,
  };
}
