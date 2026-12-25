import { missingWords } from "@networksinsights/tool-sdk/chart";
import { pastedList } from "@networksinsights/tool-sdk/lists";
import {
  Alert,
  Button,
  ChartButtons,
  ChartView,
  Checkbox,
  createWorkerClient,
  Input,
  ListInput,
  openDeviceStore,
  PaperFields,
  SavedWorkBar,
  Select,
  useChartFiles,
  useListInput,
  useObjectUrl,
  usePreview,
  useSavedWork,
  WorkerJobError,
} from "@ui";
import { useMemo, useState } from "react";
import {
  addTask,
  type ColumnKind,
  type Columns,
  type DateOrder,
  dateOrder,
  editTask,
  emptyPlan,
  guessColumns,
  type Job,
  type JobResult,
  kindOf,
  LIMITS,
  link,
  moveTask,
  nameOf,
  type Plan,
  readPlan,
  removeTask,
  type Scale,
  schedule,
  showDay,
  type Task,
  tasksFrom,
  toDay,
  unclearDate,
  unlink,
  VERSION,
  WEEKDAYS,
  waitingFor,
} from "./logic";

// The workspace of Gantt Chart Maker: add tasks or bring a list, choose a task in the chart to change
// it, and say what it waits for. The dates are worked out here, so they show at once; worker.ts draws
// the chart after each change. The plan is kept in this browser (ADR 0086, ADR 0096).

const client = createWorkerClient<Job, JobResult>(
  () => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }),
);

/** Today where the visitor is, as "2026-12-25". */
const todayHere = () => {
  const now = new Date();
  const two = (value: number) => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
};

const openList = async (file: File) => {
  const result = await client.run({ kind: "open", file });
  return result.kind === "open" ? result.sheets : [];
};
const draw = async (plan: Plan) => {
  const result = await client.run({ kind: "preview", plan, today: todayHere() });
  return result.kind === "preview" ? result : null;
};

const COLUMN_LABELS: Readonly<Record<ColumnKind, string>> = {
  name: "Task",
  start: "Start date",
  end: "End date",
  days: "Working days",
  owner: "Owner",
  done: "Percent done",
  after: "Waits for",
  number: "Task number",
};
const SCALE_LABELS: Readonly<Record<Scale, string>> = {
  auto: "Whatever fits the plan",
  day: "Days",
  week: "Weeks",
  month: "Months",
};
/** Monday first. */
const WEEK = [1, 2, 3, 4, 5, 6, 0] as const;

const fileName = (plan: Plan) => plan.heading.trim() || "gantt-chart";
const whole = (text: string, most: number) =>
  Math.min(most, Math.max(0, Math.round(Number(text) || 0)));

