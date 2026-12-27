import {
  CHART_PAPERS,
  CHART_TURNS,
  type ChartPaper,
  type ChartTurn,
  chartColor,
  chartLook,
  drawLines,
  framed,
  INK,
  LINE,
  leadingOf,
  MUTED,
  moveMarks,
  roundBox,
  smallestText,
  textLines,
  treeLines,
} from "@networksinsights/tool-sdk/chart";
import type { ListSheet } from "@networksinsights/tool-sdk/lists";
import type { Mark, PdfPage, TextEnv } from "@networksinsights/tool-sdk/pdf-marks";
import {
  asFlag,
  asList,
  asOneOf,
  asRecord,
  asText,
  asWhole,
  BadWork,
  MAX_ID,
  nextId,
  uniqueIds,
} from "@networksinsights/tool-sdk/saved-work";
import { layTree, type TreeNode } from "@networksinsights/tool-sdk/tree-layout";

// The rules of "Org Chart Maker" (ADR 0096): the people and who they report to, a chart out of the
// columns of a list with every problem named, and the drawing. Nobody ever reports to themselves, by
// however many steps. Pure: no DOM, no network, no top-level statements.

export const LIMITS = { people: 500, name: 80, title: 100, group: 60, heading: 100 } as const;
export const VERSION = 1;

export interface Person {
  id: number;
  name: string;
  title: string;
  /** The department. */
  group: string;
  /** Who they report to; null at the top. */
  boss: number | null;
}

export const LAYOUTS = ["down", "right"] as const;

export interface OrgChart {
  heading: string;
  /** In the order they stand beside each other. */
  people: Person[];
  layout: (typeof LAYOUTS)[number];
  /** People without reports of their own stand under each other when there are many. */
  compact: boolean;
  /** A colour for each department. */
  colors: boolean;
  paper: ChartPaper;
  turn: ChartTurn;
}

export const emptyChart = (): OrgChart => ({
  heading: "",
  people: [],
  layout: "down",
  compact: true,
  colors: true,
  paper: "a4",
  turn: "auto",
});

// ---- Changing it --------------------------------------------------------------------------------

/** Everyone who reports to a person, by any number of steps. */
export function below(people: readonly Person[], id: number): Set<number> {
  const reports = new Map<number, number[]>();
  for (const person of people)
    if (person.boss !== null)
      reports.set(person.boss, [...(reports.get(person.boss) ?? []), person.id]);
  const found = new Set<number>();
  const open = [id];
  for (let next = open.pop(); typeof next === "number"; next = open.pop())
    for (const report of reports.get(next) ?? [])
      if (!found.has(report)) {
        found.add(report);
        open.push(report);
      }
  return found;
}

export function addPerson(
  chart: OrgChart,
  boss: number | null,
  group = "",
): { chart: OrgChart; id: number } | null {
  if (chart.people.length >= LIMITS.people) return null;
  const id = nextId(chart.people);
  const person: Person = { id, name: "", title: "", group, boss };
  return { chart: { ...chart, people: [...chart.people, person] }, id };
}

export function editPerson(
  chart: OrgChart,
  id: number,
  change: Partial<Omit<Person, "id">>,
): OrgChart {
  // Someone below cannot become the boss.
  const { boss } = change;
  if (typeof boss === "number" && (boss === id || below(chart.people, id).has(boss))) return chart;
  return {
    ...chart,
    people: chart.people.map((person) => (person.id === id ? { ...person, ...change } : person)),
  };
}

/** Takes a person out. Their reports move up to the boss, in the same place. */
export function removePerson(chart: OrgChart, id: number): OrgChart {
  const gone = chart.people.find((person) => person.id === id);
  if (!gone) return chart;
  const reports = chart.people
    .filter((person) => person.boss === id)
    .map((person) => ({ ...person, boss: gone.boss }));
  return {
    ...chart,
    people: chart.people.flatMap((person) =>
      person.id === id ? reports : person.boss === id ? [] : [person],
    ),
  };
}

