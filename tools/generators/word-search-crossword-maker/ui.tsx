import { missingWords } from "@networksinsights/tool-sdk/chart";
import {
  Alert,
  Button,
  ChartButtons,
  ChartView,
  Checkbox,
  createWorkerClient,
  Input,
  openDeviceStore,
  PaperFields,
  SavedWorkBar,
  Select,
  Textarea,
  useChartFiles,
  useObjectUrl,
  usePreview,
  useSavedWork,
  WorkerJobError,
} from "@ui";
import { useMemo, useState } from "react";
import {
  another,
  emptyPuzzle,
  GRID,
  type Job,
  type JobResult,
  type Kind,
  LEVELS,
  type Level,
  LIMITS,
  type ListKind,
  NO_WORDS,
  type Puzzle,
  readPuzzle,
  readWords,
  SHAPES,
  type Shape,
  VERSION,
} from "./logic";

// The workspace of Word Search and Crossword Maker: the list of words, the choices, and the puzzle as
// worker.ts makes and draws it after each change. The same list and choices always give the same
// puzzle; "Another puzzle" shuffles. The puzzle is kept in this browser (ADR 0086, ADR 0096).

const client = createWorkerClient<Job, JobResult>(
  () => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }),
);

const draw = async (input: { puzzle: Puzzle; answers: boolean }) => {
  const result = await client.run({ kind: "preview", ...input });
  return result.kind === "preview" ? result : null;
};

const KIND_LABELS: Readonly<Record<Kind, string>> = {
  search: "Word search",
  crossword: "Crossword",
};
const LIST_LABELS: Readonly<Record<ListKind, string>> = {
  words: "The words to find",
  clues: "The clues instead of the words",
  none: "Nothing",
};
const SIZES = Array.from({ length: GRID.max - GRID.min + 1 }, (_, index) => GRID.min + index);

const fileName = (puzzle: Puzzle) =>
  puzzle.heading.trim() || (puzzle.kind === "search" ? "word-search" : "crossword");

