import { Button, Input, Select, StatGrid, Switch, saveFile, Textarea } from "@ui";
import { useMemo, useState } from "react";
import {
  type Draw,
  draw,
  type FieldName,
  type Input as Form,
  MAX_COUNT,
  MAX_PLACES,
  type Order,
  plan,
  toCsv,
} from "./logic";

// The workspace of Random Number Generator: the range and its options, checked while typing, then
// the draw. Numbers come from crypto.getRandomValues. Nothing is stored or sent.

const next32 = () => crypto.getRandomValues(new Uint32Array(1))[0] ?? 0;
const number = new Intl.NumberFormat("en-US");

const FIRST: Form = {
  min: "1",
  max: "100",
  count: "1",
  places: 0,
  multiple: "",
  exclude: "",
  unique: true,
  order: "drawn",
};

const PRESETS: readonly { label: string; form: Partial<Form> }[] = [
  { label: "1 to 10", form: { max: "10" } },
  { label: "1 to 100", form: {} },
  { label: "6 of 49", form: { max: "49", count: "6", order: "ascending" } },
  { label: "0 to 1, 4 decimals", form: { min: "0", max: "1", places: 4 } },
];

/** Numbers shown as large tiles; longer draws are in the text box only. */
const MAX_TILES = 20;
const SEPARATORS = { line: "\n", comma: ", ", space: " " } as const;

export default function ToolUi() {
  const [form, setForm] = useState(FIRST);
  const [result, setResult] = useState<Draw | null>(null);
  const [draws, setDraws] = useState(0);
  const [separator, setSeparator] = useState<keyof typeof SEPARATORS>("line");
  const [message, setMessage] = useState("");

  const planned = useMemo(() => plan(form), [form]);
  const error = (field: FieldName) =>
    !planned.ok && planned.field === field ? planned.error : undefined;
  const change = (part: Partial<Form>) => setForm((now) => ({ ...now, ...part }));
  const drawFrom = (next: Form) => {
    const ready = plan(next);
    if (!ready.ok) return;
    setResult(draw(ready, next32));
    setDraws((n) => n + 1);
    setMessage("");
  };
  const list = result?.numbers.join(SEPARATORS[separator]) ?? "";

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(list);
      setMessage("Copied.");
    } catch {
      setMessage("Your browser did not allow copying. Select the text and copy it instead.");
    }
  };

  return (
    <>
      <form
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          drawFrom(form);
        }}
      >
        <div className="grid items-start gap-3 sm:grid-cols-3">
          <Input
            id="rng-min"
            label="Lowest"
            autoComplete="off"
            value={form.min}
            error={error("min")}
            onChange={(event) => change({ min: event.target.value })}
          />
          <Input
            id="rng-max"
            label="Highest"
            autoComplete="off"
            value={form.max}
            error={error("max")}
            onChange={(event) => change({ max: event.target.value })}
          />
          <Input
            id="rng-count"
            label="How many"
            type="number"
            inputMode="numeric"
            min={1}
            max={MAX_COUNT}
            value={form.count}
            error={error("count")}
            onChange={(event) => change({ count: event.target.value })}
          />
        </div>
        <Switch
          id="rng-unique"
          label="No repeats"
          checked={form.unique}
          onChange={(event) => change({ unique: event.target.checked })}
        />
        <div className="grid items-start gap-3 sm:grid-cols-2">
          <Select
            id="rng-places"
            label="Decimal places"
            value={form.places}
            onChange={(event) => change({ places: Number(event.target.value) })}
          >
            {Array.from({ length: MAX_PLACES + 1 }, (_, places) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: the key is the number of places itself
              <option key={places} value={places}>
                {places === 0 ? "None, whole numbers" : places}
              </option>
            ))}
          </Select>
          <Select
            id="rng-order"
            label="Order"
            value={form.order}
            onChange={(event) => change({ order: event.target.value as Order })}
          >
            <option value="drawn">As drawn</option>
            <option value="ascending">Lowest first</option>
            <option value="descending">Highest first</option>
          </Select>
          <Input
            id="rng-multiple"
            label="Only multiples of"
            hint="Optional: 5 draws from …, 5, 10, 15, …"
            autoComplete="off"
            value={form.multiple}
            error={error("multiple")}
            onChange={(event) => change({ multiple: event.target.value })}
          />
          <Input
            id="rng-exclude"
            label="Leave out"
            hint="Optional: numbers and ranges, such as 13, 20 to 29"
            autoComplete="off"
            value={form.exclude}
            error={error("exclude")}
            onChange={(event) => change({ exclude: event.target.value })}
          />
        </div>
        <p id="rng-available" className="text-sm text-fg-muted">
          {planned.ok
            ? `${planned.available.toLocaleString("en-US")} possible ${planned.available === 1n ? "number" : "numbers"}, each equally likely.`
            : "Correct the marked box to draw."}
        </p>
        <div className="ni-workspace__actions">
          <Button id="rng-draw" type="submit" variant="primary" disabled={!planned.ok}>
            {result ? "Draw again" : "Draw"}
          </Button>
          {PRESETS.map((preset) => (
            <Button
              key={preset.label}
              variant="ghost"
              size="sm"
              onClick={() => {
                const next = { ...FIRST, ...preset.form };
                setForm(next);
                drawFrom(next);
              }}
            >
              {preset.label}
            </Button>
          ))}
        </div>
      </form>

      {result && (
        <section aria-labelledby="rng-result-title" className="grid gap-3" data-draws={draws}>
          <h3 id="rng-result-title" className="text-sm font-medium">
            Result
          </h3>
          <div aria-live="polite">
            {result.numbers.length <= MAX_TILES ? (
              <ol id="rng-tiles" className="flex flex-wrap gap-2">
                {result.numbers.map((value, index) => (
                  <li
                    // biome-ignore lint/suspicious/noArrayIndexKey: a drawn number has no identity but its place
                    key={index}
                    className="rounded-md border border-border-strong bg-surface-raised px-3 py-2 text-3xl font-semibold tabular-nums break-all"
                  >
                    {value}
                  </li>
                ))}
              </ol>
            ) : (
              <p>{number.format(result.numbers.length)} numbers drawn.</p>
            )}
          </div>
          {result.numbers.length > 1 && (
            <>
              <StatGrid
                items={[
                  { id: "sum", label: "Sum", value: result.sum },
                  { id: "average", label: "Average", value: result.average },
                  { id: "lowest", label: "Lowest drawn", value: result.lowest },
                  { id: "highest", label: "Highest drawn", value: result.highest },
                ]}
              />
              <Select
                id="rng-separator"
                label="Write the list with"
                value={separator}
                onChange={(event) => setSeparator(event.target.value as keyof typeof SEPARATORS)}
              >
                <option value="line">One number per line</option>
                <option value="comma">Commas</option>
                <option value="space">Spaces</option>
              </Select>
              <Textarea id="rng-list" label="The list" readOnly rows={6} value={list} />
            </>
          )}
          <div className="ni-workspace__actions">
            <Button variant="secondary" size="sm" onClick={copy}>
              Copy
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => saveFile(`${list}\n`, "random-numbers.txt")}
            >
              Save as TXT
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() =>
                saveFile(toCsv(result.numbers), "random-numbers.csv", {
                  type: "text/csv;charset=utf-8",
                  extension: "csv",
                })
              }
            >
              Save as CSV
            </Button>
          </div>
          <p className="text-sm text-fg-muted" aria-live="polite">
            {message}
          </p>
        </section>
      )}
    </>
  );
}
