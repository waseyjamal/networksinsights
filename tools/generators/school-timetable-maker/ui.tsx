import { missingWords } from "@networksinsights/tool-sdk/chart";
import {
  Alert,
  Button,
  CellGrid,
  ChartButtons,
  ChartView,
  Checkbox,
  createWorkerClient,
  Input,
  openDeviceStore,
  PaperFields,
  SavedWorkBar,
  Select,
  useChartFiles,
  useObjectUrl,
  usePreview,
  useSavedWork,
  WorkerJobError,
} from "@ui";
import { useMemo, useState } from "react";
import {
  addClasses,
  addPeriod,
  clashes,
  clashWords,
  DAYS,
  type DayShape,
  editPeriod,
  emptyTimetable,
  everyDay,
  FIRST_DAY,
  isTime,
  type Job,
  type JobResult,
  keyOf,
  type Lesson,
  LIMITS,
  lessonAt,
  lessonCount,
  lessonKinds,
  lessonsAt,
  makeDay,
  movePeriod,
  namesOf,
  type Place,
  type Print,
  readTimetable,
  removeClass,
  removePeriod,
  reshape,
  schoolDays,
  setLesson,
  shownAt,
  showTimes,
  type Timetable,
  timeProblem,
  VERSION,
  type View,
  viewsOf,
  viewTitle,
} from "./logic";

// The workspace of School Timetable Maker: name the classes, choose a place in the week and say what
// is taught there. Clashes are found here after every change; worker.ts draws the page to print. The
// timetable is kept in this browser (ADR 0086, ADR 0096).

const client = createWorkerClient<Job, JobResult>(
  () => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }),
);

const draw = async ({ table, view }: { table: Timetable; view: View }) => {
  const result = await client.run({ kind: "preview", table, view });
  return result.kind === "preview" ? result : null;
};

const NO_LESSON: Lesson = { subject: "", teacher: "", room: "" };
/** Monday first. */
const WEEK = [1, 2, 3, 4, 5, 6, 0] as const;
const SHOWN_CLASHES = 8;

const fileName = (table: Timetable) => table.school.trim() || "timetable";
const keyOfView = (view: View) =>
  view.of === "class" ? `class:${view.id}` : `${view.of}:${view.name}`;
const plural = (count: number, one: string) => `${count} ${one}${count === 1 ? "" : "s"}`;
const kindWords = (lesson: Lesson) =>
  [lesson.subject, lesson.teacher, lesson.room].filter((part) => part.trim() !== "").join(", ");