export default function ToolUi() {
  const store = useMemo(() => openDeviceStore("word-search-crossword-maker"), []);
  const { work, change, ready, bar } = useSavedWork<Puzzle>({
    store,
    tool: "word-search-crossword-maker",
    version: VERSION,
    empty: emptyPuzzle,
    read: readPuzzle,
    fileName,
  });
  const [answers, setAnswers] = useState(false);
  const files = useChartFiles();

  const { entries } = useMemo(() => readWords(work.text), [work.text]);
  const enough = entries.length >= 2;
  const preview = usePreview(draw, enough ? { puzzle: work, answers } : null, [work, answers]);
  const shown = enough ? preview.result : null;
  const picture = useObjectUrl(shown?.picture);
  const missing = shown ? missingWords(shown.missing) : null;
  const search = work.kind === "search";

  const png = (solved: boolean) => ({
    label: solved ? "Answers as PNG" : "Puzzle as PNG",
    make: async (options: Parameters<typeof client.run>[1]) => {
      const made = await client.run({ kind: "png", puzzle: work, answers: solved }, options);
      if (made.kind !== "png") throw new Error(made.kind);
      return {
        data: made.picture,
        name: `${fileName(work)}${solved ? "-answers" : ""}.png`,
        words: "The picture is saved.",
      };
    },
  });

  return (
    <>
      <SavedWorkBar id="word-search-crossword-maker-work" what="puzzle" state={bar} />
      <div className="grid items-start gap-4 sm:grid-cols-2">
        <Textarea
          id="word-search-crossword-maker-words"
          label="Words"
          hint={`One on each line, up to ${LIMITS.words}. Write a clue after a colon.`}
          placeholder={"planet: It goes around a star\nmoon: It goes around a planet"}
          rows={12}
          maxLength={LIMITS.text}
          disabled={!ready}
          value={work.text}
          onChange={(event) => change({ ...work, text: event.target.value }, "text")}
        />
        <div className="grid gap-4">
          <Select
            id="word-search-crossword-maker-kind"
            label="Puzzle"
            disabled={!ready}
            value={work.kind}
            onChange={(event) => change({ ...work, kind: event.target.value as Kind })}
          >
            {Object.entries(KIND_LABELS).map(([kind, label]) => (
              <option key={kind} value={kind}>
                {label}
              </option>
            ))}
          </Select>
          <Input
            id="word-search-crossword-maker-heading"
            label="Title"
            placeholder="The solar system"
            maxLength={LIMITS.heading}
            disabled={!ready}
            value={work.heading}
            onChange={(event) => change({ ...work, heading: event.target.value }, "heading")}
          />
          {search && (
            <>
              <Select
                id="word-search-crossword-maker-level"
                label="Directions"
                disabled={!ready}
                value={work.level}
                onChange={(event) => change({ ...work, level: event.target.value as Level })}
              >
                {Object.entries(LEVELS).map(([level, { label }]) => (
                  <option key={level} value={level}>
                    {label}
                  </option>
                ))}
              </Select>
              <div className="grid items-start gap-4 sm:grid-cols-2">
                <Select
                  id="word-search-crossword-maker-size"
                  label="Grid"
                  disabled={!ready}
                  value={work.size}
                  onChange={(event) => change({ ...work, size: Number(event.target.value) })}
                >
                  <option value={0}>As small as fits</option>
                  {SIZES.map((size) => (
                    <option key={size} value={size}>
                      {`${size} by ${size}`}
                    </option>
                  ))}
                </Select>
                <Select
                  id="word-search-crossword-maker-shape"
                  label="Shape"
                  disabled={!ready}
                  value={work.shape}
                  onChange={(event) => change({ ...work, shape: event.target.value as Shape })}
                >
                  {Object.entries(SHAPES).map(([shape, label]) => (
                    <option key={shape} value={shape}>
                      {label}
                    </option>
                  ))}
                </Select>
              </div>
              <Select
                id="word-search-crossword-maker-list"
                label="Under the puzzle"
                disabled={!ready}
                value={work.list}
                onChange={(event) => change({ ...work, list: event.target.value as ListKind })}
              >
                {Object.entries(LIST_LABELS).map(([list, label]) => (
                  <option key={list} value={list}>
                    {label}
                  </option>
                ))}
              </Select>
            </>
          )}
          <Checkbox
            id="word-search-crossword-maker-named"
            label="Add a line for the name and the date"
            disabled={!ready}
            checked={work.named}
            onChange={(event) => change({ ...work, named: event.target.checked })}
          />
        </div>
      </div>
      {!enough && work.text.trim() !== "" && (
        <Alert tone="info" id="word-search-crossword-maker-problem">
          {NO_WORDS}
        </Alert>
      )}
      {shown?.notes.map((note) => (
        <Alert key={note} tone="warning">
          {note}
        </Alert>
      ))}
      {missing && <Alert tone="warning">{missing}</Alert>}
      <div className="flex flex-wrap items-center gap-4">
        <Button disabled={!ready || !enough} onClick={() => change(another(work))}>
          Another puzzle
        </Button>
        <Checkbox
          id="word-search-crossword-maker-answers"
          label="Show the answers"
          disabled={!enough}
          checked={answers}
          onChange={(event) => setAnswers(event.target.checked)}
        />
      </div>
      {shown && (
        <ChartView
          id="word-search-crossword-maker-chart"
          label={`${KIND_LABELS[work.kind]} with ${shown.words} ${shown.words === 1 ? "word" : "words"}`}
          src={picture ?? undefined}
          width={shown.width}
          height={shown.height}
        />
      )}
      {shown && !shown.picture && (
        <Alert tone="info">
          This browser cannot show the picture here, but the PDF will be complete.
        </Alert>
      )}
      {enough && preview.error !== null && (
        <Alert tone="danger">
          {preview.error instanceof WorkerJobError && preview.error.expected
            ? preview.error.message
            : "The puzzle could not be made. Try again."}
        </Alert>
      )}
      <PaperFields
        id="word-search-crossword-maker"
        paper={work.paper}
        turn={work.turn}
        onPaper={(paper) => change({ ...work, paper })}
        onTurn={(turn) => change({ ...work, turn })}
        chart={shown}
      />
      <ChartButtons
        id="word-search-crossword-maker"
        files={files}
        disabled={!enough}
        offers={[
          {
            label: "Download PDF",
            make: async (options) => {
              const made = await client.run({ kind: "pdf", puzzle: work, answers }, options);
              if (made.kind !== "pdf") throw new Error(made.kind);
              return {
                data: made.bytes,
                name: `${fileName(work)}.pdf`,
                words: "The puzzle is saved, with the answers on the second page.",
              };
            },
          },
          png(false),
          png(true),
        ]}
      />
    </>
  );
}
