import { Alert, Button, Checkbox, Input, Select, StatGrid } from "@ui";
import { useState } from "react";
import {
  figure,
  isBlank,
  MAX_SHAPES,
  type MaterialField,
  material,
  money,
  type PriceUnit,
  SHAPES,
  type Shape,
  type ShapeId,
  SQFT_IN_ACRE,
  SQFT_IN_M2,
  type System,
  total,
} from "./logic";

// The workspace of Square Footage Calculator: a list of shapes, their total in four units, and the
// material with waste, boxes and cost. It follows every keystroke. Nothing is stored or sent.

interface Item extends Shape {
  id: number;
}

const FIRST: Item[] = [{ id: 1, kind: "rectangle", sides: ["12' 6\"", "10"], remove: false }];

export default function ToolUi() {
  const [system, setSystem] = useState<System>("feet");
  const [items, setItems] = useState(FIRST);
  const [next, setNext] = useState(2);
  const [buy, setBuy] = useState<Record<MaterialField, string>>({
    waste: "10",
    box: "",
    price: "",
  });
  const [priceUnit, setPriceUnit] = useState<PriceUnit>("area");

  const sum = total(items, system);
  const unit = system === "feet" ? "sq ft" : "m²";
  const plan = sum.sqft === null ? null : material(sum.sqft, buy, priceUnit, system);
  const change = (id: number, part: Partial<Shape>) =>
    setItems((now) => now.map((item) => (item.id === id ? { ...item, ...part } : item)));
  const shown = (sqft: number) => figure(system === "feet" ? sqft : sqft * SQFT_IN_M2);
  const buyBox = (field: MaterialField, label: string) => (
    <Input
      id={`sqft-${field}`}
      label={label}
      inputMode="decimal"
      autoComplete="off"
      value={buy[field]}
      error={plan && !plan.ok && plan.field === field ? plan.error : undefined}
      onChange={(event) => setBuy((now) => ({ ...now, [field]: event.target.value }))}
    />
  );

  return (
    <>
      <Select
        id="sqft-system"
        label="Measured in"
        value={system}
        onChange={(event) => setSystem(event.target.value === "metres" ? "metres" : "feet")}
      >
        <option value="feet">Feet and inches</option>
        <option value="metres">Metres</option>
      </Select>
      <ul className="grid gap-4">
        {items.map((item, index) => {
          const area = sum.areas[index];
          return (
            <li
              key={item.id}
              className="rounded-md border border-border p-4"
              data-shape={index + 1}
            >
              <fieldset className="grid gap-3">
                <legend className="float-left mb-2 text-sm font-semibold">Area {index + 1}</legend>
                <div className="grid items-start gap-3 sm:grid-cols-3">
                  <Select
                    id={`sqft-kind-${item.id}`}
                    label="Shape"
                    value={item.kind}
                    onChange={(event) => change(item.id, { kind: event.target.value as ShapeId })}
                  >
                    {Object.entries(SHAPES).map(([kind, shape]) => (
                      <option key={kind} value={kind}>
                        {shape.name}
                      </option>
                    ))}
                  </Select>
                  {SHAPES[item.kind].sides.map((side, at) => (
                    <Input
                      key={side}
                      id={`sqft-side-${item.id}-${at}`}
                      label={side}
                      autoComplete="off"
                      value={item.sides[at] ?? ""}
                      error={(area && !area.ok && !isBlank(item) && area.errors[at]) || undefined}
                      onChange={(event) =>
                        change(item.id, {
                          sides: Array.from({ length: 4 }, (_, i) =>
                            i === at ? event.target.value : (item.sides[i] ?? ""),
                          ),
                        })
                      }
                    />
                  ))}
                </div>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <Checkbox
                    id={`sqft-remove-${item.id}`}
                    label="Take this area away"
                    checked={item.remove}
                    onChange={(event) => change(item.id, { remove: event.target.checked })}
                  />
                  <span className="text-sm tabular-nums">
                    {area?.ok ? `${item.remove ? "−" : ""}${figure(area.area)} ${unit}` : "–"}
                  </span>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={items.length === 1}
                    aria-label={`Remove area ${index + 1}`}
                    onClick={() => setItems((now) => now.filter((other) => other.id !== item.id))}
                  >
                    Remove
                  </Button>
                </div>
              </fieldset>
            </li>
          );
        })}
      </ul>
      <div className="ni-workspace__actions">
        <Button
          variant="secondary"
          disabled={items.length >= MAX_SHAPES}
          onClick={() => {
            setItems((now) => [...now, { id: next, kind: "rectangle", sides: [], remove: false }]);
            setNext(next + 1);
          }}
        >
          Add an area
        </Button>
      </div>
      {sum.error && <Alert tone="warning">{sum.error}</Alert>}
      <div id="sqft-total" aria-live="polite">
        <StatGrid
          items={[
            { id: "sqft", label: "Square feet", value: sum.sqft === null ? "–" : figure(sum.sqft) },
            {
              id: "sqyd",
              label: "Square yards",
              value: sum.sqft === null ? "–" : figure(sum.sqft / 9),
            },
            {
              id: "m2",
              label: "Square metres",
              value: sum.sqft === null ? "–" : figure(sum.sqft * SQFT_IN_M2),
            },
            {
              id: "acres",
              label: "Acres",
              value: sum.sqft === null ? "–" : (sum.sqft / SQFT_IN_ACRE).toFixed(4),
            },
          ]}
        />
      </div>
      <section aria-labelledby="sqft-buy-title" className="grid gap-3">
        <h3 id="sqft-buy-title" className="text-sm font-medium">
          Material to buy
        </h3>
        <div className="grid items-start gap-3 sm:grid-cols-2">
          {buyBox("waste", "Extra for waste (%)")}
          {buyBox("box", `One box covers (${unit}, optional)`)}
          {buyBox("price", "Price (optional)")}
          <Select
            id="sqft-price-unit"
            label="The price is for"
            value={priceUnit}
            onChange={(event) => setPriceUnit(event.target.value === "box" ? "box" : "area")}
          >
            <option value="area">One {unit}</option>
            <option value="box">One box</option>
          </Select>
        </div>
        <p id="sqft-buy" className="text-lg font-semibold" aria-live="polite">
          {plan?.ok
            ? [
                `${shown(plan.sqft)} ${unit} with waste`,
                ...(plan.boxes === null
                  ? []
                  : [`${figure(plan.boxes)} ${plan.boxes === 1 ? "box" : "boxes"}`]),
                ...(plan.cost === null ? [] : [`cost ${money(plan.cost)}`]),
              ].join(", ")
            : "–"}
        </p>
      </section>
    </>
  );
}
