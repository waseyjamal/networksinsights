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

// The week of "School Timetable Maker" (ADR 0096): one bell schedule for the school, its classes, and
// a lesson for a class at a day and period. The timetables of teachers and rooms are never typed: they
// are read out of the lessons, and so is every clash. Pure.

export const LIMITS = {
  classes: 40,
  /** Lessons in a day, and rows with the breaks. */
  periods: 12,
  rows: 18,
  className: 40,
  periodName: 30,
  subject: 40,
  teacher: 60,
  room: 40,
  school: 100,
  term: 60,
} as const;
export const VERSION = 1;

export interface Period {
  id: number;
  name: string;
  /** "08:30", or "" when times are not wanted. */
  from: string;
  to: string;
  /** Nobody has a lesson: a break, an assembly, lunch. */
  rest: boolean;
}

export interface Lesson {
  subject: string;
  teacher: string;
  room: string;
}
/** A place in the week of a class; days count from Sunday, 0 to 6. */
export interface Place {
  class: number;
  day: number;
  period: number;
}
export type Entry = Place & Lesson;

export interface Timetable {
  school: string;
  term: string;
  /** Sunday to Saturday: true on school days. */
  days: boolean[];
  sundayFirst: boolean;
  periods: Period[];
  classes: { id: number; name: string }[];
  lessons: Entry[];
  colors: boolean;
  /** The days down the side and the periods across. */
  daysDown: boolean;
  /** Times as 1:15 and not 13:15. */
  twelve: boolean;
  paper: ChartPaper;
  turn: ChartTurn;
}

export const DAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;

// ---- The day ------------------------------------------------------------------------------------

const minutesOf = (time: string) => {
  const [hours, minutes] = time.split(":").map(Number);
  return (hours ?? 0) * 60 + (minutes ?? 0);
};
const timeOf = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
export const isTime = (text: string) => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(text);

export interface DayShape {
  start: string;
  lessons: number;
  minutes: number;
  /** After which lesson the break comes; 0 is no break. */
  breakAfter: number;
  breakMinutes: number;
}

/** The periods of a day from its shape, or null when it would run past midnight. */
export function makeDay(shape: DayShape): Period[] | null {
  let at = minutesOf(shape.start);
  const periods: Period[] = [];
  const add = (name: string, minutes: number, rest: boolean) => {
    periods.push({
      id: periods.length + 1,
      name,
      from: timeOf(at),
      to: timeOf(at + minutes),
      rest,
    });
    at += minutes;
  };
  for (let lesson = 1; lesson <= Math.min(shape.lessons, LIMITS.periods); lesson++) {
    add(String(lesson), shape.minutes, false);
    if (lesson === shape.breakAfter && lesson < shape.lessons)
      add("Break", shape.breakMinutes, true);
  }
  return at < 24 * 60 ? periods : null;
}

export const FIRST_DAY: DayShape = {
  start: "08:30",
  lessons: 8,
  minutes: 40,
  breakAfter: 4,
  breakMinutes: 30,
};

export const emptyTimetable = (): Timetable => ({
  school: "",
  term: "",
  days: [false, true, true, true, true, true, false],
  sundayFirst: false,
  periods: makeDay(FIRST_DAY) ?? [],
  classes: [],
  lessons: [],
  colors: true,
  daysDown: false,
  twelve: false,
  paper: "a4",
  turn: "auto",
});

/** The school days in the order they are shown. */
export const schoolDays = (table: Pick<Timetable, "days" | "sundayFirst">): number[] =>
  (table.sundayFirst ? [0, 1, 2, 3, 4, 5, 6] : [1, 2, 3, 4, 5, 6, 0]).filter(
    (day) => table.days[day] === true,
  );

/** "8:30–9:10", or "" when a time is missing. */
export function showTimes(period: Period, twelve: boolean): string {
  if (period.from === "" || period.to === "") return "";
  const show = (time: string) => {
    const [hours = 0, minutes = 0] = time.split(":").map(Number);
    const hour = twelve ? hours % 12 || 12 : hours;
    return `${hour}:${String(minutes).padStart(2, "0")}`;
  };
  return `${show(period.from)}–${show(period.to)}`;
}

/** What is wrong with the times of the day, or null. */
export function timeProblem(periods: readonly Period[]): string | null {
  const nameOf = (period: Period) =>
    period.rest ? period.name || "a break" : `period ${period.name}`;
  let last: Period | null = null;
  for (const period of periods) {
    if (period.from === "" || period.to === "") continue;
    if (period.to <= period.from) return `The times of ${nameOf(period)} end before they begin.`;
    if (last && period.from < last.to)
      return `The times of ${nameOf(period)} begin before ${nameOf(last)} has ended.`;
    last = period;
  }
  return null;
}

