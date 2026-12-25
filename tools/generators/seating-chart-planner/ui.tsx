import { missingWords } from "@networksinsights/tool-sdk/chart";
import { pastedList } from "@networksinsights/tool-sdk/lists";
import {
  Alert,
  Button,
  ChartButtons,
  Checkbox,
  createWorkerClient,
  Input,
  ListInput,
  openDeviceStore,
  PageCanvas,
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
  addGuest,
  addRule,
  addTable,
  broken,
  type ColumnKind,
  type Columns,
  editGuest,
  editTable,
  emptyPlan,
  guessColumns,
  guestsFrom,
  type Job,
  type JobResult,
  kindOf,
  type Layout,
  LIMITS,
  layOut,
  nameOf,
  overlaps,
  type Plan,
  type Rule,
  readPlan,
  removeGuest,
  removeTable,
  resizeRoom,
  ruleWords,
  SEATS,
  type Shape,
  seat,
  seated,
  shapeOf,
  tableName,
  unseat,
  VERSION,
} from "./logic";

// The workspace of Seating Chart Planner: set up the tables, bring the guest list, let the page seat
// everyone or do it by hand, and move the tables about. worker.ts draws the room after each change.
// The plan is kept in this browser (ADR 0086, ADR 0096).

const client = createWorkerClient<Job, JobResult>(
  () => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }),
);

const openList = async (file: File) => {
  const result = await client.run({ kind: "open", file });
  return result.kind === "open" ? result.sheets : [];
};
const draw = async (plan: Plan) => {
  const result = await client.run({ kind: "preview", plan });
  return result.kind === "preview" ? result : null;
};

const SHAPE_LABELS: Readonly<Record<Shape, string>> = {
  round: "Round tables",
  long: "Long tables",
  desk: "Classroom desks",
};
const ONE_SHAPE: Readonly<Record<Shape, string>> = {
  round: "Round table",
  long: "Long table",
  desk: "Desk",
};
const COLUMN_LABELS: Readonly<Record<ColumnKind, string>> = {
  name: "Name",
  last: "Last name, if it is apart",
  group: "Group, such as a family",
  note: "Note, such as a meal",
};
const START: Readonly<Record<Shape, Record<"tables" | "seats" | "across", string>>> = {
  round: { tables: "10", seats: "8", across: "" },
  long: { tables: "4", seats: "12", across: "" },
  desk: { tables: "15", seats: "2", across: "5" },
};
/** A long list of names in a message stops here. */
const NAMED = 12;

const fileName = (plan: Plan) => plan.heading.trim() || "seating-plan";
const numberOf = (text: string) => Number(text.replace(/\D/g, "").slice(0, 3)) || 0;
const newSeed = () => crypto.getRandomValues(new Uint32Array(1))[0] ?? 1;
const listed = (items: readonly string[]) =>
  items.length > NAMED
    ? `${items.slice(0, NAMED).join(", ")} and ${items.length - NAMED} more`
    : items.join(", ");

/** One side of the room in metres; it counts once the visitor leaves the field. */
function Side({
  id,
  label,
  value,
  disabled,
  onSide,
}: {
  id: string;
  label: string;
  value: number;
  disabled: boolean;
  onSide: (value: number) => void;
}) {
  const [typed, setTyped] = useState<string | null>(null);
  const take = () => {
    const metres = Number.parseFloat((typed ?? "").replace(",", "."));
    if (Number.isFinite(metres)) onSide(Math.round(metres * 100));
    setTyped(null);
  };
  return (
    <Input
      id={id}
      label={label}
      hint={`From ${LIMITS.least / 100} to ${LIMITS.most / 100}`}
      inputMode="decimal"
      autoComplete="off"
      disabled={disabled}
      value={typed ?? String(value / 100)}
      onChange={(event) => setTyped(event.target.value)}
      onBlur={take}
      onKeyDown={(event) => event.key === "Enter" && take()}
    />
  );
}

