import {
  CHART_PAPERS,
  CHART_TURNS,
  type ChartPaper,
  type ChartTurn,
} from "@networksinsights/tool-sdk/chart";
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

// The plan of "Gantt Chart Maker" (ADR 0096): tasks measured in working days, what each one waits
// for, and when everything happens. A day is a whole number, counted from 1 January 1970, so no time
// zone or clock change can move it. Pure.

export const LIMITS = {
  tasks: 200,
  /** Working days of one task. */
  days: 1000,
  years: 5,
  links: 20,
  holidays: 150,
  name: 120,
  owner: 60,
  holiday: 60,
  heading: 100,
} as const;
export const VERSION = 1;

export interface Task {
  id: number;
  name: string;
  owner: string;
  /** "2026-12-25"; the earliest day when it waits for others, and then it may be "". */
  start: string;
  /** Working days; 0 is a milestone. */
  days: number;
  /** How much is done, from 0 to 100. */
  done: number;
  /** The tasks that must end first. */
  after: number[];
}

export const SCALES = ["auto", "day", "week", "month"] as const;
export type Scale = (typeof SCALES)[number];

export interface Plan {
  heading: string;
  tasks: Task[];
  /** Sunday to Saturday: true on days nobody works. */
  daysOff: boolean[];
  holidays: { date: string; name: string }[];
  scale: Scale;
  critical: boolean;
  /** A line at today's date. */
  today: boolean;
  /** Shows who does each task, and gives each a colour. */
  owners: boolean;
  paper: ChartPaper;
  turn: ChartTurn;
}

export const emptyPlan = (): Plan => ({
  heading: "",
  tasks: [],
  daysOff: [true, false, false, false, false, false, true],
  holidays: [],
  scale: "auto",
  critical: true,
  today: false,
  owners: true,
  paper: "a4",
  turn: "auto",
});

// ---- Days ---------------------------------------------------------------------------------------

const DAY = 86_400_000;

/** The number of a date such as "2026-12-25", or null when there is no such day. */
export function toDay(date: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const time = Date.parse(`${date}T00:00:00Z`);
  // Some engines read 30 February as 2 March.
  return Number.isNaN(time) || fromDay(time / DAY) !== date ? null : time / DAY;
}
export const fromDay = (day: number) => new Date(day * DAY).toISOString().slice(0, 10);
/** 0 is Sunday; 1 January 1970 was a Thursday. */
export const weekday = (day: number) => (((day + 4) % 7) + 7) % 7;

export const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;
export const WEEKDAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;

/** "5 Jan 2026", which no country reads another way. */
export function showDay(day: number): string {
  const [year, month, date] = fromDay(day).split("-").map(Number);
  return `${date} ${MONTHS[(month ?? 1) - 1]} ${year}`;
}

/** Tells which days nobody works. */
export function dayOff(plan: Pick<Plan, "daysOff" | "holidays">): (day: number) => boolean {
  const holidays = new Set(plan.holidays.map((holiday) => toDay(holiday.date)));
  return (day) => plan.daysOff[weekday(day)] === true || holidays.has(day);
}

// ---- When everything happens --------------------------------------------------------------------

export interface Slot {
  /** The first and the last day of the task. */
  start: number;
  end: number;
  /** Working days it can slip without moving the end of the plan. */
  slack: number;
}

export interface Schedule {
  slots: Map<number, Slot>;
  first: number;
  last: number;
}

export const TOO_LONG = `The plan is longer than ${LIMITS.years} years. Check the dates and the numbers of days.`;
export const NEVER = "Every day is a day off. Untick at least one day of the week.";

/** The tasks so that each comes after those it waits for; null when some wait in a circle. */
export function inOrder(tasks: readonly Pick<Task, "id" | "after">[]): number[] | null {
  const waiting = new Map(tasks.map((task) => [task.id, task.after.length]));
  const next = new Map<number, number[]>();
  for (const task of tasks)
    for (const id of task.after) next.set(id, [...(next.get(id) ?? []), task.id]);
  const order = tasks.flatMap((task) => (task.after.length === 0 ? [task.id] : []));
  for (let at = 0; at < order.length; at++)
    for (const id of next.get(order[at] ?? 0) ?? []) {
      const left = (waiting.get(id) ?? 0) - 1;
      waiting.set(id, left);
      if (left === 0) order.push(id);
    }
  return order.length === tasks.length ? order : null;
}

/**
 * Places every task on the first days it can have, then goes back from the end to find what may slip.
 * Work is counted along the working days alone: a task starts at a boundary between two of them and
 * ends `days` boundaries later, so days off need no thought. A milestone takes none.
 */