export function addPeriod(table: Timetable, rest: boolean): Timetable | null {
  const lessons = table.periods.filter((period) => !period.rest).length;
  if (table.periods.length >= LIMITS.rows || (!rest && lessons >= LIMITS.periods)) return null;
  const last = table.periods.at(-1);
  const length =
    last && isTime(last.from) && isTime(last.to) ? minutesOf(last.to) - minutesOf(last.from) : 0;
  const end = last && isTime(last.to) ? minutesOf(last.to) + length : 0;
  const period: Period = {
    id: nextId(table.periods),
    name: rest ? "Break" : String(lessons + 1),
    from: length > 0 && end < 1440 ? (last?.to ?? "") : "",
    to: length > 0 && end < 1440 ? timeOf(end) : "",
    rest,
  };
  return { ...table, periods: [...table.periods, period] };
}

export function editPeriod(
  table: Timetable,
  id: number,
  change: Partial<Omit<Period, "id">>,
): Timetable {
  const periods = table.periods.map((period) =>
    period.id === id ? { ...period, ...change } : period,
  );
  // A break has no lessons.
  const lessons = change.rest
    ? table.lessons.filter((lesson) => lesson.period !== id)
    : table.lessons;
  return { ...table, periods, lessons };
}

export const removePeriod = (table: Timetable, id: number): Timetable => ({
  ...table,
  periods: table.periods.filter((period) => period.id !== id),
  lessons: table.lessons.filter((lesson) => lesson.period !== id),
});

export function movePeriod(table: Timetable, id: number, by: -1 | 1): Timetable | null {
  const at = table.periods.findIndex((period) => period.id === id);
  const [here, there] = [table.periods[at], table.periods[at + by]];
  if (!here || !there) return null;
  const periods = [...table.periods];
  periods[at] = there;
  periods[at + by] = here;
  return { ...table, periods };
}

/** Another day for the school. Lessons stay with the first, second, … period, as far as there are. */
export function reshape(table: Timetable, periods: readonly Period[]): Timetable {
  const taught = (list: readonly Period[]) =>
    list.filter((period) => !period.rest).map(({ id }) => id);
  const next = taught(periods);
  const moved = new Map(taught(table.periods).map((id, index) => [id, next[index] ?? null]));
  return {
    ...table,
    periods: [...periods],
    lessons: table.lessons.flatMap((lesson) => {
      const period = moved.get(lesson.period) ?? null;
      return period === null ? [] : [{ ...lesson, period }];
    }),
  };
}

// ---- Classes and lessons ------------------------------------------------------------------------

/** Adds classes from "6A, 6B, 7A"; names there already are skipped. */
export function addClasses(table: Timetable, text: string): { table: Timetable; added: number[] } {
  const classes = [...table.classes];
  const added: number[] = [];
  for (const part of text.split(/[,;\n]/)) {
    const name = part.replace(/\s+/g, " ").trim().slice(0, LIMITS.className);
    const known = classes.some((one) => keyOf(one.name) === keyOf(name));
    if (name === "" || known || classes.length >= LIMITS.classes) continue;
    const id = nextId(classes);
    classes.push({ id, name });
    added.push(id);
  }
  return { table: { ...table, classes }, added };
}

export const removeClass = (table: Timetable, id: number): Timetable => ({
  ...table,
  classes: table.classes.filter((one) => one.id !== id),
  lessons: table.lessons.filter((lesson) => lesson.class !== id),
});

const isAt = (lesson: Entry, place: Place) =>
  lesson.class === place.class && lesson.day === place.day && lesson.period === place.period;

export const lessonAt = (table: Timetable, place: Place): Entry | null =>
  table.lessons.find((lesson) => isAt(lesson, place)) ?? null;

/** Puts a lesson in a place, or takes it away when nothing is in it. */
export function setLesson(table: Timetable, place: Place, lesson: Lesson): Timetable {
  const lessons = table.lessons.filter((one) => !isAt(one, place));
  const empty = [lesson.subject, lesson.teacher, lesson.room].every((text) => text.trim() === "");
  const { subject, teacher, room } = lesson;
  const { class: of, day, period } = place;
  if (!empty) lessons.push({ class: of, day, period, subject, teacher, room });
  return { ...table, lessons };
}

/** The same lesson in this period on every school day. */
export function everyDay(table: Timetable, place: Place): Timetable {
  const lesson = lessonAt(table, place);
  if (!lesson) return table;
  return schoolDays(table).reduce((next, day) => setLesson(next, { ...place, day }, lesson), table);
}