export default function ToolUi() {
  const store = useMemo(() => openDeviceStore("school-timetable-maker"), []);
  const { work, change, ready, bar } = useSavedWork<Timetable>({
    store,
    tool: "school-timetable-maker",
    version: VERSION,
    empty: emptyTimetable,
    read: readTimetable,
    fileName,
  });
  const [wanted, setWanted] = useState("");
  const [cell, setCell] = useState<{ day: number; period: number } | null>(null);
  const [typed, setTyped] = useState("");
  const [shape, setShape] = useState<DayShape>(FIRST_DAY);
  const [print, setPrint] = useState<Print>("shown");
  const files = useChartFiles();

  const days = schoolDays(work);
  const views = useMemo(
    () => (["class", "teacher", "room"] as const).map((of) => ({ of, views: viewsOf(work, of) })),
    [work],
  );
  const all = views.flatMap((group) => group.views);
  const view = all.find((one) => keyOfView(one) === wanted) ?? all[0] ?? null;
  const problems = useMemo(() => clashes(work), [work]);
  const preview = usePreview(
    draw,
    view && days.length > 0 && work.periods.length > 0 ? { table: work, view } : null,
    [work, view && keyOfView(view)],
  );
  const shown = preview.result;
  const picture = useObjectUrl(shown?.picture);
  const missing = shown ? missingWords(shown.missing) : null;
  const wrongTimes = timeProblem(work.periods);

  const period = cell && work.periods.find((one) => one.id === cell.period && !one.rest);
  const place: Place | null =
    view?.of === "class" && cell && period && days.includes(cell.day)
      ? { class: view.id, ...cell }
      : null;
  const lesson = (place && lessonAt(work, place)) ?? NO_LESSON;
  const kinds = view?.of === "class" ? lessonKinds(work, view.id) : [];
  const put = (next: Lesson, key?: string) => place && change(setLesson(work, place, next), key);
  const taught = work.periods.filter((one) => !one.rest);

  /** The place after this one, down the day and then on to the next. */
  const step = () => {
    if (!cell) return;
    const row = taught.findIndex((one) => one.id === cell.period) + 1;
    const next = taught[row];
    if (next) setCell({ day: cell.day, period: next.id });
    else {
      const day = days[days.indexOf(cell.day) + 1];
      if (typeof day === "number" && taught[0]) setCell({ day, period: taught[0].id });
    }
  };
  const isClash = (day: number, one: number) =>
    problems.filter(
      (clash) =>
        clash.day === day &&
        clash.period === one &&
        (view?.of === "class"
          ? clash.classes.includes(view.id)
          : clash.who === view?.of && keyOf(clash.name) === keyOf(view.name)),
    );
  const here = place ? isClash(place.day, place.period) : [];
  const addNamed = () => {
    const { table, added } = addClasses(work, typed);
    if (added.length > 0) {
      change(table);
      setWanted(`class:${added[0]}`);
      setTyped("");
    }
  };
  const daily = makeDay(shape);

  return (
    <>
      <SavedWorkBar id="school-timetable-maker-work" what="timetable" state={bar} />
      <div className="grid items-end gap-3 sm:grid-cols-[1fr_auto]">
        <Input
          id="school-timetable-maker-classes"
          label="Add classes, such as 6A, 6B, 7A"
          maxLength={500}
          disabled={!ready}
          value={typed}
          onChange={(event) => setTyped(event.target.value)}
          onKeyDown={(event) => event.key === "Enter" && addNamed()}
        />
        <Button
          variant={work.classes.length === 0 ? "primary" : "secondary"}
          disabled={!ready || typed.trim() === "" || work.classes.length >= LIMITS.classes}
          onClick={addNamed}
        >
          Add
        </Button>
      </div>

      {view && (
        <Select
          id="school-timetable-maker-view"
          label="Timetable of"
          value={keyOfView(view)}
          onChange={(event) => setWanted(event.target.value)}
        >
          {views.map(
            (group) =>
              group.views.length > 0 && (
                <optgroup
                  key={group.of}
                  label={{ class: "Classes", teacher: "Teachers", room: "Rooms" }[group.of]}
                >
                  {group.views.map((one) => (
                    <option key={keyOfView(one)} value={keyOfView(one)}>
                      {viewTitle(work, one) || "No name yet"}
                    </option>
                  ))}
                </optgroup>
              ),
          )}
        </Select>
      )}

      {problems.length > 0 && (
        <Alert tone="warning" id="school-timetable-maker-clashes">
          <span className="block font-semibold">
            {`${problems.length.toLocaleString("en")} ${problems.length === 1 ? "clash" : "clashes"}`}
          </span>
          {problems.slice(0, SHOWN_CLASHES).map((clash) => (
            <span className="block" key={`${clash.who}-${clash.name}-${clash.day}-${clash.period}`}>
              {clashWords(work, clash)}
            </span>
          ))}
          {problems.length > SHOWN_CLASHES && (
            <span className="block">{`And ${problems.length - SHOWN_CLASHES} more.`}</span>
          )}
        </Alert>
      )}

      {view && days.length > 0 && taught.length > 0 && (
        <>
          <CellGrid
            id="school-timetable-maker-grid"
            label={`Timetable of ${viewTitle(work, view)}`}
            corner="Period"
            columns={days.map((day) => DAYS[day] ?? "")}
            rows={work.periods.map((one) => ({
              name: one.name,
              note: showTimes(one, work.twelve),
              cells: days.map((day) => {
                if (one.rest) return { title: one.name, label: one.name, fixed: true };
                const at = shownAt(work, view, day, one.id);
                const clash = isClash(day, one.id);
                const words = at ? [at.title, ...at.lines].join(", ") : "Nothing yet";
                return {
                  title: at?.title ?? (view.of === "class" ? "+" : "–"),
                  lines: at?.lines,
                  label: `${DAYS[day]}, period ${one.name}: ${words}${clash.length > 0 ? ". Clash" : ""}`,
                  warning: clash.length > 0,
                  // A free hour of a teacher has nothing behind it.
                  fixed: !at && view.of !== "class",
                };
              }),
            }))}
            selected={
              place
                ? {
                    row: work.periods.findIndex((one) => one.id === place.period),
                    column: days.indexOf(place.day),
                  }
                : null
            }
            onSelect={(row, column) => {
              const [day, one] = [days[column], work.periods[row]];
              if (typeof day !== "number" || !one) return;
              setCell({ day, period: one.id });
              // From a teacher or a room, on to the class that is there.
              if (view.of === "class") return;
              const [found] = lessonsAt(work, view, day, one.id);
              if (found) setWanted(`class:${found.class}`);
            }}
          />
          <p className="text-sm text-fg-muted" id="school-timetable-maker-count">
            {`${plural(lessonCount(work, view), "lesson")} a week. ${
              view.of === "class"
                ? "Choose a place to fill it."
                : "This one is made from the timetables of the classes. Choose a lesson to go to its class."
            }`}
          </p>
        </>
      )}

      {place && period && (
        <div className="grid gap-4" id="school-timetable-maker-form">
          <p className="font-medium">{`${DAYS[place.day]}, period ${period.name}`}</p>
          <div className="grid items-start gap-4 sm:grid-cols-3">
            {(
              [
                ["subject", "Subject", LIMITS.subject],
                ["teacher", "Teacher", LIMITS.teacher],
                ["room", "Room", LIMITS.room],
              ] as const
            ).map(([key, label, most]) => (
              <Input
                key={key}
                id={`school-timetable-maker-${key}`}
                label={label}
                hint={key === "teacher" ? "Two of them: Rao / Hill" : undefined}
                maxLength={most}
                autoComplete="off"
                list={`school-timetable-maker-${key}-list`}
                value={lesson[key]}
                onChange={(event) =>
                  put(
                    { ...lesson, [key]: event.target.value },
                    `${key}-${place.class}-${place.day}-${place.period}`,
                  )
                }
              />
            ))}
          </div>
          <datalist id="school-timetable-maker-subject-list">
            {[...new Set(work.lessons.map((one) => one.subject.trim()))].map(
              (name) => name && <option key={name} value={name} />,
            )}
          </datalist>
          {(["teacher", "room"] as const).map((who) => (
            <datalist key={who} id={`school-timetable-maker-${who}-list`}>
              {namesOf(work, who).map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
          ))}
          {here.map((clash) => (
            <p
              className="text-sm text-danger-text"
              key={`${clash.who}-${clash.name}`}
              role="status"
            >
              {clashWords(work, clash)}
            </p>
          ))}
          <div className="ni-workspace__actions">
            <Button size="sm" onClick={step}>
              Next place
            </Button>
            <Button
              size="sm"
              disabled={kindWords(lesson) === ""}
              onClick={() => change(everyDay(work, place))}
            >
              Repeat on every day
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={kindWords(lesson) === ""}
              onClick={() => put(NO_LESSON)}
            >
              Clear
            </Button>
          </div>
          {kinds.length > 0 && (
            <div className="grid gap-2">
              <p className="text-sm font-medium" id="school-timetable-maker-kinds">
                Put in one this class has already, and go on
              </p>
              {/* biome-ignore lint/a11y/useSemanticElements: a fieldset would need a legend inside the flex row; the paragraph above names the group */}
              <div
                className="flex flex-wrap gap-2"
                role="group"
                aria-labelledby="school-timetable-maker-kinds"
              >
                {kinds.map((kind) => (
                  <Button
                    key={kindWords(kind)}
                    size="sm"
                    onClick={() => {
                      const { subject, teacher, room } = kind;
                      put({ subject, teacher, room });
                      step();
                    }}
                  >
                    {`${kindWords(kind)} (${kind.count})`}
                  </Button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {view?.of === "class" && (
        <div className="grid items-end gap-3 sm:grid-cols-[1fr_auto]">
          <Input
            id="school-timetable-maker-class-name"
            label="Name of this class"
            maxLength={LIMITS.className}
            value={viewTitle(work, view)}
            onChange={(event) =>
              change(
                {
                  ...work,
                  classes: work.classes.map((one) =>
                    one.id === view.id ? { ...one, name: event.target.value } : one,
                  ),
                },
                `class-${view.id}`,
              )
            }
          />
          <Button variant="danger" onClick={() => change(removeClass(work, view.id))}>
            Remove this class
          </Button>
        </div>
      )}

      <details>
        <summary className="cursor-pointer font-medium">School days, periods and breaks</summary>
        <div className="grid gap-5 pt-3">
          <fieldset className="grid gap-2">
            <legend className="pb-2 text-sm font-medium">School days</legend>
            <div className="flex flex-wrap gap-x-5 gap-y-2">
              {WEEK.map((day) => (
                <Checkbox
                  key={day}
                  id={`school-timetable-maker-day-${day}`}
                  label={DAYS[day]}
                  disabled={!ready}
                  checked={work.days[day] === true}
                  onChange={(event) =>
                    change({
                      ...work,
                      days: work.days.map((on, index) =>
                        index === day ? event.target.checked : on,
                      ),
                    })
                  }
                />
              ))}
            </div>
            <Checkbox
              id="school-timetable-maker-sunday"
              label="The week begins on Sunday"
              disabled={!ready}
              checked={work.sundayFirst}
              onChange={(event) => change({ ...work, sundayFirst: event.target.checked })}
            />
          </fieldset>
          <fieldset className="grid gap-3">
            <legend className="pb-2 text-sm font-medium">Make a whole day at once</legend>
            <div className="grid items-end gap-3 sm:grid-cols-3">
              <Input
                id="school-timetable-maker-start"
                type="time"
                label="First lesson at"
                value={shape.start}
                onChange={(event) =>
                  isTime(event.target.value) && setShape({ ...shape, start: event.target.value })
                }
              />
              {(
                [
                  ["lessons", "Lessons a day", 1, LIMITS.periods],
                  ["minutes", "Minutes for a lesson", 5, 240],
                  ["breakAfter", "Break after lesson (0 is none)", 0, LIMITS.periods],
                  ["breakMinutes", "Minutes for the break", 5, 240],
                ] as const
              ).map(([key, label, least, most]) => (
                <Select
                  key={key}
                  id={`school-timetable-maker-${key}`}
                  label={label}
                  value={String(shape[key])}
                  onChange={(event) => setShape({ ...shape, [key]: Number(event.target.value) })}
                >
                  {Array.from(
                    { length: (most - least) / (least === 5 ? 5 : 1) + 1 },
                    (_, index) => least + index * (least === 5 ? 5 : 1),
                  ).map((value) => (
                    <option key={value} value={value}>
                      {value}
                    </option>
                  ))}
                </Select>
              ))}
              <Button
                disabled={!ready || !daily}
                onClick={() => daily && change(reshape(work, daily))}
              >
                Use this day
              </Button>
            </div>
            {!daily && (
              <p className="text-sm text-danger-text" role="alert">
                Such a day would end after midnight.
              </p>
            )}
          </fieldset>
          <fieldset className="grid gap-3">
            <legend className="pb-2 text-sm font-medium">The periods, one by one</legend>
            {work.periods.map((one, index) => (
              <div
                className="grid items-end gap-3 sm:grid-cols-[1fr_auto_auto_auto_auto]"
                key={one.id}
              >
                <Input
                  id={`school-timetable-maker-period-${one.id}`}
                  label={`Name, row ${index + 1}`}
                  maxLength={LIMITS.periodName}
                  value={one.name}
                  onChange={(event) =>
                    change(editPeriod(work, one.id, { name: event.target.value }), `name-${one.id}`)
                  }
                />
                {(["from", "to"] as const).map((key) => (
                  <Input
                    key={key}
                    id={`school-timetable-maker-${key}-${one.id}`}
                    type="time"
                    label={key === "from" ? "From" : "To"}
                    value={one[key]}
                    onChange={(event) =>
                      change(
                        editPeriod(work, one.id, { [key]: event.target.value }),
                        `${key}-${one.id}`,
                      )
                    }
                  />
                ))}
                <Checkbox
                  id={`school-timetable-maker-rest-${one.id}`}
                  label="Break"
                  // A break that becomes a lesson would be one lesson too many.
                  disabled={one.rest && taught.length >= LIMITS.periods}
                  checked={one.rest}
                  onChange={(event) =>
                    change(editPeriod(work, one.id, { rest: event.target.checked }))
                  }
                />
                <div className="flex gap-1">
                  {([-1, 1] as const).map((by) => {
                    const moved = movePeriod(work, one.id, by);
                    return (
                      <Button
                        key={by}
                        size="sm"
                        variant="ghost"
                        disabled={!moved}
                        aria-label={`Move row ${index + 1} ${by < 0 ? "up" : "down"}`}
                        onClick={() => moved && change(moved)}
                      >
                        {by < 0 ? "↑" : "↓"}
                      </Button>
                    );
                  })}
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`Remove row ${index + 1}`}
                    onClick={() => change(removePeriod(work, one.id))}
                  >
                    ×
                  </Button>
                </div>
              </div>
            ))}
            <div className="ni-workspace__actions">
              {([false, true] as const).map((rest) => {
                const more = addPeriod(work, rest);
                return (
                  <Button
                    key={String(rest)}
                    size="sm"
                    disabled={!ready || !more}
                    onClick={() => more && change(more)}
                  >
                    {rest ? "Add a break" : "Add a period"}
                  </Button>
                );
              })}
            </div>
          </fieldset>
        </div>
      </details>
      {wrongTimes && <Alert tone="warning">{wrongTimes}</Alert>}

      <div className="grid items-start gap-4 sm:grid-cols-2">
        <Input
          id="school-timetable-maker-school"
          label="Name of the school"
          maxLength={LIMITS.school}
          disabled={!ready}
          value={work.school}
          onChange={(event) => change({ ...work, school: event.target.value }, "school")}
        />
        <Input
          id="school-timetable-maker-term"
          label="Term or year"
          placeholder="Term 2, 2026–27"
          maxLength={LIMITS.term}
          disabled={!ready}
          value={work.term}
          onChange={(event) => change({ ...work, term: event.target.value }, "term")}
        />
      </div>
      <div className="grid gap-2 sm:grid-cols-3">
        {(
          [
            ["colors", "A colour for each subject"],
            ["daysDown", "Days down the side"],
            ["twelve", "Write 1:15, not 13:15"],
          ] as const
        ).map(([key, label]) => (
          <Checkbox
            key={key}
            id={`school-timetable-maker-${key}`}
            label={label}
            disabled={!ready}
            checked={work[key]}
            onChange={(event) => change({ ...work, [key]: event.target.checked })}
          />
        ))}
      </div>

      {shown && view && (
        <ChartView
          id="school-timetable-maker-page"
          label={`How ${viewTitle(work, view) || "this one"} will print`}
          src={picture ?? undefined}
          width={shown.width}
          height={shown.height}
        />
      )}
      {preview.error !== null && (
        <Alert tone="danger">
          {preview.error instanceof WorkerJobError && preview.error.expected
            ? preview.error.message
            : "The timetable could not be drawn. Try again."}
        </Alert>
      )}
      {missing && <Alert tone="warning">{missing}</Alert>}

      <Select
        id="school-timetable-maker-print"
        label="What the PDF holds"
        value={print}
        onChange={(event) => setPrint(event.target.value as Print)}
      >
        <option value="shown">Only the timetable shown</option>
        {views.map(
          (group) =>
            group.views.length > 0 && (
              <option key={group.of} value={group.of}>
                {`${{ class: "Every class", teacher: "Every teacher", room: "Every room" }[group.of]}, ${plural(group.views.length, "page")}`}
              </option>
            ),
        )}
      </Select>
      <PaperFields
        id="school-timetable-maker"
        paper={work.paper}
        turn={work.turn}
        onPaper={(paper) => change({ ...work, paper })}
        onTurn={(turn) => change({ ...work, turn })}
        chart={shown}
      />
      <ChartButtons
        id="school-timetable-maker"
        files={files}
        disabled={!view || days.length === 0 || taught.length === 0}
        offers={[
          {
            label: "Download PDF",
            make: async (options) => {
              if (!view) throw new Error();
              const chosen = print === "shown" ? [view] : viewsOf(work, print);
              const some = chosen.length > 0 ? chosen : [view];
              const result = await client.run({ kind: "pdf", table: work, views: some }, options);
              if (result.kind !== "pdf") throw new Error(result.kind);
              const name = some.length === 1 && some[0] ? viewTitle(work, some[0]) : fileName(work);
              return {
                data: result.bytes,
                name: `${name || "timetable"}.pdf`,
                words: `${plural(some.length, "timetable")} saved, each on a page of its own.`,
              };
            },
          },
          {
            label: "Download PNG",
            make: async (options) => {
              if (!view) throw new Error();
              const result = await client.run({ kind: "png", table: work, view }, options);
              if (result.kind !== "png") throw new Error(result.kind);
              return {
                data: result.picture,
                name: `${viewTitle(work, view) || "timetable"}.png`,
                words: "The picture of the timetable shown is saved.",
              };
            },
          },
          {
            label: "Download Excel",
            make: async (options) => {
              const result = await client.run({ kind: "xlsx", table: work }, options);
              if (result.kind !== "xlsx") throw new Error(result.kind);
              return {
                data: result.bytes,
                name: `${fileName(work)}.xlsx`,
                words: "Every class, teacher and room has a sheet in the workbook.",
              };
            },
          },
        ]}
      />
    </>
  );
}
