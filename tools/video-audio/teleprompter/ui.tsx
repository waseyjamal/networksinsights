import {
  Alert,
  Button,
  createWorkerClient,
  Dropzone,
  openDeviceStore,
  Select,
  Switch,
  Textarea,
  useFullScreen,
  useScreenOn,
  WorkerJobError,
} from "@ui";
import {
  type KeyboardEvent,
  type PointerEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  type Action,
  actionOf,
  COUNTDOWNS,
  changeSpeed,
  emptyWork,
  fileProblem,
  type Input,
  type Job,
  type JobResult,
  LIMITS,
  LINES,
  type LinePlace,
  LOOKS,
  type LookId,
  MARGINS,
  type Mark,
  MESSAGES,
  moveTo,
  nextStop,
  packed,
  paragraphsOf,
  placeOf,
  type Reading,
  SIZES,
  SPEED,
  timeFor,
  totalWords,
  transformOf,
  unpacked,
  waitLeft,
  wordsAt,
  wordsRead,
} from "./logic";

// The workspace of Teleprompter: the script, the screen it is read from, and how it looks. While it
// plays, each frame asks the clock how many words should have been read and puts that place of the text
// on the reading line. The script stays in this browser under the tool's own key (ADR 0086).

const client = createWorkerClient<Job, JobResult>(
  () => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }),
);

const STAGE = "teleprompter-stage";
const SPEEDS = Array.from(
  { length: (SPEED.max - SPEED.min) / SPEED.step + 1 },
  (_, index) => SPEED.min + index * SPEED.step,
);
const LINE_NAMES: Readonly<Record<LinePlace, string>> = {
  near: "Near the top, close to the camera",
  third: "A third of the way down",
  middle: "In the middle",
};
/** A finger or a mouse that moved less than this pressed; it did not pull. */
const PULL = 6;

