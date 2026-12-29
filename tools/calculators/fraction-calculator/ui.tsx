import { Button, Input, Select } from "@ui";
import { useState } from "react";
import {
  calculate,
  decimalText,
  fractionText,
  mixedText,
  OPERATIONS,
  type Operation,
} from "./logic";

// The workspace of Fraction Calculator: two numbers and an operation, the answer in three forms and
// every step of the working. It follows every keystroke. Nothing is stored or sent.

const NAMES: Readonly<Record<Operation, string>> = {
  add: "Add (+)",
  subtract: "Subtract (−)",
  multiply: "Multiply (×)",
  divide: "Divide (÷)",
  compare: "Compare (<, =, >)",
  simplify: "Simplify the first number",
};
const WORDS = { "<": "is less than", ">": "is greater than", "=": "is equal to" } as const;

export default function ToolUi() {
  const [first, setFirst] = useState("1 1/2");
  const [second, setSecond] = useState("2/3");
  const [operation, setOperation] = useState<Operation>("add");

  const result = calculate(first, second, operation);
  const answer = result.ok ? result.answer : null;

  return (
    <>
      <div className="grid items-start gap-3 sm:grid-cols-3">
        <Input
          id="fraction-first"
          label="First number"
          hint="Such as 3/4, 5 or 0.75. A mixed number needs a space: 2 3/4."
          className="font-mono"
          autoComplete="off"
          spellCheck={false}
          value={first}
          error={!result.ok && result.field === "first" ? result.error : undefined}
          onChange={(event) => setFirst(event.target.value)}
        />
        <Select
          id="fraction-operation"
          label="Operation"
          value={operation}
          onChange={(event) =>
            setOperation(OPERATIONS.find((name) => name === event.target.value) ?? "add")
          }
        >
          {OPERATIONS.map((name) => (
            <option key={name} value={name}>
              {NAMES[name]}
            </option>
          ))}
        </Select>
        {operation !== "simplify" && (
          <Input
            id="fraction-second"
            label="Second number"
            className="font-mono"
            autoComplete="off"
            spellCheck={false}
            value={second}
            error={!result.ok && result.field === "second" ? result.error : undefined}
            onChange={(event) => setSecond(event.target.value)}
          />
        )}
      </div>
      <div className="ni-workspace__actions">
        <Button
          variant="ghost"
          size="sm"
          disabled={operation === "simplify"}
          onClick={() => {
            setFirst(second);
            setSecond(first);
          }}
        >
          Swap the numbers
        </Button>
        <Button
          variant="ghost"
          size="sm"
          disabled={!answer}
          onClick={() => {
            if (answer) setFirst(fractionText(answer));
          }}
        >
          Go on with the answer
        </Button>
      </div>
      <div aria-live="polite" className="grid gap-3">
        <p id="fraction-answer" className="font-mono text-4xl font-semibold break-all">
          {!result.ok
            ? "–"
            : answer
              ? fractionText(answer)
              : `${first.trim()} ${result.relation} ${second.trim()}`}
        </p>
        {result.ok && result.relation && (
          <p id="fraction-relation">The first number {WORDS[result.relation]} the second.</p>
        )}
        {answer && (
          <dl className="grid gap-1 text-sm">
            {(
              [
                ["mixed", "Mixed number", mixedText(answer)],
                ["decimal", "Decimal", decimalText(answer)],
              ] as const
            ).map(([id, label, value]) => (
              <div key={id} className="flex flex-wrap justify-between gap-2" data-stat={id}>
                <dt>{label}</dt>
                <dd className="font-mono font-semibold break-all">{value}</dd>
              </div>
            ))}
          </dl>
        )}
      </div>
      {result.ok && (
        <section aria-labelledby="fraction-steps-title" className="grid gap-2">
          <h3 id="fraction-steps-title" className="text-sm font-medium">
            Working
          </h3>
          <ol id="fraction-steps" className="grid list-decimal gap-3 pl-6">
            {result.steps.map((step, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: a step has no identity but its place
              <li key={index}>
                <span className="text-sm text-fg-muted">{step.title}</span>
                <br />
                <span className="font-mono wrap-anywhere">{step.text}</span>
              </li>
            ))}
          </ol>
        </section>
      )}
    </>
  );
}