/** The different lessons a class has, the most frequent first, with how many a week. */
export function lessonKinds(table: Timetable, id: number): (Lesson & { count: number })[] {
  const kinds = new Map<string, Lesson & { count: number }>();
  for (const { class: of, day, subject, teacher, room } of table.lessons) {
    if (of !== id || table.days[day] !== true) continue;
    const key = [subject, teacher, room].map(keyOf).join("\n");
    const known = kinds.get(key);
    if (known) known.count++;
    else kinds.set(key, { subject, teacher, room, count: 1 });
  }
  return [...kinds.values()].sort(
    (a, b) => b.count - a.count || a.subject.localeCompare(b.subject, "en"),
  );
}

// ---- Teachers, rooms and clashes ----------------------------------------------------------------

/** Two spellings of one name: capitals, spaces and dots do not count. */
export const keyOf = (text: string) =>
  text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[.\s]+/g, " ")
    .trim();

export const WHO = ["teacher", "room"] as const;
export type Who = (typeof WHO)[number];

/** Two teachers for one lesson are "Rao / Hill"; a slash can be part of the name of a room. */
const namesIn = (lesson: Lesson, who: Who) =>
  (who === "teacher" ? lesson.teacher.split(/[/&+;]/) : lesson.room.split(/[&+;]/))
    .map((name) => name.replace(/\s+/g, " ").trim())
    .filter((name) => name !== "");

/** Everyone who teaches, or every room, as first written, in order. */
export function namesOf(table: Timetable, who: Who): string[] {
  const names = new Map<string, string>();
  for (const lesson of table.lessons)
    for (const name of namesIn(lesson, who))
      if (!names.has(keyOf(name))) names.set(keyOf(name), name);
  return [...names.values()].sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
}

/** Classes taught together: the same subject, teacher and room, with neither of them left out. */
const isShared = (lessons: readonly Lesson[]) => {
  const same = new Set(
    lessons.map((one) => [one.subject, one.teacher, one.room].map(keyOf).join("\n")),
  );
  return (
    same.size === 1 && lessons.every((one) => keyOf(one.teacher) !== "" && keyOf(one.room) !== "")
  );
};

export interface Clash {
  who: Who;
  name: string;
  day: number;
  period: number;
  classes: number[];
}

/** Every teacher and room that is in two places at once, in the order of the week. */
export function clashes(table: Timetable): Clash[] {
  const days = schoolDays(table);
  const slots = new Map<string, { clash: Clash; lessons: Lesson[] }>();
  for (const lesson of table.lessons) {
    if (table.days[lesson.day] !== true) continue;
    // Someone named twice in one lesson is there once.
    for (const who of WHO)
      for (const [key, name] of new Map(namesIn(lesson, who).map((name) => [keyOf(name), name]))) {
        const slot = `${who}\n${key}\n${lesson.day}\n${lesson.period}`;
        const { day, period } = lesson;
        const found = slots.get(slot) ?? {
          clash: { who, name, day, period, classes: [] },
          lessons: [],
        };
        found.clash.classes.push(lesson.class);
        found.lessons.push(lesson);
        slots.set(slot, found);
      }
  }
  const order = new Map(table.periods.map((period, index) => [period.id, index]));
  return [...slots.values()]
    .filter(({ lessons }) => lessons.length > 1 && !isShared(lessons))
    .map(({ clash }) => clash)
    .sort(
      (a, b) =>
        days.indexOf(a.day) - days.indexOf(b.day) ||
        (order.get(a.period) ?? 0) - (order.get(b.period) ?? 0) ||
        a.who.localeCompare(b.who),
    );
}

const listed = (names: readonly string[]) => new Intl.ListFormat("en").format(names);

export function clashWords(table: Timetable, clash: Clash): string {
  const period = table.periods.find((one) => one.id === clash.period);
  const classes = clash.classes.map((id) => table.classes.find((one) => one.id === id)?.name ?? "");
  const what = clash.who === "teacher" ? clash.name : `Room ${clash.name}`;
  return `${DAYS[clash.day]}, period ${period?.name ?? ""}: ${what} is in ${listed(classes)} at once.`;
}

// ---- What is shown ------------------------------------------------------------------------------

export type View = { of: "class"; id: number } | { of: Who; name: string };

/** One place of a timetable as it is shown: a heading and the lines under it. */
export interface Shown {
  title: string;
  lines: string[];
  /** What the colour stands for. */
  subject: string;
}

export const viewTitle = (table: Timetable, view: View) =>
  view.of === "class" ? (table.classes.find((one) => one.id === view.id)?.name ?? "") : view.name;

