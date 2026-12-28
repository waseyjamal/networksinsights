import { Button, Input, Select } from "@ui";
import { useLayoutEffect, useRef, useState } from "react";
import { type Angle, MAX_LENGTH, plainText, run, shownText } from "./logic";

// The workspace of Scientific Calculator: one line to type in, the result as it is typed, a keypad,
// a memory and the last results. The keypad writes at the cursor. Nothing is stored or sent.

interface Key {
  /** What the key shows, and what it writes unless `text` says otherwise. */
  label: string;
  text?: string;
  /** What a screen reader says for a sign. It starts with a label that is letters, for voice control. */
  name?: string;
}

const FUNCTION_KEYS: Key[] = [
  { label: "sin", text: "sin(" },
  { label: "cos", text: "cos(" },
  { label: "tan", text: "tan(" },
  { label: "ln", text: "ln(" },
  { label: "log", text: "log(" },
  { label: "asin", text: "asin(" },
  { label: "acos", text: "acos(" },
  { label: "atan", text: "atan(" },
  { label: "√", text: "√(", name: "Square root" },
  { label: "∛", text: "cbrt(", name: "Cube root" },
  { label: "x²", text: "²", name: "x², squared" },
  { label: "xʸ", text: "^", name: "xʸ, to the power of" },
  { label: "n!", text: "!", name: "n!, factorial" },
  { label: "nCr", text: "nCr(", name: "nCr, combinations" },
  { label: "nPr", text: "nPr(", name: "nPr, permutations" },
  { label: "π", name: "Pi" },
  { label: "e" },
  { label: "%", name: "Percent" },
  { label: ",", name: "Comma" },
  { label: "EXP", text: "e", name: "EXP, times ten to the power of" },
];

const NUMBER_KEYS: Key[] = [
  { label: "7" },
  { label: "8" },
  { label: "9" },
  { label: "(", name: "Open bracket" },
  { label: ")", name: "Close bracket" },
  { label: "4" },
  { label: "5" },
  { label: "6" },
  { label: "×", name: "Times" },
  { label: "÷", name: "Divided by" },
  { label: "1" },
  { label: "2" },
  { label: "3" },
  { label: "+", name: "Plus" },
  { label: "−", name: "Minus" },
  { label: "0" },
  { label: ".", name: "Decimal point" },
  { label: "Ans", text: "ans", name: "Ans, last answer" },
];

/** Signs that carry on from a finished result instead of starting a new line. */
const CARRIES_ON = ["+", "−", "×", "÷", "^", "²", "!", "%"];

const MAX_HISTORY = 20;

interface Past {
  id: number;
  expression: string;
  value: number;
}