export function schedule(plan: Plan): Schedule | { error: string } {
  const { tasks } = plan;
  const own = new Map(tasks.map((task) => [task.id, task.start === "" ? null : toDay(task.start)]));
  const starts = [...own.values()].filter((day) => day !== null);
  if (starts.length === 0) return { error: "Give at least one task a start date." };
  const base = Math.min(...starts);
  const span = LIMITS.years * 366;
  if (Math.max(...starts) - base > span) return { error: TOO_LONG };
  const isOff = dayOff(plan);
  /** The working days, and how many of them come before each day. */
  const days: number[] = [];
  const before: number[] = [];
  for (let day = base; day <= base + span; day++) {
    before.push(days.length);
    if (!isOff(day)) days.push(day);
  }
  if (days.length === 0) return { error: NEVER };

  const byId = new Map(tasks.map((task) => [task.id, task]));
  const order = inOrder(tasks);
  if (!order) return { error: "Some tasks wait for each other in a circle." };
  const begin = new Map<number, number>();
  const finish = new Map<number, number>();
  const slots = new Map<number, Slot>();
  for (const id of order) {
    const task = byId.get(id);
    if (!task) continue;
    const earliest = own.get(id) ?? null;
    const typed = earliest === null ? -1 : (before[earliest - base] ?? 0);
    const waits = Math.max(-1, ...task.after.map((other) => finish.get(other) ?? 0));
    const from = Math.max(typed, waits, 0);
    const to = from + task.days;
    begin.set(id, from);
    finish.set(id, to);
    if (task.days === 0) {
      // A milestone is on the date it was given, also on a Sunday, or on the day the last task ends.
      const ends = task.after.map((other) => slots.get(other)?.end ?? base);
      const day = earliest !== null && typed >= waits ? earliest : Math.max(...ends);
      slots.set(id, { start: day, end: day, slack: 0 });
      continue;
    }
    const [start, end] = [days[from], days[to - 1]];
    if (typeof start === "undefined" || typeof end === "undefined") return { error: TOO_LONG };
    slots.set(id, { start, end, slack: 0 });
  }

  const whole = Math.max(...finish.values());
  const latest = new Map<number, number>();
  for (const id of [...order].reverse()) {
    const task = byId.get(id);
    const slot = slots.get(id);
    if (!task || !slot) continue;
    const begins = (latest.get(id) ?? whole) - task.days;
    slot.slack = begins - (begin.get(id) ?? 0);
    for (const other of task.after) latest.set(other, Math.min(latest.get(other) ?? whole, begins));
  }
  const all = [...slots.values()];
  return {
    slots,
    first: Math.min(...all.map((slot) => slot.start)),
    last: Math.max(...all.map((slot) => slot.end)),
  };
}

// ---- Changing it --------------------------------------------------------------------------------

/** Everything that waits for a task, by any number of steps. */
export function waitingFor(tasks: readonly Task[], id: number): Set<number> {
  const found = new Set<number>();
  const open = [id];
  for (let next = open.pop(); typeof next === "number"; next = open.pop())
    for (const task of tasks)
      if (task.after.includes(next) && !found.has(task.id)) {
        found.add(task.id);
        open.push(task.id);
      }
  return found;
}

/** Adds a task under another one, or at the end. It begins on the same day until told otherwise. */
export function addTask(
  plan: Plan,
  under: number | null,
  today: string,
  days = 5,
): { plan: Plan; id: number } | null {
  if (plan.tasks.length >= LIMITS.tasks) return null;
  const id = nextId(plan.tasks);
  const at = plan.tasks.findIndex((task) => task.id === under);
  const place = at < 0 ? plan.tasks.length : at + 1;
  const above = plan.tasks[place - 1];
  const made = schedule(plan);
  const slot = above && !("error" in made) ? made.slots.get(above.id) : null;
  const task: Task = {
    id,
    name: "",
    owner: "",
    start: slot ? fromDay(slot.start) : above?.start || today,
    days,
    done: 0,
    after: [],
  };
  return {
    plan: { ...plan, tasks: [...plan.tasks.slice(0, place), task, ...plan.tasks.slice(place)] },
    id,
  };
}

export function editTask(
  plan: Plan,
  id: number,
  change: Partial<Omit<Task, "id" | "after">>,
): Plan {
  return {
    ...plan,
    tasks: plan.tasks.map((task) => {
      if (task.id !== id) return task;
      const next = { ...task, ...change };
      // Without anything to wait for, a task needs a day of its own.
      return next.start === "" && next.after.length === 0 ? { ...next, start: task.start } : next;
    }),
  };
}