export default function ToolUi() {
  const store = useMemo(() => openDeviceStore("gantt-chart-maker"), []);
  const { work, change, ready, bar } = useSavedWork<Plan>({
    store,
    tool: "gantt-chart-maker",
    version: VERSION,
    empty: emptyPlan,
    read: readPlan,
    fileName,
  });
  const list = useListInput({
    open: openList,
    parse: pastedList,
    isHeading: (cell) => kindOf(cell) !== null,
  });
  const [picked, setPicked] = useState<{ for: string; columns: Columns } | null>(null);
  const [order, setOrder] = useState<DateOrder>("dmy");
  const [notes, setNotes] = useState<string[]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const [holiday, setHoliday] = useState({ date: "", name: "" });
  const files = useChartFiles();

  const headings = list.names.join("\n");
  const columns = picked?.for === headings ? picked.columns : guessColumns(list.names);
  const dates = list.rows.flatMap((row) =>
    [columns.start, columns.end].flatMap((index) => (index >= 0 ? [row[index] ?? ""] : [])),
  );
  const unclear = unclearDate(dates);

  const made = useMemo(() => (work.tasks.length > 0 ? schedule(work) : null), [work]);
  const plan = made && !("error" in made) ? made : null;
  const task = work.tasks.find((one) => one.id === selected);
  const slot = task && plan?.slots.get(task.id);
  const barred = useMemo(
    () => (task ? waitingFor(work.tasks, task.id) : new Set<number>()),
    [work.tasks, task],
  );
  const preview = usePreview(draw, plan ? work : null, [work]);
  const shown = preview.result;
  const picture = useObjectUrl(shown?.picture);
  const missing = shown ? missingWords(shown.missing) : null;

  const add = (days: number) => {
    const next = addTask(work, task?.id ?? null, todayHere(), days);
    if (!next) return;
    change(next.plan);
    setSelected(next.id);
  };
  const edit = (id: number, part: Parameters<typeof editTask>[2], key: string) =>
    change(editTask(work, id, part), `${key}-${id}`);
  const move = (by: -1 | 1) => {
    const moved = task && moveTask(work, task.id, by);
    if (moved) change(moved);
  };
  const full = work.tasks.length >= LIMITS.tasks;
  const byId = new Map(work.tasks.map((one) => [one.id, one]));
  const labelOf = (one: Task) => {
    const when = plan?.slots.get(one.id);
    return [
      nameOf(one),
      when &&
        (when.start === when.end
          ? showDay(when.start)
          : `${showDay(when.start)} to ${showDay(when.end)}`),
      one.done > 0 && `${one.done}% done`,
    ]
      .filter(Boolean)
      .join(", ");
  };

  return (
    <>
      <SavedWorkBar id="gantt-chart-maker-work" what="plan" state={bar} />
      <div className="ni-workspace__actions">
        <Button
          variant={work.tasks.length === 0 ? "primary" : "secondary"}
          disabled={!ready || full}
          onClick={() => add(5)}
        >
          {task ? "Add a task below this one" : "Add a task"}
        </Button>
        <Button disabled={!ready || full} onClick={() => add(0)}>
          Add a milestone
        </Button>
      </div>
      {full && <Alert tone="info">{`A plan holds up to ${LIMITS.tasks} tasks.`}</Alert>}

      {shown && plan && (
        <ChartView
          id="gantt-chart-maker-chart"
          label={`${work.tasks.length} ${work.tasks.length === 1 ? "task" : "tasks"}, ${showDay(plan.first)} to ${showDay(plan.last)}`}
          hint="Choose a task to change it. The arrow keys go from one to the next."
          src={picture ?? undefined}
          width={shown.width}
          height={shown.height}
          boxes={shown.rows.flatMap((row) => {
            const one = byId.get(row.id);
            return one
              ? [
                  {
                    id: String(row.id),
                    label: labelOf(one),
                    x: row.x / shown.width,
                    y: row.y / shown.height,
                    width: row.width / shown.width,
                    height: row.height / shown.height,
                  },
                ]
              : [];
          })}
          selectedId={selected === null ? null : String(selected)}
          onSelect={(id) => setSelected(Number(id))}
        />
      )}
      {made && "error" in made && (
        <Alert tone="danger" id="gantt-chart-maker-error">
          {made.error}
        </Alert>
      )}
      {shown && !shown.picture && (
        <Alert tone="info">
          This browser cannot show the picture here, but the PDF will be complete.
        </Alert>
      )}
      {preview.error !== null && (
        <Alert tone="danger">
          {preview.error instanceof WorkerJobError && preview.error.expected
            ? preview.error.message
            : "The chart could not be drawn. Try again."}
        </Alert>
      )}
      {missing && <Alert tone="warning">{missing}</Alert>}

      {work.tasks.length > 0 && (
        <Select
          id="gantt-chart-maker-task"
          label="Task to change"
          value={task ? String(task.id) : ""}
          onChange={(event) =>
            setSelected(event.target.value === "" ? null : Number(event.target.value))
          }
        >
          <option value="">Choose here or in the chart</option>
          {work.tasks.map((one, index) => (
            <option key={one.id} value={one.id}>
              {`${index + 1}. ${nameOf(one)}`}
            </option>
          ))}
        </Select>
      )}
      {task && (
        <div className="grid gap-4" id="gantt-chart-maker-form">
          <div className="grid items-start gap-4 sm:grid-cols-2">
            <Input
              id="gantt-chart-maker-name"
              label="Name"
              maxLength={LIMITS.name}
              value={task.name}
              onChange={(event) => edit(task.id, { name: event.target.value }, "name")}
            />
            <Input
              id="gantt-chart-maker-owner"
              label="Owner"
              maxLength={LIMITS.owner}
              value={task.owner}
              onChange={(event) => edit(task.id, { owner: event.target.value }, "owner")}
            />
            <Input
              id="gantt-chart-maker-start"
              type="date"
              label={task.after.length > 0 ? "Not before (optional)" : "Start date"}
              value={task.start}
              onChange={(event) => edit(task.id, { start: event.target.value }, "start")}
            />
            <Input
              id="gantt-chart-maker-days"
              type="number"
              min={0}
              max={LIMITS.days}
              label="Working days"
              hint="0 makes it a milestone"
              value={String(task.days)}
              onChange={(event) =>
                edit(task.id, { days: whole(event.target.value, LIMITS.days) }, "days")
              }
            />
            <Input
              id="gantt-chart-maker-done"
              type="number"
              min={0}
              max={100}
              step={5}
              label="Percent done"
              value={String(task.done)}
              onChange={(event) => edit(task.id, { done: whole(event.target.value, 100) }, "done")}
            />
            <Select
              id="gantt-chart-maker-after"
              label="Starts after"
              hint="It then moves whenever that task moves"
              value=""
              disabled={task.after.length >= LIMITS.links}
              onChange={(event) => {
                const next = link(work, task.id, Number(event.target.value));
                if (next) change(next);
              }}
            >
              <option value="">
                {task.after.length > 0 ? "Add another task to wait for" : "Nothing"}
              </option>
              {work.tasks.flatMap((one, index) =>
                one.id === task.id || barred.has(one.id) || task.after.includes(one.id)
                  ? []
                  : [
                      <option key={one.id} value={one.id}>
                        {`${index + 1}. ${nameOf(one)}`}
                      </option>,
                    ],
              )}
            </Select>
          </div>
          {task.after.length > 0 && (
            <ul className="flex flex-wrap gap-2" aria-label="Waits for">
              {task.after.map((id) => {
                const other = byId.get(id);
                return other ? (
                  <li key={id}>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => change(unlink(work, task.id, id, todayHere()))}
                    >
                      {`Stop waiting for ${nameOf(other)}`}
                    </Button>
                  </li>
                ) : null;
              })}
            </ul>
          )}
          {slot && (
            <p className="text-sm text-fg-muted" id="gantt-chart-maker-dates" aria-live="polite">
              {`${slot.start === slot.end ? `On ${showDay(slot.start)}.` : `From ${showDay(slot.start)} to ${showDay(slot.end)}.`} ${
                slot.slack === 0
                  ? "If it is late, the whole plan ends later."
                  : `It can slip ${slot.slack} working ${slot.slack === 1 ? "day" : "days"} without moving the end of the plan.`
              }`}
            </p>
          )}
          <div className="ni-workspace__actions">
            <Button size="sm" disabled={!moveTask(work, task.id, -1)} onClick={() => move(-1)}>
              Move up
            </Button>
            <Button size="sm" disabled={!moveTask(work, task.id, 1)} onClick={() => move(1)}>
              Move down
            </Button>
            <Button
              size="sm"
              variant="danger"
              onClick={() => {
                change(removeTask(work, task.id, todayHere()));
                setSelected(null);
              }}
            >
              Remove this task
            </Button>
          </div>
        </div>
      )}

      <details open={ready && work.tasks.length === 0}>
        <summary className="cursor-pointer font-medium">Bring tasks from a spreadsheet</summary>
        <div className="grid gap-4 pt-3">
          <ListInput
            id="gantt-chart-maker-list"
            label="Tasks"
            hint="One task in each row, with a start date and an end date or a number of days."
            placeholder={
              "Task\tStart\tDays\tWaits for\nDesign\t5 Jan 2026\t10\t\nBuild\t\t15\tDesign"
            }
            state={list.state}
          />
          {list.rows.length > 0 && (
            <>
              <div className="grid items-start gap-4 sm:grid-cols-2">
                {(Object.keys(COLUMN_LABELS) as ColumnKind[]).map((kind) => (
                  <Select
                    key={kind}
                    id={`gantt-chart-maker-column-${kind}`}
                    label={COLUMN_LABELS[kind]}
                    value={String(columns[kind])}
                    onChange={(event) =>
                      setPicked({
                        for: headings,
                        columns: { ...columns, [kind]: Number(event.target.value) },
                      })
                    }
                  >
                    <option value="-1">Not in the list</option>
                    {list.names.map((name, index) => (
                      <option key={name} value={index}>
                        {name}
                      </option>
                    ))}
                  </Select>
                ))}
                {unclear && (
                  <Select
                    id="gantt-chart-maker-order"
                    label={`Dates such as ${unclear} are written`}
                    value={order}
                    onChange={(event) => setOrder(event.target.value as DateOrder)}
                  >
                    <option value="dmy">Day first</option>
                    <option value="mdy">Month first</option>
                  </Select>
                )}
              </div>
              <div className="ni-workspace__actions">
                <Button
                  variant="primary"
                  disabled={!ready || columns.name < 0}
                  onClick={() => {
                    const read = tasksFrom(
                      list.rows,
                      columns,
                      dateOrder(dates) ?? order,
                      work,
                      todayHere(),
                    );
                    change({ ...work, tasks: read.tasks });
                    setNotes(read.notes);
                    setSelected(null);
                  }}
                >
                  {work.tasks.length > 0 ? "Replace the tasks with this list" : "Make the plan"}
                </Button>
              </div>
            </>
          )}
        </div>
      </details>
      {notes.length > 0 && (
        <Alert tone="warning" id="gantt-chart-maker-notes">
          {notes.map((note) => (
            <span className="block" key={note}>
              {note}
            </span>
          ))}
        </Alert>
      )}

      <details>
        <summary className="cursor-pointer font-medium">Days off and holidays</summary>
        <div className="grid gap-4 pt-3">
          <fieldset className="grid gap-2">
            <legend className="pb-2 text-sm font-medium">Nobody works on</legend>
            <div className="flex flex-wrap gap-x-5 gap-y-2">
              {WEEK.map((day) => (
                <Checkbox
                  key={day}
                  id={`gantt-chart-maker-off-${day}`}
                  label={WEEKDAYS[day]}
                  disabled={!ready}
                  checked={work.daysOff[day] === true}
                  onChange={(event) =>
                    change({
                      ...work,
                      daysOff: work.daysOff.map((off, index) =>
                        index === day ? event.target.checked : off,
                      ),
                    })
                  }
                />
              ))}
            </div>
          </fieldset>
          <div className="grid items-end gap-3 sm:grid-cols-3">
            <Input
              id="gantt-chart-maker-holiday"
              type="date"
              label="Holiday"
              value={holiday.date}
              onChange={(event) => setHoliday({ ...holiday, date: event.target.value })}
            />
            <Input
              id="gantt-chart-maker-holiday-name"
              label="Name of the holiday"
              maxLength={LIMITS.holiday}
              value={holiday.name}
              onChange={(event) => setHoliday({ ...holiday, name: event.target.value })}
            />
            <Button
              disabled={
                !ready ||
                toDay(holiday.date) === null ||
                work.holidays.length >= LIMITS.holidays ||
                work.holidays.some((one) => one.date === holiday.date)
              }
              onClick={() => {
                change({
                  ...work,
                  holidays: [...work.holidays, holiday].sort((a, b) => (a.date < b.date ? -1 : 1)),
                });
                setHoliday({ date: "", name: "" });
              }}
            >
              Add this holiday
            </Button>
          </div>
          {work.holidays.length > 0 && (
            <ul className="flex flex-wrap gap-2" aria-label="Holidays">
              {work.holidays.map((one) => (
                <li key={one.date}>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() =>
                      change({
                        ...work,
                        holidays: work.holidays.filter((each) => each.date !== one.date),
                      })
                    }
                  >
                    {`Remove ${showDay(toDay(one.date) ?? 0)}${one.name.trim() ? ` (${one.name.trim()})` : ""}`}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </details>

      <Input
        id="gantt-chart-maker-heading"
        label="Title of the chart"
        placeholder="Shop opening"
        maxLength={LIMITS.heading}
        disabled={!ready}
        value={work.heading}
        onChange={(event) => change({ ...work, heading: event.target.value }, "heading")}
      />
      <div className="grid items-start gap-4 sm:grid-cols-2">
        <Select
          id="gantt-chart-maker-scale"
          label="Each column is one of"
          disabled={!ready}
          value={work.scale}
          onChange={(event) => change({ ...work, scale: event.target.value as Scale })}
        >
          {Object.entries(SCALE_LABELS).map(([scale, label]) => (
            <option key={scale} value={scale}>
              {label}
            </option>
          ))}
        </Select>
        <div className="grid gap-2">
          {(
            [
              ["critical", "Mark the critical path, the tasks that set the end date"],
              ["owners", "Show owners, each with a colour"],
              ["today", "Draw a line at today"],
            ] as const
          ).map(([key, label]) => (
            <Checkbox
              key={key}
              id={`gantt-chart-maker-${key}`}
              label={label}
              disabled={!ready}
              checked={work[key]}
              onChange={(event) => change({ ...work, [key]: event.target.checked })}
            />
          ))}
        </div>
      </div>
      <PaperFields
        id="gantt-chart-maker"
        paper={work.paper}
        turn={work.turn}
        onPaper={(paper) => change({ ...work, paper })}
        onTurn={(turn) => change({ ...work, turn })}
        chart={plan ? shown : null}
      />
      <ChartButtons
        id="gantt-chart-maker"
        files={files}
        disabled={!plan}
        offers={(["pdf", "png", "xlsx"] as const).map((kind) => ({
          label: { pdf: "Download PDF", png: "Download PNG", xlsx: "Download Excel" }[kind],
          make: async (options) => {
            const result = await client.run({ kind, plan: work, today: todayHere() }, options);
            const name = `${fileName(work)}.${kind}`;
            switch (result.kind) {
              case "pdf":
                return { data: result.bytes, name, words: "The chart is saved on one page." };
              case "xlsx":
                return {
                  data: result.bytes,
                  name,
                  words: "The tasks and their dates are saved as a workbook.",
                };
              case "png":
                return { data: result.picture, name, words: "The picture is saved." };
              default:
                throw new Error(result.kind);
            }
          },
        }))}
      />
    </>
  );
}