/** Moves a person one place among those with the same boss; null when there is no place. */
export function movePerson(chart: OrgChart, id: number, by: -1 | 1): OrgChart | null {
  const { people } = chart;
  const at = people.findIndex((person) => person.id === id);
  const mover = people[at];
  if (!mover) return null;
  for (let other = at + by; other >= 0 && other < people.length; other += by) {
    const neighbour = people[other];
    if (!neighbour || neighbour.boss !== mover.boss) continue;
    const next = [...people];
    next[at] = neighbour;
    next[other] = mover;
    return { ...chart, people: next };
  }
  return null;
}

/** How a person is named in a list or to a screen reader. */
export const nameOf = (person: Person) =>
  person.name.trim() || (person.title.trim() ? `Vacant: ${person.title.trim()}` : "No name yet");

// ---- A chart from a list ------------------------------------------------------------------------

export const COLUMN_KINDS = ["name", "last", "title", "boss", "group", "number"] as const;
export type ColumnKind = (typeof COLUMN_KINDS)[number];
/** Which column of a list holds what; -1 is none. */
export type Columns = Record<ColumnKind, number>;

const plain = (text: string) =>
  text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s._-]+/g, " ")
    .trim();

/** Which column a heading names, or null. */
export function kindOf(heading: string): ColumnKind | null {
  const text = plain(heading);
  if (/^(?:last|family) ?name$|^surname$/.test(text)) return "last";
  if (
    /^(?:manager|boss|supervisor|reports? to|reporting to|line manager|parent|head|lead|reporting manager)(?: (?:name|id|code|no|number))?$|^(?:manager|boss|supervisor)'s name$|^प्रबंधक$|^मैनेजर$/.test(
      text,
    )
  )
    return "boss";
  if (/^(?:(?:employee|emp|staff|person|position) ?)?(?:id|no|number|code|#)$/.test(text))
    return "number";
  if (/^(?:job ?)?title$|^designation$|^position$|^role$|^job$|^post$|^पद$/.test(text))
    return "title";
  if (/^(?:department|dept|team|division|unit|group|section|function|विभाग)(?: name)?$/.test(text))
    return "group";
  if (
    /^(?:(?:full|employee|emp|staff|person|first|given) ?)?name$|^employee$|^person$|^नाम$/.test(
      text,
    )
  )
    return "name";
  return null;
}

/** The columns by their headings; without headings, name, title, manager and department in turn. */
export function guessColumns(names: readonly string[]): Columns {
  const columns: Columns = { name: -1, last: -1, title: -1, boss: -1, group: -1, number: -1 };
  names.forEach((name, index) => {
    const kind = kindOf(name);
    if (kind && columns[kind] < 0) columns[kind] = index;
  });
  if (Object.values(columns).every((index) => index < 0))
    (["name", "title", "boss", "group"] as const).forEach((kind, index) => {
      if (index < names.length) columns[kind] = index;
    });
  return columns;
}

export interface Imported {
  people: Person[];
  /** What was wrong in the list and what was done about it. */
  notes: string[];
}

const LISTED = 8;
const some = (names: readonly string[]) =>
  names.length <= LISTED
    ? names.join(", ")
    : `${names.slice(0, LISTED).join(", ")} and ${names.length - LISTED} more`;

/** People out of the rows of a list. A manager is known by number when the list has them, or by name. */
export function peopleFrom(rows: readonly (readonly string[])[], columns: Columns): Imported {
  const cell = (row: readonly string[], kind: ColumnKind, most: number) =>
    (columns[kind] >= 0 ? (row[columns[kind]] ?? "") : "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, most);
  const notes: string[] = [];
  const drafts = rows
    .map((row) => ({
      name: `${cell(row, "name", LIMITS.name)} ${cell(row, "last", LIMITS.name)}`
        .trim()
        .slice(0, LIMITS.name),
      title: cell(row, "title", LIMITS.title),
      group: cell(row, "group", LIMITS.group),
      boss: cell(row, "boss", LIMITS.name * 2),
      number: cell(row, "number", LIMITS.name),
    }))
    .filter((draft) => draft.name !== "" || draft.title !== "");
  if (drafts.length > LIMITS.people)
    notes.push(
      `The list has ${drafts.length.toLocaleString("en")} people. Only the first ${LIMITS.people} are in the chart.`,
    );
  const kept = drafts.slice(0, LIMITS.people);
  const byName = new Map<string, number[]>();
  const byNumber = new Map<string, number[]>();
  const file = (map: Map<string, number[]>, key: string, id: number) => {
    if (key !== "") map.set(key, [...(map.get(key) ?? []), id]);
  };
  kept.forEach((draft, index) => {
    file(byName, plain(draft.name), index + 1);
    file(byNumber, plain(draft.number), index + 1);
  });
  const missing = new Set<string>();
  const unclear = new Set<string>();
  const people = kept.map((draft, index): Person => {
    const { name, title, group } = draft;
    const key = plain(draft.boss);
    let boss: number | null = null;
    if (key !== "" && !/^(?:none|nil|n\/a|na|-|–|—)$/.test(key)) {
      const found = byNumber.get(key) ?? byName.get(key) ?? [];
      const [first] = found;
      if (typeof first === "undefined") missing.add(draft.boss);
      else {
        if (found.length > 1) unclear.add(draft.boss);
        // Many lists name the head as their own manager: that is the top, not a mistake.
        boss = first === index + 1 ? null : first;
      }
    }
    return { id: index + 1, name, title, group, boss };
  });
  if (missing.size > 0)
    notes.push(
      `These managers are not in the list, so the people who report to them stand at the top: ${some([...missing])}.`,
    );
  if (unclear.size > 0)
    notes.push(
      `More than one person has this name, and the first was taken as the manager: ${some([...unclear])}. A column of employee numbers makes it certain.`,
    );
  const looped: string[] = [];
  for (const person of people) {
    const seen = new Set([person.id]);
    let at = person.boss;
    while (at !== null && !seen.has(at)) {
      seen.add(at);
      at = people[at - 1]?.boss ?? null;
    }
    if (at === person.id) {
      looped.push(person.name || person.title);
      person.boss = null;
    }
  }
  if (looped.length > 0)
    notes.push(
      `These people report to themselves in a circle, so they were put at the top: ${some(looped)}.`,
    );
  return { people, notes };
}

// ---- Reading saved work -------------------------------------------------------------------------

export function readChart(data: unknown): OrgChart {
  const from = asRecord<OrgChart>(data);
  const people = uniqueIds(
    asList(from.people, LIMITS.people, (item): Person => {
      const person = asRecord<Person>(item);
      return {
        id: asWhole(person.id, 1, MAX_ID),
        name: asText(person.name, LIMITS.name),
        title: asText(person.title, LIMITS.title),
        group: asText(person.group, LIMITS.group),
        boss: person.boss === null ? null : asWhole(person.boss, 1, MAX_ID),
      };
    }),
  );
  const ids = new Set(people.map((person) => person.id));
  for (const { id, boss } of people)
    if (boss !== null && (!ids.has(boss) || below(people, id).has(id))) throw new BadWork();
  return {
    heading: asText(from.heading, LIMITS.heading),
    people,
    layout: asOneOf(from.layout, LAYOUTS),
    compact: asFlag(from.compact),
    colors: asFlag(from.colors),
    paper: asOneOf(from.paper, Object.keys(CHART_PAPERS) as ChartPaper[]),
    turn: asOneOf(from.turn, CHART_TURNS),
  };
}

// ---- The drawing --------------------------------------------------------------------------------

const BOX_WIDTH = 150;
const PAD = 8;

export interface Drawn {
  page: PdfPage;
  /** Where each person is, in points. */
  boxes: { id: number; x: number; y: number; width: number; height: number }[];
  smallest: number | null;
}

/** The chart, as large as it needs to be. */
export function drawChart(chart: OrgChart, env: TextEnv): Drawn {
  const { people, layout, compact, colors } = chart;
  const groups = [...new Set(people.map((person) => plain(person.group)).filter((g) => g !== ""))];
  const cards = new Map(
    people.map((person) => {
      const width = BOX_WIDTH - 2 * PAD;
      const parts = [
        textLines(person.name.trim() || "Vacant", chartLook(11, INK, true), width, 2, env),
        textLines(person.title, chartLook(9), width, 2, env),
        textLines(person.group, chartLook(8, MUTED), width, 1, env),
      ].filter((lines) => lines.length > 0);
      const inside = parts.reduce(
        (sum, lines) => sum + lines.length * leadingOf(lines[0]?.[0]?.size ?? 0, lines),
        0,
      );
      return [person.id, { person, parts, inside, height: Math.max(34, inside + 2 * PAD - 2) }];
    }),
  );
  const reports = new Map<number | null, Person[]>();
  for (const person of people)
    reports.set(person.boss, [...(reports.get(person.boss) ?? []), person]);
  const node = (person: Person): TreeNode => ({
    id: String(person.id),
    width: BOX_WIDTH,
    height: cards.get(person.id)?.height ?? 0,
    children: (reports.get(person.id) ?? []).map(node),
  });
  const tops = (reports.get(null) ?? []).map(node);
  const only = tops.length === 1 ? (tops[0] ?? null) : null;
  const levelGap = 34;
  const tree = layTree(only ?? { id: "", width: 0, height: 0, children: tops }, {
    direction: layout,
    gap: 14,
    branchGap: 26,
    levelGap,
    ...(compact ? { stack: { from: 4, rows: 8, indent: 14, gap: 8 } } : {}),
  });
  // Several people at the top hang on a box that is not there: its place is taken off.
  const lost = only ? 0 : levelGap;
  const [dx, dy] = layout === "right" ? [-lost, 0] : [0, -lost];
  const marks: Mark[] = moveMarks(
    treeLines(tree.links.filter(({ parent }) => parent !== "")),
    1,
    dx,
    dy,
  );
  const boxes: Drawn["boxes"] = [];
  for (const { id, ...place } of tree.boxes) {
    const card = cards.get(Number(id));
    if (!card) continue;
    const box = { ...place, x: place.x + dx, y: place.y + dy };
    const group = plain(card.person.group);
    const color =
      colors && group !== "" ? chartColor(groups.indexOf(group)) : { fill: "FFFFFF", edge: LINE };
    marks.push(roundBox(box, 6, color.fill, { color: color.edge, width: 1.2 }));
    let y = box.y + (box.height - card.inside) / 2;
    for (const lines of card.parts)
      y += drawLines(lines, { x: box.x + PAD, y, width: BOX_WIDTH - 2 * PAD }, "center", marks);
    boxes.push({ id: card.person.id, ...box });
  }
  const size = {
    width: Math.max(tree.width + dx, BOX_WIDTH),
    height: Math.max(tree.height + dy, 34),
  };
  const { page, dx: right, dy: down } = framed({ ...size, marks }, chart.heading, env);
  return {
    page,
    boxes: boxes.map((box) => ({ ...box, x: box.x + right, y: box.y + down })),
    smallest: smallestText(page),
  };
}

// ---- Jobs ---------------------------------------------------------------------------------------

export type Job =
  | { kind: "open"; file: File }
  | { kind: "preview" | "pdf" | "png"; chart: OrgChart };

export type JobResult =
  | { kind: "open"; sheets: ListSheet[] }
  | {
      kind: "preview";
      picture: Blob | null;
      width: number;
      height: number;
      smallest: number | null;
      boxes: Drawn["boxes"];
      missing: Record<string, number>;
    }
  | { kind: "pdf"; bytes: Uint8Array<ArrayBuffer> }
  | { kind: "png"; picture: Blob };
