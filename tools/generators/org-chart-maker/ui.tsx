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
  addPerson,
  below,
  type ColumnKind,
  type Columns,
  editPerson,
  emptyChart,
  guessColumns,
  type Job,
  type JobResult,
  kindOf,
  LIMITS,
  movePerson,
  nameOf,
  type OrgChart,
  peopleFrom,
  readChart,
  removePerson,
  VERSION,
} from "./logic";

// The workspace of Org Chart Maker: bring a list or add people one by one, choose someone in the
// chart to change them, and save the chart. worker.ts draws it after each change, so the picture is
// what will be saved. The chart is kept in this browser (ADR 0086, ADR 0096).

const client = createWorkerClient<Job, JobResult>(
  () => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }),
);

const openList = async (file: File) => {
  const result = await client.run({ kind: "open", file });
  return result.kind === "open" ? result.sheets : [];
};
const draw = async (chart: OrgChart) => {
  const result = await client.run({ kind: "preview", chart });
  return result.kind === "preview" ? result : null;
};

const COLUMN_LABELS: Readonly<Record<ColumnKind, string>> = {
  name: "Name",
  last: "Last name, if it is apart",
  title: "Job title",
  boss: "Manager",
  group: "Department",
  number: "Employee number, if managers are given by number",
};

const fileName = (chart: OrgChart) => chart.heading.trim() || "org-chart";