export default function ToolUi() {
  const [text, setText] = useState("2 × sin(30) + √(16)");
  // The selected part of the line; both ends are the same when it is only a cursor.
  const [span, setSpan] = useState({ start: 19, end: 19 });
  const [done, setDone] = useState(false);
  const [angle, setAngle] = useState<Angle>("deg");
  const [ans, setAns] = useState(0);
  const [mem, setMem] = useState(0);
  const [history, setHistory] = useState<Past[]>([]);
  // After "=" the result stays as it was worked out, although `ans` has changed since.
  const [finished, setFinished] = useState<number | null>(null);
  const [message, setMessage] = useState("");
  const line = useRef<HTMLDivElement>(null);
  // Where a key left the cursor, until the line shows it.
  const place = useRef<number | null>(null);

  /** Changes the memory and shows it, also where "Copied." stood. */
  const remember = (next: number) => {
    setMem(next);
    setMessage("");
  };

  const live = run({ expression: text, angle, ans, mem });
  const value = done && finished !== null ? finished : live.ok ? live.value : null;
  const empty = text.trim() === "";

  // A key writes in the middle of the line: put the cursor back behind what it wrote, but only when
  // the line has the focus, so that a phone does not open its keyboard. Only a key does this: moving
  // the cursor after a selection by the visitor would undo that selection.
  useLayoutEffect(() => {
    if (place.current === null) return;
    const box = line.current?.querySelector("input");
    if (box && box === document.activeElement) {
      box.setSelectionRange(place.current, place.current);
    }
    place.current = null;
  });

  const edit = (value: string, at: number) => {
    const end = Math.min(at, MAX_LENGTH);
    setText(value.slice(0, MAX_LENGTH));
    setSpan({ start: end, end });
    setDone(false);
    setMessage("");
  };
  /** Puts a piece where the selection is, as typing it would. */
  const replace = (start: number, end: number, piece: string) => {
    place.current = Math.min(start + piece.length, MAX_LENGTH);
    edit(text.slice(0, start) + piece + text.slice(end), start + piece.length);
  };
  const write = (piece: string) => {
    if (done) replace(0, text.length, CARRIES_ON.includes(piece) ? `ans${piece}` : piece);
    else replace(span.start, span.end, piece);
  };
  const erase = () => {
    if (span.start !== span.end) return replace(span.start, span.end, "");
    if (span.end === 0) return;
    // A whole name with its bracket goes in one press.
    const before = text.slice(0, span.end);
    const size = /(?:[a-z]+|√)\($|ans$|mem$/i.exec(before)?.[0].length ?? 1;
    replace(span.end - size, span.end, "");
  };
  const equals = () => {
    if (!live.ok || done) return;
    setHistory((list) =>
      [{ id: (list[0]?.id ?? 0) + 1, expression: text.trim(), value: live.value }, ...list].slice(
        0,
        MAX_HISTORY,
      ),
    );
    setFinished(live.value);
    setAns(live.value);
    setDone(true);
  };
  const copy = async () => {
    if (value === null) return;
    try {
      await navigator.clipboard.writeText(plainText(value));
      setMessage("Copied.");
    } catch {
      setMessage("Your browser did not allow copying. Select the result and copy it instead.");
    }
  };

  const key = ({ label, text: piece = label, name }: Key, main: boolean) => (
    <Button
      key={label}
      variant={main ? "secondary" : "ghost"}
      aria-label={name}
      // Keeps the focus, and with it the cursor, in the line.
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => write(piece)}
    >
      {label}
    </Button>
  );

  return (
    <>
      <div ref={line}>
        <Input
          id="sci-line"
          label="Expression"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={MAX_LENGTH}
          value={text}
          onChange={(event) =>
            edit(event.target.value, event.target.selectionStart ?? event.target.value.length)
          }
          onSelect={(event) => {
            const box = event.currentTarget;
            if (box !== document.activeElement) return;
            const end = box.selectionEnd ?? box.value.length;
            setSpan({ start: box.selectionStart ?? end, end });
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === "=") {
              event.preventDefault();
              equals();
            }
          }}
        />
      </div>
      <div className="grid gap-1" aria-live="polite">
        <p id="sci-result" className="text-3xl font-semibold tabular-nums break-words">
          {value === null ? "–" : `${done ? "= " : ""}${shownText(value)}`}
        </p>
        <p id="sci-problem" className="min-h-6 text-sm text-fg-muted">
          {value !== null || live.ok
            ? ""
            : empty
              ? "Type an expression or use the keys."
              : `${live.error} (at character ${Math.min(live.at + 1, text.length)})`}
        </p>
      </div>
      <div className="grid grid-cols-2 items-end gap-3">
        <Select
          id="sci-angle"
          label="Angles in"
          value={angle}
          onChange={(event) => {
            setAngle(event.target.value === "rad" ? "rad" : "deg");
            setDone(false);
          }}
        >
          <option value="deg">Degrees</option>
          <option value="rad">Radians</option>
        </Select>
        <Button variant="secondary" disabled={value === null} onClick={copy}>
          Copy result
        </Button>
      </div>
      <fieldset className="grid grid-cols-5 gap-1" aria-label="Functions">
        {FUNCTION_KEYS.map((entry) => key(entry, false))}
      </fieldset>
      <fieldset className="grid grid-cols-5 gap-1" aria-label="Numbers and signs">
        {NUMBER_KEYS.map((entry) => key(entry, true))}
        <Button
          variant="secondary"
          aria-label="Delete the last character"
          onMouseDown={(event) => event.preventDefault()}
          onClick={erase}
        >
          ⌫
        </Button>
        <Button
          aria-label="Equals"
          disabled={!live.ok}
          onMouseDown={(event) => event.preventDefault()}
          onClick={equals}
        >
          =
        </Button>
      </fieldset>
      <div className="ni-workspace__actions">
        <Button variant="secondary" size="sm" onClick={() => edit("", 0)}>
          Clear
        </Button>
        <Button
          variant="ghost"
          size="sm"
          aria-label="M+, add the result to the memory"
          disabled={value === null}
          onClick={() => remember(mem + (value ?? 0))}
        >
          M+
        </Button>
        <Button
          variant="ghost"
          size="sm"
          aria-label="M−, take the result from the memory"
          disabled={value === null}
          onClick={() => remember(mem - (value ?? 0))}
        >
          M−
        </Button>
        <Button
          variant="ghost"
          size="sm"
          aria-label="MR, write the memory in the line"
          onClick={() => write("mem")}
        >
          MR
        </Button>
        <Button
          variant="ghost"
          size="sm"
          aria-label="MC, clear the memory"
          disabled={mem === 0}
          onClick={() => remember(0)}
        >
          MC
        </Button>
      </div>
      <p id="sci-memory" className="text-sm text-fg-muted" aria-live="polite">
        {message || `Memory: ${shownText(mem)}`}
      </p>
      {history.length > 0 && (
        <section aria-labelledby="sci-history-title" className="grid gap-2">
          <h3 id="sci-history-title" className="text-sm font-medium">
            Past results
          </h3>
          <ul id="sci-history" className="grid gap-1">
            {history.map((past) => (
              <li key={past.id} className="flex flex-wrap items-center justify-between gap-2">
                <span className="min-w-0 break-words tabular-nums">
                  {past.expression} = <strong>{shownText(past.value)}</strong>
                </span>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={`Use again: ${past.expression}`}
                  onClick={() => edit(past.expression, past.expression.length)}
                >
                  Use again
                </Button>
              </li>
            ))}
          </ul>
          <div className="ni-workspace__actions">
            <Button variant="ghost" size="sm" onClick={() => setHistory([])}>
              Clear past results
            </Button>
          </div>
        </section>
      )}
    </>
  );
}
