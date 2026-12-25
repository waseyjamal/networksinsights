import { type KeyboardEvent, useLayoutEffect, useRef, useState } from "react";
import type { ChartBox } from "../attrs";
import { Button } from "./Button";

// A chart as a picture that can be zoomed and moved around in, with its boxes as buttons over it, such
// as the people of a family tree (ADR 0096). A box is chosen with a click, or with the arrow keys,
// which go to the nearest box that way: only one box takes Tab, so a chart of 300 boxes is one stop.
// Places are fractions of the chart, 0 to 1 from the top left.

export interface ChartViewProps {
  /** Required. It is the `id` of the part that scrolls. */
  id: string;
  label: string;
  hint?: string | undefined;
  /** The picture of the chart; nothing shows an empty sheet. */
  src?: string | undefined;
  /** The size of the chart in points: it is not shown larger than life until it is zoomed. */
  width: number;
  height: number;
  boxes?: readonly ChartBox[] | undefined;
  selectedId?: string | null | undefined;
  onSelect?: ((id: string) => void) | undefined;
}

const ZOOMS = [1, 1.5, 2, 3, 4, 6, 8, 12] as const;
/** Pixels of the screen for each point at the first zoom, at most. */
const LIFE_SIZE = 4 / 3;

const MOVES: Readonly<Record<string, readonly [number, number]>> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

/** The nearest box in one direction; what lies aside counts as three times as far. */
export function boxTowards(
  boxes: readonly ChartBox[],
  from: ChartBox,
  [dx, dy]: readonly [number, number],
  aspect: number,
): ChartBox | null {
  const middle = (box: ChartBox) => [(box.x + box.width / 2) * aspect, box.y + box.height / 2];
  const [x = 0, y = 0] = middle(from);
  let best: ChartBox | null = null;
  let least = Number.POSITIVE_INFINITY;
  for (const box of boxes) {
    if (box.id === from.id) continue;
    const [bx = 0, by = 0] = middle(box);
    const along = (bx - x) * dx + (by - y) * dy;
    const aside = Math.abs((bx - x) * dy) + Math.abs((by - y) * dx);
    if (along <= 1e-6 || aside > along * 4) continue;
    const far = along + aside * 3;
    if (far < least) {
      least = far;
      best = box;
    }
  }
  return best;
}

export function ChartView({
  id,
  label,
  hint,
  src,
  width,
  height,
  boxes = [],
  selectedId = null,
  onSelect,
}: ChartViewProps) {
  const [step, setStep] = useState(0);
  const scroller = useRef<HTMLDivElement>(null);
  const shown = useRef(step);
  const zoom = ZOOMS[step] ?? 1;
  const chosen = boxes.find((box) => box.id === selectedId);
  const stop = chosen?.id ?? boxes[0]?.id;

  // What was in the middle stays there when the zoom changes.
  useLayoutEffect(() => {
    const view = scroller.current;
    const ratio = zoom / (ZOOMS[shown.current] ?? 1);
    shown.current = step;
    if (!view || ratio === 1) return;
    view.scrollLeft = (view.scrollLeft + view.clientWidth / 2) * ratio - view.clientWidth / 2;
    view.scrollTop = (view.scrollTop + view.clientHeight / 2) * ratio - view.clientHeight / 2;
  }, [zoom, step]);

  // A box chosen elsewhere, such as a person just added, comes into view; the page itself stays.
  const [left, top] = [chosen?.x, chosen?.y];
  // biome-ignore lint/correctness/useExhaustiveDependencies: only a new choice or a new place moves the view
  useLayoutEffect(() => {
    const view = scroller.current;
    if (!view || !chosen) return;
    const into = (start: number, size: number, from: number, room: number) =>
      start < from || start + size > from + room ? start + size / 2 - room / 2 : from;
    const { scrollWidth: wide, scrollHeight: high } = view;
    view.scrollLeft = into(chosen.x * wide, chosen.width * wide, view.scrollLeft, view.clientWidth);
    view.scrollTop = into(chosen.y * high, chosen.height * high, view.scrollTop, view.clientHeight);
  }, [chosen?.id, left, top]);

  const onKey = (event: KeyboardEvent<HTMLButtonElement>, box: ChartBox) => {
    const move = MOVES[event.key];
    if (!move) return;
    event.preventDefault();
    const next = boxTowards(boxes, box, move, width / height);
    if (!next) return;
    onSelect?.(next.id);
    scroller.current?.querySelector<HTMLElement>(`[data-box="${CSS.escape(next.id)}"]`)?.focus();
  };

  // Rounded to a hundredth of a percent, so a place is the same text on every render.
  const percent = (value: number) => `${Math.round(value * 10000) / 100}%`;

  return (
    <div className="ni-field ni-chart">
      <div className="ni-chart__bar">
        <p className="ni-field__label" id={`${id}-label`}>
          {label}
        </p>
        <div className="ni-chart__zoom">
          <Button
            size="sm"
            variant="ghost"
            aria-label="Zoom out"
            disabled={step === 0}
            onClick={() => setStep(step - 1)}
          >
            −
          </Button>
          <Button
            size="sm"
            variant="ghost"
            aria-label="Fit all of it in view"
            disabled={step === 0}
            onClick={() => setStep(0)}
          >
            Fit
          </Button>
          <Button
            size="sm"
            variant="ghost"
            aria-label="Zoom in"
            disabled={step === ZOOMS.length - 1}
            onClick={() => setStep(step + 1)}
          >
            +
          </Button>
        </div>
      </div>
      <section
        ref={scroller}
        id={id}
        className="ni-chart__view"
        aria-labelledby={`${id}-label`}
        aria-describedby={hint ? `${id}-hint` : undefined}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: a part that scrolls must be reachable to scroll it with the keys
        tabIndex={0}
      >
        <div
          className="ni-chart__sheet"
          style={{
            width: `calc(min(100%, ${Math.round(width * LIFE_SIZE)}px) * ${zoom})`,
            aspectRatio: `${Math.round(width)} / ${Math.round(height)}`,
          }}
        >
          {src && <img className="ni-chart__image" src={src} alt="" draggable={false} />}
          {boxes.map((box) => (
            <button
              key={box.id}
              type="button"
              className="ni-chart__box"
              data-box={box.id}
              aria-label={box.label}
              aria-pressed={box.id === selectedId}
              tabIndex={box.id === stop ? 0 : -1}
              style={{
                left: percent(box.x),
                top: percent(box.y),
                width: percent(box.width),
                height: percent(box.height),
              }}
              onClick={() => onSelect?.(box.id)}
              onKeyDown={(event) => onKey(event, box)}
            />
          ))}
        </div>
      </section>
      {hint && (
        <p className="ni-field__hint" id={`${id}-hint`}>
          {hint}
        </p>
      )}
    </div>
  );
}