export default function ToolUi() {
  const store = useMemo(() => openDeviceStore("teleprompter"), []);
  const [work, setWork] = useState<Input>(emptyWork);
  const [refused, setRefused] = useState(false);
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState("");
  const [reading, setReading] = useState<Reading>({ at: 0, since: null });
  // What the line under the text says; the text itself moves without drawing the page again.
  const [shown, setShown] = useState({ words: 0, wait: 0 });
  const view = useRef<HTMLDivElement>(null);
  const text = useRef<HTMLDivElement>(null);
  const marks = useRef<Mark[]>([]);
  const pull = useRef<{ y: number; words: number; moved: boolean } | null>(null);

  const paragraphs = useMemo(() => paragraphsOf(work.script), [work.script]);
  const total = totalWords(paragraphs);
  const playing = reading.since !== null;
  const full = useFullScreen(STAGE);
  const screen = useScreenOn(work.screenOn && playing);
  const now = useRef({ reading, speed: work.speed, total });
  now.current = { reading, speed: work.speed, total };

  useEffect(() => {
    setWork(unpacked(store.read()));
    return store.watch((kept) => setWork(unpacked(kept)));
  }, [store]);

  const change = (part: Partial<Input>) => {
    const next = { ...work, ...part };
    setWork(next);
    setRefused(!store.write(packed(next)));
  };

  const wordsNow = useCallback(() => {
    const { reading: current, speed, total: all } = now.current;
    return wordsRead(current, performance.now(), speed, all);
  }, []);

  /** Puts the place being read on the reading line. */
  const place = useCallback(() => {
    const element = text.current;
    const frame = view.current;
    if (!element || !frame) return;
    const line = (frame.clientHeight * LINES[work.line]) / 100;
    const top = line - placeOf(wordsNow(), marks.current);
    element.style.transform = `translate3d(0, ${top.toFixed(2)}px, 0)`;
  }, [work.line, wordsNow]);

  const measure = useCallback(() => {
    marks.current = [...(text.current?.querySelectorAll<HTMLElement>("[data-words]") ?? [])].map(
      (one) => ({
        words: Number(one.getAttribute("data-words")),
        top: one.offsetTop,
        height: one.offsetHeight,
      }),
    );
    place();
  }, [place]);

  // The lines break elsewhere after a change of text, size or width: the word read stays where it is.
  // biome-ignore lint/correctness/useExhaustiveDependencies: they change where the paragraphs stand
  useLayoutEffect(measure, [measure, paragraphs, work.size, work.margin, reading]);
  useEffect(() => {
    if (typeof ResizeObserver === "undefined" || !view.current || !text.current) return;
    const watcher = new ResizeObserver(measure);
    watcher.observe(view.current);
    watcher.observe(text.current);
    return () => watcher.disconnect();
  }, [measure]);

  useEffect(() => {
    if (!playing) {
      setShown({ words: wordsNow(), wait: 0 });
      return;
    }
    let frame = 0;
    let said = 0;
    const step = () => {
      place();
      const time = performance.now();
      const words = wordsNow();
      const { reading: current, total: all } = now.current;
      if (time - said > 200) {
        said = time;
        setShown({ words, wait: waitLeft(current, time) });
      }
      if (words >= all) {
        setReading({ at: all, since: null });
        return;
      }
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [playing, place, wordsNow]);

  const goTo = (words: number) => {
    const next = moveTo(reading, words, performance.now(), total);
    setReading(next);
    setShown((before) => ({ ...before, words: next.at }));
  };

  const setSpeed = (speed: number) => {
    // The words read so far were read at the old speed.
    if (playing) setReading(moveTo(reading, wordsNow(), performance.now(), total));
    change({ speed });
  };

  const act = (action: Action) => {
    if (total === 0) return;
    const words = wordsNow();
    switch (action) {
      case "toggle":
        if (playing) setReading({ at: words, since: null });
        else {
          const at = words >= total ? 0 : words;
          const wait = work.countdown * 1000;
          setReading({ at, since: performance.now() + wait });
          // The first number is there at once: on a slow device the next frame may come a second later.
          setShown({ words: at, wait });
        }
        break;
      case "faster":
        setSpeed(changeSpeed(work.speed, SPEED.step));
        break;
      case "slower":
        setSpeed(changeSpeed(work.speed, -SPEED.step));
        break;
      case "back":
        goTo(nextStop(words, paragraphs, -1));
        break;
      case "forward":
        goTo(nextStop(words, paragraphs, 1));
        break;
      case "restart":
        goTo(0);
        break;
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const action = actionOf(event.key);
    // Space and Enter on a button press that button.
    const onButton = event.target instanceof HTMLButtonElement;
    if (!action || (action === "toggle" && onButton)) return;
    event.preventDefault();
    act(action);
  };

  // A wheel moves the script only once the prompter is in use, so the page still scrolls past it. React
  // listens passively, which cannot stop the page, so this listener is the browser's own.
  const held = playing || full.active;
  useEffect(() => {
    const frame = view.current;
    if (!frame || !held) return;
    const turn = (event: WheelEvent) => {
      event.preventDefault();
      const { reading: current, total: all } = now.current;
      const words = wordsAt(placeOf(wordsNow(), marks.current) + event.deltaY, marks.current);
      setReading(moveTo(current, words, performance.now(), all));
    };
    frame.addEventListener("wheel", turn, { passive: false });
    return () => frame.removeEventListener("wheel", turn);
  }, [held, wordsNow]);

  const pullStart = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    pull.current = { y: event.clientY, words: wordsNow(), moved: false };
  };
  const pullMove = (event: PointerEvent<HTMLDivElement>) => {
    const from = pull.current;
    if (!from) return;
    const by = (event.clientY - from.y) * (work.flip ? -1 : 1);
    if (!from.moved && Math.abs(by) < PULL) return;
    if (!from.moved) event.currentTarget.setPointerCapture(event.pointerId);
    from.moved = true;
    goTo(wordsAt(placeOf(from.words, marks.current) - by, marks.current));
  };
  const pullEnd = () => {
    const from = pull.current;
    pull.current = null;
    if (from && !from.moved) act("toggle");
  };

  const open = async (files: File[]) => {
    const file = files[0];
    if (!file) return;
    setError("");
    const problem = fileProblem(file);
    if (problem) {
      setError(problem);
      return;
    }
    setOpening(true);
    try {
      const { text: script } = await client.run({ file });
      setReading({ at: 0, since: null });
      change({ script });
    } catch (caught) {
      setError(
        caught instanceof WorkerJobError && caught.expected ? caught.message : MESSAGES.damaged,
      );
    } finally {
      setOpening(false);
    }
  };

  const wait = Math.ceil(shown.wait / 1000);
  const colours = work.look === "dark" ? "bg-black text-white" : "bg-white text-black";

  return (
    <div id="teleprompter-workspace" data-playing={playing} className="grid gap-4">
      <Textarea
        id="teleprompter-script"
        label="Your script"
        rows={7}
        value={work.script}
        maxLength={LIMITS.maxCharacters}
        hint="An empty line leaves a gap, for a breath. The script stays in this browser."
        onChange={(event) => {
          setReading({ at: 0, since: null });
          change({ script: event.target.value });
        }}
      />
      <Dropzone
        id="teleprompter-file"
        accept=".txt,.docx,text/plain"
        multiple={false}
        title={opening ? "Reading the file" : "Or open a file"}
        hint="TXT or DOCX, up to 20 MB. It takes the place of the script above"
        onFiles={(files) => void open(files)}
      />
      {error && (
        <Alert tone="warning" title="This file was not opened">
          {error}
        </Alert>
      )}
      {refused && (
        <Alert tone="warning" title="The script is not kept">
          This browser did not let the page keep your script. Copy it before you leave the page.
        </Alert>
      )}

      <section
        id={STAGE}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: it takes the keys of a remote control
        tabIndex={0}
        aria-label="The prompter. Space starts and stops, the up and down arrows change the speed, left and right go back and on."
        onKeyDown={onKeyDown}
        className="flex h-[70vh] min-h-96 flex-col overflow-hidden rounded-md border border-border bg-surface-sunken"
      >
        <div
          ref={view}
          id="teleprompter-view"
          className={`relative min-h-0 flex-1 cursor-pointer select-none overflow-hidden ${colours} ${held ? "touch-none" : ""}`}
          style={{ transform: transformOf(work) }}
          onPointerDown={pullStart}
          onPointerMove={pullMove}
          onPointerUp={pullEnd}
          onPointerCancel={() => {
            pull.current = null;
          }}
        >
          <div
            ref={text}
            id="teleprompter-text"
            className="absolute inset-x-0 top-0 font-semibold leading-snug will-change-transform"
            style={{ fontSize: work.size, paddingInline: `${Math.max(3, work.margin)}%` }}
          >
            {paragraphs.map((one) => (
              <p
                key={one.id}
                data-words={one.words}
                dir="auto"
                className="break-words"
                style={{ marginTop: one.id === 0 ? 0 : one.apart ? "1.1em" : "0.25em" }}
              >
                {one.text}
              </p>
            ))}
            {paragraphs.length === 0 && <p>Your script appears here.</p>}
          </div>
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 flex justify-between text-2xl leading-none"
            style={{ top: `${LINES[work.line]}%` }}
          >
            <span>▸</span>
            <span>◂</span>
          </div>
          {wait > 0 && (
            <p
              id="teleprompter-countdown"
              className={`absolute inset-0 grid place-content-center text-9xl font-semibold tabular-nums ${colours}`}
            >
              {wait}
            </p>
          )}
        </div>
        {/* In full screen the bar is out of the way while the script moves. */}
        <div
          hidden={full.active && playing}
          className="grid gap-2 border-t border-border bg-surface p-3 text-fg"
        >
          <p id="teleprompter-left" className="text-sm text-fg-muted">
            {total === 0
              ? "Type or open a script to begin."
              : `${timeFor(total - shown.words, work.speed)} left of ${timeFor(total, work.speed)}, ${total.toLocaleString("en")} ${total === 1 ? "word" : "words"} at ${work.speed} a minute`}
          </p>
          <div className="ni-workspace__actions">
            <Button
              id="teleprompter-play"
              variant="primary"
              disabled={total === 0}
              onClick={() => {
                act("toggle");
                document.getElementById(STAGE)?.focus({ preventScroll: true });
              }}
            >
              {playing ? "Pause" : "Start"}
            </Button>
            <Button size="sm" disabled={total === 0} onClick={() => act("back")}>
              Back
            </Button>
            <Button size="sm" disabled={total === 0} onClick={() => act("forward")}>
              Forward
            </Button>
            <Button size="sm" disabled={total === 0} onClick={() => act("restart")}>
              To the start
            </Button>
            <Button size="sm" onClick={() => setSpeed(changeSpeed(work.speed, -SPEED.step))}>
              Slower
            </Button>
            <Button size="sm" onClick={() => setSpeed(changeSpeed(work.speed, SPEED.step))}>
              Faster
            </Button>
            {full.supported && (
              <Button size="sm" onClick={full.toggle}>
                {full.active ? "Leave full screen" : "Full screen"}
              </Button>
            )}
          </div>
        </div>
      </section>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Select
          id="teleprompter-speed"
          label="Words a minute"
          value={work.speed}
          onChange={(event) => setSpeed(Number(event.target.value))}
        >
          {SPEEDS.map((speed) => (
            <option key={speed} value={speed}>
              {speed}
            </option>
          ))}
        </Select>
        <Select
          id="teleprompter-size"
          label="Letter size"
          value={work.size}
          onChange={(event) => change({ size: Number(event.target.value) })}
        >
          {SIZES.map((size) => (
            <option key={size} value={size}>
              {size} pixels
            </option>
          ))}
        </Select>
        <Select
          id="teleprompter-margin"
          label="Empty space at each side"
          value={work.margin}
          onChange={(event) => change({ margin: Number(event.target.value) })}
        >
          {MARGINS.map((margin) => (
            <option key={margin} value={margin}>
              {margin === 0 ? "Almost none" : `${margin}%`}
            </option>
          ))}
        </Select>
        <Select
          id="teleprompter-line"
          label="Reading line"
          value={work.line}
          onChange={(event) => change({ line: event.target.value as LinePlace })}
        >
          {(Object.keys(LINES) as LinePlace[]).map((line) => (
            <option key={line} value={line}>
              {LINE_NAMES[line]}
            </option>
          ))}
        </Select>
        <Select
          id="teleprompter-look"
          label="Colours"
          value={work.look}
          onChange={(event) => change({ look: event.target.value as LookId })}
        >
          {(Object.keys(LOOKS) as LookId[]).map((look) => (
            <option key={look} value={look}>
              {LOOKS[look]}
            </option>
          ))}
        </Select>
        <Select
          id="teleprompter-wait"
          label="Countdown before it starts"
          value={work.countdown}
          onChange={(event) => change({ countdown: Number(event.target.value) })}
        >
          {COUNTDOWNS.map((seconds) => (
            <option key={seconds} value={seconds}>
              {seconds === 0 ? "None" : `${seconds} seconds`}
            </option>
          ))}
        </Select>
      </div>
      <div className="grid gap-2">
        <Switch
          id="teleprompter-mirror"
          label="Mirror left to right, for teleprompter glass"
          checked={work.mirror}
          onChange={(event) => change({ mirror: event.target.checked })}
        />
        <Switch
          id="teleprompter-flip"
          label="Turn upside down as well, for glass read from the other side"
          checked={work.flip}
          onChange={(event) => change({ flip: event.target.checked })}
        />
        <Switch
          id="teleprompter-screen"
          label="Keep the screen on while the script moves"
          checked={work.screenOn}
          onChange={(event) => change({ screenOn: event.target.checked })}
        />
      </div>
      {playing && (screen === "refused" || screen === "unsupported") && (
        <p className="text-sm text-fg-muted">
          This browser did not keep the screen on. Set your device not to lock while you read.
        </p>
      )}
      <div className="ni-workspace__actions">
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            setReading({ at: 0, since: null });
            setWork(emptyWork());
            setRefused(!store.clear());
          }}
        >
          Delete the script and settings
        </Button>
      </div>
    </div>
  );
}