/** The lessons of a view at one place of the week, in the order of the classes. */
export function lessonsAt(table: Timetable, view: View, day: number, period: number): Entry[] {
  const order = new Map(table.classes.map((one, index) => [one.id, index]));
  return table.lessons
    .filter(
      (lesson) =>
        lesson.day === day &&
        lesson.period === period &&
        (view.of === "class"
          ? lesson.class === view.id
          : namesIn(lesson, view.of).some((name) => keyOf(name) === keyOf(view.name))),
    )
    .sort((a, b) => (order.get(a.class) ?? 0) - (order.get(b.class) ?? 0));
}

/** What a class, a teacher or a room has at one place of the week. */
export function shownAt(table: Timetable, view: View, day: number, period: number): Shown | null {
  const mine = lessonsAt(table, view, day, period);
  if (view.of === "class") {
    const [lesson] = mine;
    return lesson
      ? {
          title: lesson.subject.trim() || lesson.teacher.trim() || lesson.room.trim(),
          lines: (lesson.subject.trim() ? [lesson.teacher, lesson.room] : []).filter(
            (line) => line.trim() !== "",
          ),
          subject: lesson.subject,
        }
      : null;
  }
  const [first] = mine;
  if (!first) return null;
  const each = (part: (lesson: Entry) => string) =>
    [...new Map(mine.map((one) => [keyOf(part(one)), part(one).trim()])).values()]
      .filter((text) => text !== "")
      .join(", ");
  return {
    title: mine
      .map((one) => table.classes.find(({ id }) => id === one.class)?.name ?? "")
      .join(", "),
    lines: [
      each((one) => one.subject),
      each((one) => (view.of === "teacher" ? one.room : one.teacher)),
    ].filter((line) => line !== ""),
    subject: first.subject,
  };
}

/** Lessons a week of a view. */
export function lessonCount(table: Timetable, view: View): number {
  let count = 0;
  for (const day of schoolDays(table))
    for (const period of table.periods)
      if (!period.rest && shownAt(table, view, day, period.id)) count++;
  return count;
}

export const viewsOf = (table: Timetable, of: View["of"]): View[] =>
  of === "class"
    ? table.classes.map(({ id }) => ({ of, id }))
    : namesOf(table, of).map((name) => ({ of, name }));

// ---- Reading saved work -------------------------------------------------------------------------

export function readTimetable(data: unknown): Timetable {
  const from = asRecord<Timetable>(data);
  const time = (value: unknown) => {
    const text = asText(value, 5);
    if (text !== "" && !isTime(text)) throw new BadWork();
    return text;
  };
  const periods = uniqueIds(
    asList(from.periods, LIMITS.rows, (item): Period => {
      const period = asRecord<Period>(item);
      return {
        id: asWhole(period.id, 1, MAX_ID),
        name: asText(period.name, LIMITS.periodName),
        from: time(period.from),
        to: time(period.to),
        rest: asFlag(period.rest),
      };
    }),
  );
  if (periods.filter((period) => !period.rest).length > LIMITS.periods) throw new BadWork();
  const classes = uniqueIds(
    asList(from.classes, LIMITS.classes, (item) => {
      const one = asRecord<Timetable["classes"][number]>(item);
      return { id: asWhole(one.id, 1, MAX_ID), name: asText(one.name, LIMITS.className) };
    }),
  );
  const taught = new Set(periods.flatMap((period) => (period.rest ? [] : [period.id])));
  const known = new Set(classes.map((one) => one.id));
  const places = new Set<string>();
  const lessons = asList(from.lessons, LIMITS.classes * LIMITS.periods * 7, (item): Entry => {
    const lesson = asRecord<Entry>(item);
    const entry = {
      class: asWhole(lesson.class, 1, MAX_ID),
      day: asWhole(lesson.day, 0, 6),
      period: asWhole(lesson.period, 1, MAX_ID),
      subject: asText(lesson.subject, LIMITS.subject),
      teacher: asText(lesson.teacher, LIMITS.teacher),
      room: asText(lesson.room, LIMITS.room),
    };
    const place = `${entry.class} ${entry.day} ${entry.period}`;
    if (!known.has(entry.class) || !taught.has(entry.period) || places.has(place))
      throw new BadWork();
    places.add(place);
    return entry;
  });
  const days = asList(from.days, 7, asFlag);
  if (days.length !== 7) throw new BadWork();
  return {
    school: asText(from.school, LIMITS.school),
    term: asText(from.term, LIMITS.term),
    days,
    sundayFirst: asFlag(from.sundayFirst),
    periods,
    classes,
    lessons,
    colors: asFlag(from.colors),
    daysDown: asFlag(from.daysDown),
    twelve: asFlag(from.twelve),
    paper: asOneOf(from.paper, Object.keys(CHART_PAPERS) as ChartPaper[]),
    turn: asOneOf(from.turn, CHART_TURNS),
  };
}
