import { Button, Input } from "@ui";
import { useState } from "react";
import {
  bitsOf,
  LETTERS,
  labelOf,
  lettersOf,
  needsOf,
  type Sheet,
  setAnswer,
  setName,
  type Test,
} from "./logic";
import { SheetView } from "./sheet-view";

// What only the teacher can say about a sheet: one thing at a time, with the picture of that place.

/** The answers a question can be given. */
export function AnswerButtons({
  test,
  sheet,
  question,
  onChange,
}: {
  test: Test;
  sheet: Sheet;
  question: number;
  onChange: (change: Partial<Sheet>) => void;
}) {
  const bits = bitsOf(sheet.answers[question] ?? "0");
  const open = sheet.doubts.includes(question);
  const give = (value: number) => onChange(setAnswer(sheet, question, value));
  return (
    <div className="flex flex-wrap gap-2">
      {[...LETTERS].slice(0, test.spec.choices).map((letter, choice) => (
        <Button
          key={letter}
          aria-pressed={!open && bits === 1 << choice}
          onClick={() => give(1 << choice)}
        >
          {letter}
        </Button>
      ))}
      <Button aria-pressed={!open && bits === 0} onClick={() => give(0)}>
        Empty
      </Button>
      {lettersOf(bits).length > 1 && (
        <Button aria-pressed={!open} onClick={() => give(bits)}>
          Two answers, wrong
        </Button>
      )}
    </div>
  );
}

export function RollField({
  id,
  digits,
  roll,
  onChange,
}: {
  id: string;
  digits: number;
  roll: string;
  onChange: (roll: string) => void;
}) {
  const [typed, setTyped] = useState(roll.includes("?") ? "" : roll);
  const good = /^\d+$/.test(typed) && typed.length <= digits;
  return (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (good) onChange(typed.padStart(digits, "0"));
      }}
    >
      <Input
        id={id}
        label="Roll number"
        inputMode="numeric"
        autoComplete="off"
        maxLength={digits}
        value={typed}
        onChange={(event) => setTyped(event.target.value.replace(/\D/g, ""))}
      />
      <Button type="submit" disabled={!good}>
        Use this number
      </Button>
    </form>
  );
}

export function ToCheck({
  test,
  pictureOf,
  onChange,
}: {
  test: Test;
  pictureOf: (sheet: Sheet) => string | undefined;
  onChange: (id: number, change: Partial<Sheet>) => void;
}) {
  const waiting = test.sheets.filter((sheet) => needsOf(test, sheet).all > 0);
  const sheet = waiting[0];
  if (!sheet) return null;
  const needs = needsOf(test, sheet);
  const things = waiting.reduce((sum, one) => sum + needsOf(test, one).all, 0);
  const question = sheet.doubts[0] ?? 0;
  const picture = pictureOf(sheet);
  const change = (next: Partial<Sheet>) => onChange(sheet.id, next);
  return (
    <section
      className="grid gap-3 rounded-lg border border-border bg-surface-raised p-4"
      aria-labelledby="test-paper-checker-check-title"
      id="test-paper-checker-check"
    >
      <h3 className="font-semibold text-lg" id="test-paper-checker-check-title">
        {things === 1 ? "1 thing for you to check" : `${things} things for you to check`}
      </h3>
      <p>
        <span className="font-medium">{`${labelOf(test, sheet)}. `}</span>
        {needs.roll
          ? "The roll number is not clear."
          : needs.set
            ? "Which set is this?"
            : lettersOf(bitsOf(sheet.answers[question] ?? "0")).length > 1
              ? `Question ${question + 1} has more than one mark.`
              : `The mark for question ${question + 1} is not clear.`}
      </p>
      {picture ? (
        <div className={needs.roll ? "max-w-60" : "max-w-md"}>
          <SheetView
            test={test}
            sheet={sheet}
            picture={picture}
            part={needs.roll ? "roll" : needs.set ? "set" : question}
            label={
              needs.roll || needs.set
                ? "This part of the sheet"
                : `Question ${question + 1} on the sheet`
            }
          />
        </div>
      ) : (
        <p className="text-sm text-fg-muted">
          The picture is gone, because pictures are never kept. Look at the sheet on paper.
        </p>
      )}
      {needs.roll ? (
        <RollField
          key={sheet.id}
          id="test-paper-checker-check-roll"
          digits={test.spec.digits}
          roll={sheet.roll}
          onChange={(roll) => change({ roll })}
        />
      ) : needs.set ? (
        <div className="flex gap-2">
          {[0, 1, 2, 3].map((set) => (
            <Button key={set} onClick={() => change({ set })}>
              {`Set ${setName(set)}`}
            </Button>
          ))}
        </div>
      ) : (
        <AnswerButtons test={test} sheet={sheet} question={question} onChange={change} />
      )}
    </section>
  );
}