/** Makes a task wait for another one. Its own date goes, so that it follows. Null when it cannot. */
export function link(plan: Plan, id: number, other: number): Plan | null {
  const task = plan.tasks.find((one) => one.id === id);
  if (!task || id === other || task.after.includes(other) || task.after.length >= LIMITS.links)
    return null;
  if (waitingFor(plan.tasks, id).has(other)) return null;
  return {
    ...plan,
    tasks: plan.tasks.map((one) =>
      one.id === id ? { ...one, after: [...one.after, other], start: "" } : one,
    ),
  };
}

/** Where tasks are now, for those that would lose the only thing that says when they are. */
function pinned(plan: Plan, tasks: Task[], today: string): Plan {
  const made = schedule(plan);
  return {
    ...plan,
    tasks: tasks.map((task) => {
      if (task.start !== "" || task.after.length > 0) return task;
      const slot = "error" in made ? null : made.slots.get(task.id);
      return { ...task, start: slot ? fromDay(slot.start) : today };
    }),
  };
}

/** A task no longer waits for another; it stays where it is. */
export const unlink = (plan: Plan, id: number, other: number, today: string): Plan =>
  pinned(
    plan,
    plan.tasks.map((task) =>
      task.id === id ? { ...task, after: task.after.filter((one) => one !== other) } : task,
    ),
    today,
  );

/** Takes a task out. What waited for it waits for what it waited for. */
export function removeTask(plan: Plan, id: number, today: string): Plan {
  const gone = plan.tasks.find((task) => task.id === id);
  if (!gone) return plan;
  return pinned(
    plan,
    plan.tasks
      .filter((task) => task.id !== id)
      .map((task) =>
        task.after.includes(id)
          ? {
              ...task,
              after: [...new Set([...task.after.filter((one) => one !== id), ...gone.after])].slice(
                0,
                LIMITS.links,
              ),
            }
          : task,
      ),
    today,
  );
}

/** Moves a task one row up or down; null at the edge. */
export function moveTask(plan: Plan, id: number, by: -1 | 1): Plan | null {
  const at = plan.tasks.findIndex((task) => task.id === id);
  const [here, there] = [plan.tasks[at], plan.tasks[at + by]];
  if (!here || !there) return null;
  const tasks = [...plan.tasks];
  tasks[at] = there;
  tasks[at + by] = here;
  return { ...plan, tasks };
}

export const nameOf = (task: Task) =>
  task.name.trim() || (task.days === 0 ? "Milestone without a name" : "Task without a name");

// ---- Reading saved work -------------------------------------------------------------------------

export function readPlan(data: unknown): Plan {
  const from = asRecord<Plan>(data);
  const date = (value: unknown) => {
    const text = asText(value, 10);
    if (toDay(text) === null) throw new BadWork();
    return text;
  };
  const tasks = uniqueIds(
    asList(from.tasks, LIMITS.tasks, (item): Task => {
      const task = asRecord<Task>(item);
      const after = asList(task.after, LIMITS.links, (id) => asWhole(id, 1, MAX_ID));
      const start = task.start === "" && after.length > 0 ? "" : date(task.start);
      return {
        id: asWhole(task.id, 1, MAX_ID),
        name: asText(task.name, LIMITS.name),
        owner: asText(task.owner, LIMITS.owner),
        start,
        days: asWhole(task.days, 0, LIMITS.days),
        done: asWhole(task.done, 0, 100),
        after,
      };
    }),
  );
  const ids = new Set(tasks.map((task) => task.id));
  for (const { after } of tasks)
    if (new Set(after).size !== after.length || after.some((id) => !ids.has(id)))
      throw new BadWork();
  if (!inOrder(tasks)) throw new BadWork();
  const daysOff = asList(from.daysOff, 7, asFlag);
  if (daysOff.length !== 7) throw new BadWork();
  return {
    heading: asText(from.heading, LIMITS.heading),
    tasks,
    daysOff,
    holidays: asList(from.holidays, LIMITS.holidays, (item) => {
      const holiday = asRecord<Plan["holidays"][number]>(item);
      return { date: date(holiday.date), name: asText(holiday.name, LIMITS.holiday) };
    }),
    scale: asOneOf(from.scale, SCALES),
    critical: asFlag(from.critical),
    today: asFlag(from.today),
    owners: asFlag(from.owners),
    paper: asOneOf(from.paper, Object.keys(CHART_PAPERS) as ChartPaper[]),
    turn: asOneOf(from.turn, CHART_TURNS),
  };
}