export default function ToolUi() {
  const store = useMemo(() => openDeviceStore("org-chart-maker"), []);
  const { work, change, ready, bar } = useSavedWork<OrgChart>({
    store,
    tool: "org-chart-maker",
    version: VERSION,
    empty: emptyChart,
    read: readChart,
    fileName,
  });
  const list = useListInput({
    open: openList,
    parse: pastedList,
    isHeading: (cell) => kindOf(cell) !== null,
  });
  const [picked, setPicked] = useState<{ for: string; columns: Columns } | null>(null);
  const [notes, setNotes] = useState<string[]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const files = useChartFiles();

  const headings = list.names.join("\n");
  const columns = picked?.for === headings ? picked.columns : guessColumns(list.names);
  const person = work.people.find((one) => one.id === selected);
  const barred = useMemo(
    () => (person ? below(work.people, person.id) : new Set<number>()),
    [work.people, person],
  );
  const preview = usePreview(draw, work.people.length > 0 ? work : null, [work]);
  const shown = preview.result;
  const picture = useObjectUrl(shown?.picture);
  const missing = shown ? missingWords(shown.missing) : null;

  const edit = (id: number, part: Parameters<typeof editPerson>[2], key: string) =>
    change(editPerson(work, id, part), `${key}-${id}`);
  const add = (boss: number | null, group = "") => {
    const made = addPerson(work, boss, group);
    if (!made) return;
    change(made.chart);
    setSelected(made.id);
  };
  const move = (by: -1 | 1) => {
    const moved = person && movePerson(work, person.id, by);
    if (moved) change(moved);
  };
  const full = work.people.length >= LIMITS.people;
  const inChart = new Map(work.people.map((one) => [one.id, one]));

  return (
    <>
      <SavedWorkBar id="org-chart-maker-work" what="org chart" state={bar} />
      <details open={ready && work.people.length === 0}>
        <summary className="cursor-pointer font-medium">Make the chart from a list</summary>
        <div className="grid gap-4 pt-3">
          <ListInput
            id="org-chart-maker-list"
            label="People"
            hint="Copy the cells of a spreadsheet, with a column for each person's manager."
            placeholder={
              "Name\tTitle\tManager\nAsha Rao\tDirector\t\nImran Khan\tHead of Sales\tAsha Rao"
            }
            state={list.state}
          />
          {list.rows.length > 0 && (
            <>
              <div className="grid items-start gap-4 sm:grid-cols-2">
                {(Object.keys(COLUMN_LABELS) as ColumnKind[]).map((kind) => (
                  <Select
                    key={kind}
                    id={`org-chart-maker-column-${kind}`}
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
              </div>
              <div className="ni-workspace__actions">
                <Button
                  variant="primary"
                  disabled={!ready || (columns.name < 0 && columns.title < 0)}
                  onClick={() => {
                    const made = peopleFrom(list.rows, columns);
                    change({ ...work, people: made.people });
                    setNotes(made.notes);
                    setSelected(null);
                  }}
                >
                  {work.people.length > 0 ? "Replace the chart with this list" : "Make the chart"}
                </Button>
              </div>
            </>
          )}
        </div>
      </details>
      {notes.length > 0 && (
        <Alert tone="warning" id="org-chart-maker-notes">
          {notes.map((note) => (
            <span className="block" key={note}>
              {note}
            </span>
          ))}
        </Alert>
      )}

      <div className="ni-workspace__actions">
        <Button disabled={!ready || full} onClick={() => add(null)}>
          Add a person at the top
        </Button>
        {person && (
          <>
            <Button disabled={full} onClick={() => add(person.id, person.group)}>
              {`Add someone under ${nameOf(person)}`}
            </Button>
            <Button variant="ghost" onClick={() => setSelected(null)}>
              Choose nobody
            </Button>
          </>
        )}
      </div>

      {shown && work.people.length > 0 && (
        <ChartView
          id="org-chart-maker-chart"
          label={work.people.length === 1 ? "1 person" : `${work.people.length} people`}
          hint="Choose a person to change them. The arrow keys go from one to the next."
          src={picture ?? undefined}
          width={shown.width}
          height={shown.height}
          boxes={shown.boxes.flatMap((box) => {
            const one = inChart.get(box.id);
            return one
              ? [
                  {
                    id: String(box.id),
                    label: [nameOf(one), one.title, one.group]
                      .filter((part) => part !== "")
                      .join(", "),
                    x: box.x / shown.width,
                    y: box.y / shown.height,
                    width: box.width / shown.width,
                    height: box.height / shown.height,
                  },
                ]
              : [];
          })}
          selectedId={selected === null ? null : String(selected)}
          onSelect={(id) => setSelected(Number(id))}
        />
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

      {work.people.length > 0 && (
        <Select
          id="org-chart-maker-person"
          label="Person to change"
          value={person ? String(person.id) : ""}
          onChange={(event) =>
            setSelected(event.target.value === "" ? null : Number(event.target.value))
          }
        >
          <option value="">Choose here or in the chart</option>
          {work.people.map((one) => (
            <option key={one.id} value={one.id}>
              {nameOf(one)}
            </option>
          ))}
        </Select>
      )}
      {person && (
        <div className="grid gap-4" id="org-chart-maker-form">
          <div className="grid items-start gap-4 sm:grid-cols-2">
            <Input
              id="org-chart-maker-name"
              label="Name"
              hint="Empty shows as Vacant"
              maxLength={LIMITS.name}
              value={person.name}
              onChange={(event) => edit(person.id, { name: event.target.value }, "name")}
            />
            <Input
              id="org-chart-maker-title"
              label="Job title"
              maxLength={LIMITS.title}
              value={person.title}
              onChange={(event) => edit(person.id, { title: event.target.value }, "title")}
            />
            <Input
              id="org-chart-maker-group"
              label="Department"
              maxLength={LIMITS.group}
              value={person.group}
              onChange={(event) => edit(person.id, { group: event.target.value }, "group")}
            />
            <Select
              id="org-chart-maker-boss"
              label="Reports to"
              value={person.boss === null ? "" : String(person.boss)}
              onChange={(event) =>
                change(
                  editPerson(work, person.id, {
                    boss: event.target.value === "" ? null : Number(event.target.value),
                  }),
                )
              }
            >
              <option value="">Nobody: at the top</option>
              {work.people
                .filter((one) => one.id !== person.id && !barred.has(one.id))
                .map((one) => (
                  <option key={one.id} value={one.id}>
                    {nameOf(one)}
                  </option>
                ))}
            </Select>
          </div>
          <div className="ni-workspace__actions">
            <Button size="sm" disabled={!movePerson(work, person.id, -1)} onClick={() => move(-1)}>
              Move earlier
            </Button>
            <Button size="sm" disabled={!movePerson(work, person.id, 1)} onClick={() => move(1)}>
              Move later
            </Button>
            <Button
              size="sm"
              variant="danger"
              onClick={() => {
                change(removePerson(work, person.id));
                setSelected(person.boss);
              }}
            >
              Remove this person
            </Button>
          </div>
        </div>
      )}

      <Input
        id="org-chart-maker-heading"
        label="Title of the chart"
        placeholder="Our team"
        maxLength={LIMITS.heading}
        disabled={!ready}
        value={work.heading}
        onChange={(event) => change({ ...work, heading: event.target.value }, "heading")}
      />
      <div className="grid items-start gap-4 sm:grid-cols-2">
        <Select
          id="org-chart-maker-layout"
          label="Shape"
          disabled={!ready}
          value={work.layout}
          onChange={(event) =>
            change({ ...work, layout: event.target.value as OrgChart["layout"] })
          }
        >
          <option value="down">From the top down</option>
          <option value="right">From left to right</option>
        </Select>
        <div className="grid gap-2">
          <Checkbox
            id="org-chart-maker-compact"
            label="Stack large teams, so the chart is not so wide"
            disabled={!ready || work.layout === "right"}
            checked={work.compact}
            onChange={(event) => change({ ...work, compact: event.target.checked })}
          />
          <Checkbox
            id="org-chart-maker-colors"
            label="A colour for each department"
            disabled={!ready}
            checked={work.colors}
            onChange={(event) => change({ ...work, colors: event.target.checked })}
          />
        </div>
      </div>
      <PaperFields
        id="org-chart-maker"
        paper={work.paper}
        turn={work.turn}
        onPaper={(paper) => change({ ...work, paper })}
        onTurn={(turn) => change({ ...work, turn })}
        chart={shown}
      />
      <ChartButtons
        id="org-chart-maker"
        files={files}
        disabled={work.people.length === 0}
        offers={[
          {
            label: "Download PDF",
            make: async (options) => {
              const result = await client.run({ kind: "pdf", chart: work }, options);
              if (result.kind !== "pdf") throw new Error(result.kind);
              return {
                data: result.bytes,
                name: `${fileName(work)}.pdf`,
                words: "The chart is saved on one page.",
              };
            },
          },
          {
            label: "Download PNG",
            make: async (options) => {
              const result = await client.run({ kind: "png", chart: work }, options);
              if (result.kind !== "png") throw new Error(result.kind);
              return {
                data: result.picture,
                name: `${fileName(work)}.png`,
                words: "The picture is saved.",
              };
            },
          },
        ]}
      />
    </>
  );
}