export default function ToolUi() {
  const store = useMemo(() => openDeviceStore("seating-chart-planner"), []);
  const { work, change, ready, bar } = useSavedWork<Plan>({
    store,
    tool: "seating-chart-planner",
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
  const [shape, setShape] = useState<Shape>("round");
  const [numbers, setNumbers] = useState(START.round);
  const [note, setNote] = useState("");
  const [newName, setNewName] = useState("");
  const [tableId, setTableId] = useState<number | null>(null);
  const [guestId, setGuestId] = useState<number | null>(null);
  const [rule, setRule] = useState<{ kind: Rule["kind"]; a: string; b: string }>({
    kind: "apart",
    a: "",
    b: "",
  });
  const [filling, setFilling] = useState(false);
  const [left, setLeft] = useState<number[]>([]);
  const [failed, setFailed] = useState("");
  const files = useChartFiles();

  const { tables, guests } = work;
  const headings = list.names.join("\n");
  const columns = picked?.for === headings ? picked.columns : guessColumns(list.names);
  const table = tables.find((one) => one.id === tableId);
  const guest = guests.find((one) => one.id === guestId);
  const seats = tables.reduce((sum, one) => sum + one.seats, 0);
  const waiting = useMemo(() => guests.filter((one) => one.table === null), [guests]);
  const problems = useMemo(() => broken(work), [work]);
  const clashes = useMemo(() => overlaps(work), [work]);
  const noPlace = waiting.filter((one) => left.includes(one.id));
  const guestOptions = useMemo(
    () =>
      guests.map((one) => (
        <option key={one.id} value={one.id}>
          {one.group ? `${nameOf(one)} (${one.group})` : nameOf(one)}
        </option>
      )),
    [guests],
  );

  const preview = usePreview(draw, tables.length > 0 ? work : null, [work]);
  const shown = preview.result;
  const picture = useObjectUrl(shown?.picture);
  const missing = shown ? missingWords(shown.missing) : null;

  const setUp = () => {
    const layout: Layout = {
      shape,
      tables: numberOf(numbers.tables),
      seats: numberOf(numbers.seats),
      across: numberOf(numbers.across),
    };
    change(layOut(work, layout));
    setTableId(null);
    setLeft([]);
  };
  const fill = async (anew: boolean) => {
    const plan = anew
      ? { ...work, guests: guests.map((one) => ({ ...one, table: null, seat: 0 })) }
      : work;
    setFilling(true);
    setFailed("");
    try {
      const result = await client.run({ kind: "fill", plan, seed: newSeed() });
      if (result.kind !== "fill") throw new Error(result.kind);
      // Something changed meanwhile: the visitor's change stands.
      change((now) => (now === work ? result.plan : now));
      setLeft(result.left);
    } catch {
      setFailed("The guests could not be seated. Try again.");
    }
    setFilling(false);
  };
  const addOne = () => {
    const made = addGuest(work, newName.trim());
    if (!made || newName.trim() === "") return;
    change(made.plan);
    setNewName("");
    setGuestId(made.id);
  };
  const editSeat = (id: number, to: string) =>
    change(to === "" ? unseat(work, id) : seat(work, id, Number(to), null));

  const here = table ? seated(work, table.id) : null;
  const atTable = guest ? tables.find((one) => one.id === guest.table) : null;
  const neighbours = atTable ? seated(work, atTable.id) : null;

  return (
    <>
      <SavedWorkBar id="seating-chart-planner-work" what="seating plan" state={bar} />

      <details open={ready && tables.length === 0}>
        <summary className="cursor-pointer font-medium">Set up the tables</summary>
        <div className="grid gap-4 pt-3">
          <div className="grid items-start gap-4 sm:grid-cols-2">
            <Select
              id="seating-chart-planner-shape"
              label="Kind"
              value={shape}
              onChange={(event) => {
                const next = event.target.value as Shape;
                setShape(next);
                setNumbers(START[next]);
              }}
            >
              {Object.entries(SHAPE_LABELS).map(([kind, label]) => (
                <option key={kind} value={kind}>
                  {label}
                </option>
              ))}
            </Select>
            <Input
              id="seating-chart-planner-count"
              label={shape === "desk" ? "How many desks" : "How many tables"}
              hint={`Up to ${LIMITS.tables}`}
              inputMode="numeric"
              autoComplete="off"
              value={numbers.tables}
              onChange={(event) => setNumbers({ ...numbers, tables: event.target.value })}
            />
            <Input
              id="seating-chart-planner-seats"
              label={shape === "desk" ? "Seats at each desk" : "Seats at each table"}
              hint={`From ${SEATS[shape].least} to ${SEATS[shape].most}`}
              inputMode="numeric"
              autoComplete="off"
              value={numbers.seats}
              onChange={(event) => setNumbers({ ...numbers, seats: event.target.value })}
            />
            <Input
              id="seating-chart-planner-across"
              label="How many in a row"
              hint="Empty chooses for you"
              inputMode="numeric"
              autoComplete="off"
              value={numbers.across}
              onChange={(event) => setNumbers({ ...numbers, across: event.target.value })}
            />
          </div>
          <div className="ni-workspace__actions">
            <Button
              variant={tables.length === 0 ? "primary" : "secondary"}
              disabled={!ready || numberOf(numbers.tables) < 1 || numberOf(numbers.seats) < 1}
              onClick={setUp}
            >
              {tables.length === 0 ? "Set up the room" : "Replace all tables"}
            </Button>
          </div>
        </div>
      </details>

      <details open={ready && guests.length === 0}>
        <summary className="cursor-pointer font-medium">Bring the guest list</summary>
        <div className="grid gap-4 pt-3">
          <ListInput
            id="seating-chart-planner-list"
            label="Guests"
            hint="One on each line, or the cells of a spreadsheet with a column for the group."
            placeholder={"Name\tGroup\tNote\nAsha Rao\tBride's family\tVegetarian"}
            state={list.state}
          />
          {list.rows.length > 0 && (
            <>
              <div className="grid items-start gap-4 sm:grid-cols-2">
                {(Object.keys(COLUMN_LABELS) as ColumnKind[]).map((kind) => (
                  <Select
                    key={kind}
                    id={`seating-chart-planner-column-${kind}`}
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
                  disabled={!ready || (columns.name < 0 && columns.last < 0)}
                  onClick={() => {
                    const made = guestsFrom(work, list.rows, columns);
                    if (made.added > 0) change(made.plan);
                    setNote(
                      [
                        `${made.added} ${made.added === 1 ? "guest" : "guests"} added.`,
                        made.known > 0 ? `${made.known} already on the list.` : "",
                        made.left > 0
                          ? `${made.left} left out: a plan holds ${LIMITS.guests} guests.`
                          : "",
                      ]
                        .filter((part) => part !== "")
                        .join(" "),
                    );
                  }}
                >
                  Add these guests
                </Button>
              </div>
            </>
          )}
        </div>
      </details>
      <p role="status" className="text-sm text-fg-muted" id="seating-chart-planner-note">
        {note}
      </p>
      <div className="grid items-end gap-3 sm:grid-cols-[1fr_auto]">
        <Input
          id="seating-chart-planner-new"
          label="One more guest"
          maxLength={LIMITS.name}
          autoComplete="off"
          disabled={!ready || guests.length >= LIMITS.guests}
          value={newName}
          onChange={(event) => setNewName(event.target.value)}
          onKeyDown={(event) => event.key === "Enter" && addOne()}
        />
        <Button disabled={!ready || newName.trim() === ""} onClick={addOne}>
          Add guest
        </Button>
      </div>

      {guests.length > 0 && tables.length > 0 && (
        <div className="grid gap-3">
          <p id="seating-chart-planner-count-line">
            {`${guests.length - waiting.length} of ${guests.length} guests have a seat. The room has ${seats} seats.`}
          </p>
          <div className="ni-workspace__actions">
            <Button
              variant="primary"
              disabled={filling || waiting.length === 0}
              onClick={() => void fill(false)}
            >
              Seat the guests for me
            </Button>
            {waiting.length < guests.length && (
              <>
                <Button disabled={filling} onClick={() => void fill(true)}>
                  Seat everyone anew
                </Button>
                <Button
                  variant="ghost"
                  onClick={() =>
                    change({
                      ...work,
                      guests: guests.map((one) => ({ ...one, table: null, seat: 0 })),
                    })
                  }
                >
                  Empty all seats
                </Button>
              </>
            )}
          </div>
        </div>
      )}
      {failed && <Alert tone="danger">{failed}</Alert>}
      {noPlace.length > 0 && (
        <Alert tone="warning" id="seating-chart-planner-left">
          {`${guests.length > seats ? "There are not enough seats" : "The rules and the free seats leave no place"} for ${listed(noPlace.map(nameOf))}.`}
        </Alert>
      )}
      {problems.length > 0 && (
        <Alert tone="warning" id="seating-chart-planner-broken">
          {problems.slice(0, NAMED).map((one) => (
            <span className="block" key={one.id}>
              {`${ruleWords(work, one)}.`}
            </span>
          ))}
          {problems.length > NAMED && (
            <span className="block">{`And ${problems.length - NAMED} more.`}</span>
          )}
        </Alert>
      )}
      {clashes.length > 0 && (
        <Alert tone="info" id="seating-chart-planner-overlaps">
          {`In each other's way: ${listed(clashes.map(([a, b]) => `${tableName(a)} and ${tableName(b)}`))}.`}
        </Alert>
      )}

      {shown && tables.length > 0 && (
        <PageCanvas
          id="seating-chart-planner-room"
          label="The room"
          hint="Drag a table, or choose one and use the arrow keys; Shift moves it further and Delete removes it."
          src={picture ?? undefined}
          aspectRatio={shown.width / shown.height}
          items={tables.map((one) => {
            const { width, height } = shapeOf(one);
            return {
              id: String(one.id),
              label: `${tableName(one)}, ${seated(work, one.id).size} of ${one.seats} seats taken`,
              x: (shown.left + one.x - width / 2) / shown.width,
              y: (shown.top + one.y - height / 2) / shown.height,
              width: width / shown.width,
              height: height / shown.height,
              content: null,
            };
          })}
          selectedId={tableId === null ? null : String(tableId)}
          onSelect={(id) => setTableId(id === null ? null : Number(id))}
          onMove={(id, x, y) => {
            const one = tables.find((each) => each.id === Number(id));
            if (!one) return;
            const { width, height } = shapeOf(one);
            change(
              editTable(work, one.id, {
                x: x * shown.width - shown.left + width / 2,
                y: y * shown.height - shown.top + height / 2,
              }),
              `move-${id}`,
            );
          }}
          onDelete={(id) => {
            change(removeTable(work, Number(id)));
            setTableId(null);
          }}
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
            : "The room could not be drawn. Try again."}
        </Alert>
      )}
      {missing && <Alert tone="warning">{missing}</Alert>}

      <div className="grid items-end gap-3 sm:grid-cols-[1fr_auto]">
        <Select
          id="seating-chart-planner-table"
          label="Table to change"
          disabled={tables.length === 0}
          value={table ? String(table.id) : ""}
          onChange={(event) => setTableId(Number(event.target.value) || null)}
        >
          <option value="">Choose here or in the room</option>
          {tables.map((one) => (
            <option key={one.id} value={one.id}>
              {tableName(one)}
            </option>
          ))}
        </Select>
        <Button
          disabled={!ready || tables.length >= LIMITS.tables}
          onClick={() => {
            const like = table ?? tables.at(-1) ?? { shape, seats: numberOf(START[shape].seats) };
            const made = addTable(work, { turned: false, ...like });
            if (!made) return;
            change(made.plan);
            setTableId(made.id);
          }}
        >
          Add a table
        </Button>
      </div>
      {table && here && (
        <div className="grid gap-4" id="seating-chart-planner-table-form">
          <div className="grid items-start gap-4 sm:grid-cols-2">
            <Input
              id="seating-chart-planner-table-name"
              label="Name of the table"
              maxLength={LIMITS.tableName}
              autoComplete="off"
              value={table.name}
              onChange={(event) =>
                change(editTable(work, table.id, { name: event.target.value }), `name-${table.id}`)
              }
            />
            <Select
              id="seating-chart-planner-table-shape"
              label="Shape"
              value={table.shape}
              onChange={(event) =>
                change(editTable(work, table.id, { shape: event.target.value as Shape }))
              }
            >
              {Object.entries(ONE_SHAPE).map(([kind, label]) => (
                <option key={kind} value={kind}>
                  {label}
                </option>
              ))}
            </Select>
            <Select
              id="seating-chart-planner-table-seats"
              label="Seats"
              value={String(table.seats)}
              onChange={(event) =>
                change(editTable(work, table.id, { seats: Number(event.target.value) }))
              }
            >
              {Array.from(
                { length: SEATS[table.shape].most - SEATS[table.shape].least + 1 },
                (_, index) => index + SEATS[table.shape].least,
              ).map((count) => (
                <option key={count} value={count}>
                  {count}
                </option>
              ))}
            </Select>
            <Select
              id="seating-chart-planner-table-add"
              label="Seat someone here"
              disabled={waiting.length === 0 || here.size >= table.seats}
              value=""
              onChange={(event) => {
                if (event.target.value !== "")
                  change(seat(work, Number(event.target.value), table.id, null));
              }}
            >
              <option value="">
                {here.size >= table.seats
                  ? "Every seat is taken"
                  : waiting.length === 0
                    ? "Everyone has a seat"
                    : "Choose a guest without a seat"}
              </option>
              {waiting.map((one) => (
                <option key={one.id} value={one.id}>
                  {nameOf(one)}
                </option>
              ))}
            </Select>
          </div>
          {here.size > 0 && (
            <ul className="grid gap-2 sm:grid-cols-2" id="seating-chart-planner-table-guests">
              {[...here]
                .sort(([a], [b]) => a - b)
                .map(([place, one]) => (
                  <li key={one.id} className="flex items-center justify-between gap-2">
                    <span className="min-w-0 break-words">{`${place + 1}. ${nameOf(one)}`}</span>
                    <span className="flex shrink-0 gap-1">
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={`Change ${nameOf(one)}`}
                        onClick={() => setGuestId(one.id)}
                      >
                        Change
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={`Free the seat of ${nameOf(one)}`}
                        onClick={() => change(unseat(work, one.id))}
                      >
                        Free
                      </Button>
                    </span>
                  </li>
                ))}
            </ul>
          )}
          <div className="ni-workspace__actions">
            <Button
              size="sm"
              onClick={() => change(editTable(work, table.id, { turned: !table.turned }))}
            >
              Turn the table
            </Button>
            <Button
              size="sm"
              variant="danger"
              onClick={() => {
                change(removeTable(work, table.id));
                setTableId(null);
              }}
            >
              Remove this table
            </Button>
          </div>
        </div>
      )}

      {guests.length > 0 && (
        <Select
          id="seating-chart-planner-guest"
          label="Guest to change"
          value={guest ? String(guest.id) : ""}
          onChange={(event) => setGuestId(Number(event.target.value) || null)}
        >
          <option value="">Choose a guest</option>
          {guestOptions}
        </Select>
      )}
      {guest && (
        <div className="grid gap-4" id="seating-chart-planner-guest-form">
          <div className="grid items-start gap-4 sm:grid-cols-2">
            {(
              [
                ["name", "Name", LIMITS.name],
                ["group", "Group", LIMITS.group],
                ["note", "Note", LIMITS.note],
              ] as const
            ).map(([key, label, most]) => (
              <Input
                key={key}
                id={`seating-chart-planner-guest-${key}`}
                label={label}
                maxLength={most}
                autoComplete="off"
                value={guest[key]}
                onChange={(event) =>
                  change(
                    editGuest(work, guest.id, { [key]: event.target.value }),
                    `${key}-${guest.id}`,
                  )
                }
              />
            ))}
            <Select
              id="seating-chart-planner-guest-table"
              label="Sits at"
              value={guest.table === null ? "" : String(guest.table)}
              onChange={(event) => editSeat(guest.id, event.target.value)}
            >
              <option value="">No seat yet</option>
              {tables.map((one) => {
                const free = one.seats - seated(work, one.id).size;
                return (
                  <option
                    key={one.id}
                    value={one.id}
                    disabled={free === 0 && one.id !== guest.table}
                  >
                    {`${tableName(one)} (${free === 0 ? "full" : `${free} free`})`}
                  </option>
                );
              })}
            </Select>
            {atTable && neighbours && (
              <Select
                id="seating-chart-planner-guest-seat"
                label="Seat"
                hint="A seat that is taken changes places."
                value={String(guest.seat)}
                onChange={(event) =>
                  change(seat(work, guest.id, atTable.id, Number(event.target.value)))
                }
              >
                {Array.from({ length: atTable.seats }, (_, index) => index).map((index) => {
                  const other = neighbours.get(index);
                  return (
                    <option key={index} value={index}>
                      {other && other.id !== guest.id
                        ? `${index + 1}, ${nameOf(other)}`
                        : String(index + 1)}
                    </option>
                  );
                })}
              </Select>
            )}
          </div>
          <div className="ni-workspace__actions">
            <Button
              size="sm"
              variant="danger"
              onClick={() => {
                change(removeGuest(work, guest.id));
                setGuestId(null);
              }}
            >
              Remove this guest
            </Button>
          </div>
        </div>
      )}

      {guests.length > 1 && (
        <details>
          <summary className="cursor-pointer font-medium">
            {work.rules.length > 0
              ? `Who sits together or apart (${work.rules.length})`
              : "Who sits together or apart"}
          </summary>
          <div className="grid gap-4 pt-3">
            <div className="grid items-end gap-4 sm:grid-cols-3">
              <Select
                id="seating-chart-planner-rule-a"
                label="This guest"
                value={rule.a}
                onChange={(event) => setRule({ ...rule, a: event.target.value })}
              >
                <option value="">Choose a guest</option>
                {guestOptions}
              </Select>
              <Select
                id="seating-chart-planner-rule-kind"
                label="should sit"
                value={rule.kind}
                onChange={(event) => setRule({ ...rule, kind: event.target.value as Rule["kind"] })}
              >
                <option value="together">together with</option>
                <option value="apart">apart from</option>
              </Select>
              <Select
                id="seating-chart-planner-rule-b"
                label="that guest"
                value={rule.b}
                onChange={(event) => setRule({ ...rule, b: event.target.value })}
              >
                <option value="">Choose a guest</option>
                {guestOptions}
              </Select>
            </div>
            <div className="ni-workspace__actions">
              <Button
                disabled={
                  rule.a === "" ||
                  rule.b === "" ||
                  rule.a === rule.b ||
                  work.rules.length >= LIMITS.rules
                }
                onClick={() => {
                  const next = addRule(work, rule.kind, Number(rule.a), Number(rule.b));
                  if (!next) return;
                  change(next);
                  setRule({ ...rule, b: "" });
                }}
              >
                Add this rule
              </Button>
            </div>
            {work.rules.length > 0 && (
              <ul className="grid gap-2" id="seating-chart-planner-rules">
                {work.rules.map((one) => (
                  <li key={one.id} className="flex items-center justify-between gap-2">
                    <span className="min-w-0 break-words">{ruleWords(work, one)}</span>
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={`Remove the rule: ${ruleWords(work, one)}`}
                      onClick={() =>
                        change({
                          ...work,
                          rules: work.rules.filter((other) => other.id !== one.id),
                        })
                      }
                    >
                      Remove
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </details>
      )}

      <div className="grid items-start gap-4 sm:grid-cols-2">
        <Input
          id="seating-chart-planner-heading"
          label="Title"
          placeholder="Wedding of Asha and Imran"
          maxLength={LIMITS.heading}
          disabled={!ready}
          value={work.heading}
          onChange={(event) => change({ ...work, heading: event.target.value }, "heading")}
        />
        <Input
          id="seating-chart-planner-front"
          label="At the front of the room"
          placeholder="Stage"
          maxLength={LIMITS.front}
          disabled={!ready}
          value={work.front}
          onChange={(event) => change({ ...work, front: event.target.value }, "front")}
        />
        <Side
          id="seating-chart-planner-width"
          label="Width of the room in metres"
          disabled={!ready}
          value={work.width}
          onSide={(width) => change(resizeRoom(work, { width }))}
        />
        <Side
          id="seating-chart-planner-depth"
          label="Depth of the room in metres"
          disabled={!ready}
          value={work.depth}
          onSide={(depth) => change(resizeRoom(work, { depth }))}
        />
      </div>
      <div className="grid gap-2">
        {(
          [
            ["colors", "A colour for each group"],
            ["byTable", "Add a list of who sits at each table to the PDF"],
            ["byName", "Add a list of the guests from A to Z to the PDF"],
          ] as const
        ).map(([key, label]) => (
          <Checkbox
            key={key}
            id={`seating-chart-planner-${key.toLowerCase()}`}
            label={label}
            disabled={!ready}
            checked={work[key]}
            onChange={(event) => change({ ...work, [key]: event.target.checked })}
          />
        ))}
      </div>
      <PaperFields
        id="seating-chart-planner"
        paper={work.paper}
        turn={work.turn}
        onPaper={(paper) => change({ ...work, paper })}
        onTurn={(turn) => change({ ...work, turn })}
        chart={tables.length > 0 ? shown : null}
      />
      <ChartButtons
        id="seating-chart-planner"
        files={files}
        disabled={tables.length === 0}
        offers={[
          {
            label: "Download PDF",
            make: async (options) => {
              const result = await client.run({ kind: "pdf", plan: work }, options);
              if (result.kind !== "pdf") throw new Error(result.kind);
              return {
                data: result.bytes,
                name: `${fileName(work)}.pdf`,
                words:
                  result.pages === 1
                    ? "The plan is saved on one page."
                    : `The plan and its lists are saved on ${result.pages} pages.`,
              };
            },
          },
          {
            label: "Download PNG",
            make: async (options) => {
              const result = await client.run({ kind: "png", plan: work }, options);
              if (result.kind !== "png") throw new Error(result.kind);
              return {
                data: result.picture,
                name: `${fileName(work)}.png`,
                words: "The picture of the room is saved.",
              };
            },
          },
        ]}
      />
    </>
  );
}
