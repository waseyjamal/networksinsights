import { pastedList } from "@networksinsights/tool-sdk/lists";
import {
  Alert,
  Button,
  createWorkerClient,
  DataTable,
  Input,
  ListInput,
  openDeviceStore,
  SavedWorkBar,
  Select,
  StatGrid,
  Switch,
  saveFile,
  Textarea,
  useListInput,
  useRinger,
  useSavedWork,
  WorkerJobError,
} from "@ui";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Capture, type ReadPicture } from "./capture";
import {
  addSheet,
  bitsOf,
  CANCELLED,
  CHOICES,
  changeSheet,
  changeSpec,
  clashOf,
  DIGITS,
  emptyWork,
  type Gray,
  hardest,
  inOrder,
  isClassColumn,
  type Job,
  type JobResult,
  keyFrom,
  keyText,
  LETTERS,
  LIMITS,
  labelOf,
  lettersOf,
  missingOf,
  nameOf,
  needsOf,
  newTest,
  PAPERS,
  type Paper,
  percentOf,
  QUESTIONS,
  questionFacts,
  type ReadSheet,
  readKey,
  readWork,
  removeSheet,
  replaceSheet,
  type Sheet,
  type Spec,
  scoreOf,
  setName,
  sheetFrom,
  summaryOf,
  type Test,
  titleOf,
  VERSION,
  type Work,
  withKey,
  wrongSheet,
} from "./logic";
import { AnswerButtons, RollField, ToCheck } from "./review";
import { SheetView } from "./sheet-view";

// The workspace of Test Paper Checker (ADR 0104) in four steps: the sheet, the answer key, reading the
// sheets, and the results. The tests are kept in this browser (ADR 0086); the pictures of the sheets
// only in this tab. What the reader is not sure of is asked, never guessed.

const ID = "test-paper-checker";
const client = createWorkerClient<Job, JobResult>(
  () => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }),
);

/** Runs a job and gives the result of its own kind. */
async function run<Kind extends Job["kind"]>(job: Extract<Job, { kind: Kind }>) {
  const result = await client.run(job);
  return result as Extract<JobResult, { kind: Kind }>;
}
const read: ReadPicture = (image, from, fresh) => run({ kind: "read", image, from, fresh });
const openList = async (file: File) => (await run({ kind: "list", file })).sheets;

const STEPS = { sheet: "1. Sheet", key: "2. Answer key", scan: "3. Scan", results: "4. Results" };
type Step = keyof typeof STEPS;

/** A grey picture as a JPEG for the page. */
function toBlob({ width, height, data }: Gray): Promise<Blob | null> {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) return Promise.resolve(null);
  const image = context.createImageData(width, height);
  data.forEach((value, index) => {
    image.data.fill(value, index * 4, index * 4 + 3);
    image.data[index * 4 + 3] = 255;
  });
  context.putImageData(image, 0, 0);
  return new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.8));
}

/** A number of marks: kept as typed until it is a good one. */
function MarksInput({
  id,
  label,
  hint,
  value,
  least,
  onChange,
}: {
  id: string;
  label: string;
  hint?: string;
  value: number;
  least: number;
  onChange: (value: number) => void;
}) {
  const [typed, setTyped] = useState<string | null>(null);
  const parse = (text: string) => Number(text.trim().replace(",", ".") || "x");
  const good = (one: number) => one >= least && one <= LIMITS.marks;
  return (
    <Input
      id={id}
      label={label}
      hint={hint}
      inputMode="decimal"
      autoComplete="off"
      value={typed ?? String(value)}
      error={
        typed !== null && !good(parse(typed))
          ? `A number from ${least} to ${LIMITS.marks}.`
          : undefined
      }
      onChange={(event) => {
        const text = event.target.value;
        setTyped(text);
        if (good(parse(text))) onChange(Math.round(parse(text) * 100) / 100);
      }}
      onBlur={() => setTyped(null)}
    />
  );
}

/** The key as text. The letters stay as the teacher types them while they mean the same. */
function KeyField({
  test,
  set,
  disabled,
  onChange,
}: {
  test: Test;
  set: number;
  disabled: boolean;
  onChange: (key: string) => void;
}) {
  const key = test.keys[set] ?? "";
  const [typed, setTyped] = useState(() => keyText(key));
  const read = readKey(typed, test.spec);
  const text = read.problem === "" && read.key !== key ? keyText(key) : typed;
  const missing = missingOf(key);
  return (
    <>
      <Textarea
        id={`${ID}-key`}
        label={test.spec.sets ? `Right answers of set ${setName(set)}` : "Right answers"}
        hint="The letters in order, such as ABDCA. (AC) means either is right. A dash cancels a question. Numbers, as in 1.A 2.B, also work."
        rows={3}
        autoCapitalize="characters"
        autoComplete="off"
        spellCheck={false}
        disabled={disabled}
        value={text}
        error={text === typed && read.problem !== "" ? read.problem : undefined}
        onChange={(event) => {
          setTyped(event.target.value);
          const next = readKey(event.target.value, test.spec);
          if (next.problem === "") onChange(next.key);
        }}
      />
      <p className="text-sm" role="status" id={`${ID}-key-state`}>
        {missing.length === 0
          ? "Every question has its answer."
          : missing.length === test.spec.questions
            ? "No answers yet."
            : `Without an answer, and not counted: ${missing.slice(0, 12).join(", ")}${missing.length > 12 ? ` and ${missing.length - 12} more` : ""}.`}
      </p>
      <ol
        className="grid grid-cols-[repeat(auto-fill,minmax(4.25rem,1fr))] gap-1 text-sm tabular-nums"
        aria-label="The answer key, question by question"
        id={`${ID}-key-list`}
      >
        {[...key].map((mark, question) => (
          <li
            // biome-ignore lint/suspicious/noArrayIndexKey: a question is its number
            key={question}
            className="flex justify-between rounded-sm bg-surface-raised px-2 py-1"
          >
            <span className="text-fg-muted">{question + 1}</span>
            <span className="font-semibold">
              {mark === CANCELLED ? "off" : lettersOf(bitsOf(mark)) || "·"}
            </span>
          </li>
        ))}
      </ol>
    </>
  );
}

interface Waiting {
  test: number;
  sheet: Sheet;
  other: number;
  kind: "roll" | "answers";
  picture: Promise<Blob | null>;
}

const fileName = (work: Work) => {
  const test = work.tests.find((one) => one.id === work.open);
  return test ? titleOf(test) : "tests";
};

export default function ToolUi() {
  const store = useMemo(() => openDeviceStore("test-paper-checker"), []);
  const {
    work,
    change: keep,
    ready,
    bar,
  } = useSavedWork<Work>({
    store,
    tool: ID,
    version: VERSION,
    empty: emptyWork,
    read: readWork,
    fileName,
  });
  const [step, setStep] = useState<Step>("sheet");
  const [paper, setPaper] = useState<Paper>("a4");
  const [set, setSet] = useState(0);
  const [sound, setSound] = useState(true);
  const [beepAt, setBeepAt] = useState(0);
  const [waiting, setWaiting] = useState<Waiting[]>([]);
  const [chosen, setChosen] = useState<number | null>(null);
  const [question, setQuestion] = useState(0);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [listSaid, setListSaid] = useState<string[]>([]);
  const [pictures, setPictures] = useState<ReadonlyMap<string, string>>(new Map());
  const list = useListInput({ open: openList, parse: pastedList, isHeading: isClassColumn });
  const { set: ring } = useRinger();

  const latest = useRef(work);
  latest.current = work;
  /** Several sheets can come between two renders, so the newest work is noted at once. */
  const change = useCallback(
    (next: Work, key?: string) => {
      latest.current = next;
      keep(next, key);
    },
    [keep],
  );
  const openTest = (from: Work): Test =>
    from.tests.find((one) => one.id === from.open) ?? (from.tests[0] as Test);
  const test = openTest(work);
  const put = (next: Test, key?: string) =>
    change(
      {
        ...latest.current,
        tests: latest.current.tests.map((one) => (one.id === next.id ? next : one)),
      },
      key,
    );

  // Pictures live only as long as this tab, and go with their sheet.
  const shown = useRef(pictures);
  shown.current = pictures;
  useEffect(() => {
    const alive = new Set(
      work.tests.flatMap((one) => one.sheets.map((sheet) => `${one.id}-${sheet.id}`)),
    );
    const gone = [...shown.current].filter(([key]) => !alive.has(key));
    if (gone.length === 0) return;
    for (const [, url] of gone) URL.revokeObjectURL(url);
    setPictures((before) => new Map([...before].filter(([key]) => alive.has(key))));
  }, [work]);
  useEffect(
    () => () => {
      for (const url of shown.current.values()) URL.revokeObjectURL(url);
    },
    [],
  );
  const savePicture = async (key: string, picture: Promise<Blob | null>) => {
    const blob = await picture;
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    setPictures((before) => {
      const old = before.get(key);
      if (old) URL.revokeObjectURL(old);
      return new Map(before).set(key, url);
    });
  };
  const pictureOf = (sheet: Sheet) => pictures.get(`${test.id}-${sheet.id}`);

  useEffect(() => {
    ring(
      beepAt > 0 && sound
        ? [{ key: `sheet-${beepAt}`, at: beepAt, ms: 150, sound: "beeps", gain: 0.8 }]
        : [],
    );
  }, [ring, beepAt, sound]);

  /** Takes a sheet that was read; what it says is shown under the camera. */
  const take = ({ reading, flat }: ReadSheet): string => {
    const now = openTest(latest.current);
    const wrong = wrongSheet(now, reading.spec);
    if (wrong) return wrong;
    const sheet = sheetFrom(now, reading);
    const clash = clashOf(now, sheet);
    if (clash?.kind === "same") return `${labelOf(now, clash.other)} is counted already.`;
    if (now.sheets.length >= LIMITS.sheets)
      return `A test holds ${LIMITS.sheets} sheets. Start another test for more.`;
    setBeepAt(Date.now());
    const picture = toBlob(flat);
    if (clash) {
      const { kind, other } = clash;
      // Asked at once: a busy browser may take seconds to make the picture.
      setWaiting((before) => [
        ...before,
        { test: now.id, sheet, other: other.id, kind: kind as "roll", picture },
      ]);
      return kind === "roll"
        ? `Roll number ${sheet.roll} was read before, with other answers.`
        : "This sheet has the same answers as the one before.";
    }
    const next = addSheet(now, sheet);
    put(next);
    const added = next.sheets.at(-1) as Sheet;
    void savePicture(`${now.id}-${added.id}`, picture);
    const score = scoreOf(next, added);
    const { all } = needsOf(next, added);
    return `${labelOf(next, added)}: ${
      all > 0
        ? `${all} to check`
        : score.marks === null
          ? "read; the answer key is still empty"
          : `${score.marks} of ${score.most}`
    }`;
  };
  const answerClash = (what: "new" | "old" | "both") => {
    const [first, ...rest] = waiting;
    setWaiting(rest);
    if (!first || what === "old") return;
    const now = latest.current.tests.find((one) => one.id === first.test);
    if (!now) return;
    if (what === "new") {
      put(replaceSheet(now, first.other, first.sheet));
      void savePicture(`${now.id}-${first.other}`, first.picture);
      return;
    }
    // Two students wrote one number: the second sheet's is asked for.
    const roll = first.kind === "roll" ? "?".repeat(now.spec.digits) : first.sheet.roll;
    const next = addSheet(now, { ...first.sheet, roll });
    put(next);
    void savePicture(`${now.id}-${next.sheets.at(-1)?.id}`, first.picture);
  };

  const takeKey = ({ reading }: ReadSheet): string => {
    const now = openTest(latest.current);
    const wrong = wrongSheet(now, reading.spec);
    if (wrong) return wrong;
    const { test: next, check } = keyFrom(now, reading, set);
    put(next);
    setBeepAt(Date.now());
    if (now.spec.sets && reading.set >= 0) setSet(reading.set);
    return check.length > 0
      ? `The key was read. Look at these questions, their marks are not clear: ${check.join(", ")}.`
      : `The key${now.spec.sets && reading.set >= 0 ? ` of set ${setName(reading.set)}` : ""} was read.`;
  };

  const job = async (what: string, work: () => Promise<void>) => {
    setBusy(what);
    setError("");
    try {
      await work();
    } catch (caught) {
      setError(
        caught instanceof WorkerJobError
          ? caught.message
          : "The file could not be made. Try again.",
      );
    } finally {
      setBusy("");
    }
  };
  const print = (everyone: boolean) =>
    job(everyone ? "students" : "blank", async () => {
      const { bytes } = await run({
        kind: "print",
        spec: test.spec,
        paper,
        title: test.title,
        students: everyone ? test.students : [],
      });
      saveFile(
        new Blob([bytes], { type: "application/pdf" }),
        `${titleOf(test)} ${everyone ? "sheets for the class" : "answer sheet"}.pdf`,
      );
    });

  const takeList = () =>
    job("class", async () => {
      const { rows, names } = list;
      const made = await run({ kind: "class", rows, names, digits: test.spec.digits });
      if (made.students.length > 0) put({ ...openTest(latest.current), students: made.students });
      setListSaid([
        made.students.length === 0
          ? "No students with a roll number were found."
          : `The class has ${made.students.length} students.`,
        ...made.problems,
      ]);
    });
  const saveResults = (as: "xlsx" | "csv") =>
    job("results", async () => {
      const { bytes } = await run({ kind: "results", test, as });
      const type =
        as === "csv"
          ? "text/csv"
          : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
      saveFile(new Blob([bytes], { type }), `${titleOf(test)} results.${as}`);
    });

  const spec = (next: Partial<Spec>) => put(changeSpec(test, next));
  const locked = !ready || test.sheets.length > 0;
  const summary = summaryOf(test);
  const facts = useMemo(() => questionFacts(test), [test]);
  const hard = hardest(facts);
  const ordered = inOrder(test);
  const sheet = ordered.find((one) => one.id === chosen) ?? ordered[0];
  const place = sheet ? ordered.indexOf(sheet) : 0;
  const clash = waiting[0];
  const keyEmpty = test.keys.every((key) => missingOf(key).length === key.length);

  const check = (
    <ToCheck
      test={test}
      pictureOf={pictureOf}
      onChange={(id, next) => put(changeSheet(openTest(latest.current), id, next))}
    />
  );

  return (
    <>
      <div className="grid items-end gap-3 sm:grid-cols-[minmax(0,1fr)_auto]">
        <Select
          id={`${ID}-test`}
          label="Test"
          disabled={!ready}
          value={test.id}
          onChange={(event) => {
            change({ ...latest.current, open: Number(event.target.value) });
            setSet(0);
            setChosen(null);
          }}
        >
          {work.tests.map((one) => (
            <option key={one.id} value={one.id}>
              {titleOf(one)}
            </option>
          ))}
        </Select>
        <div className="flex flex-wrap gap-2">
          <Button
            disabled={!ready || work.tests.length >= LIMITS.tests}
            onClick={() => {
              const id = Math.max(...work.tests.map((one) => one.id)) + 1;
              // The next test of the same class: its list and its kind of sheet.
              const { spec: same, students, right, wrong } = test;
              const made = changeSpec({ ...newTest(id), students, right, wrong }, same);
              change({ tests: [...work.tests, made], open: id });
              setStep("sheet");
              setSet(0);
            }}
          >
            New test
          </Button>
          {work.tests.length > 1 && (
            <Button
              variant="ghost"
              onClick={() => {
                const tests = work.tests.filter((one) => one.id !== test.id);
                change({ tests, open: tests.at(-1)?.id ?? 1 });
              }}
            >
              Delete this test
            </Button>
          )}
        </div>
      </div>

      <nav aria-label="Steps" className="flex flex-wrap gap-2">
        {(Object.keys(STEPS) as Step[]).map((one) => (
          <Button
            key={one}
            id={`${ID}-step-${one}`}
            size="sm"
            variant={step === one ? "primary" : "secondary"}
            aria-pressed={step === one}
            disabled={!ready}
            onClick={() => setStep(one)}
          >
            {STEPS[one]}
          </Button>
        ))}
      </nav>
      {error !== "" && <Alert tone="danger">{error}</Alert>}

      {step === "sheet" && (
        <div className="grid gap-4">
          <div className="grid items-start gap-4 sm:grid-cols-2">
            <Input
              id={`${ID}-name`}
              label="Name of the test"
              hint="Printed at the top of the sheet."
              maxLength={LIMITS.title}
              autoComplete="off"
              disabled={!ready}
              value={test.title}
              onChange={(event) => put({ ...test, title: event.target.value }, "title")}
            />
            <Select
              id={`${ID}-questions`}
              label="Questions"
              hint="With fewer, leave the last ones empty and give them no answer."
              disabled={locked}
              value={test.spec.questions}
              onChange={(event) =>
                spec({ questions: Number(event.target.value) as Spec["questions"] })
              }
            >
              {QUESTIONS.map((count) => (
                <option key={count} value={count}>
                  {count}
                </option>
              ))}
            </Select>
            <Select
              id={`${ID}-choices`}
              label="Answers to choose from"
              disabled={locked}
              value={test.spec.choices}
              onChange={(event) => spec({ choices: Number(event.target.value) as Spec["choices"] })}
            >
              {CHOICES.map((count) => (
                <option key={count} value={count}>
                  {`${count}: A to ${LETTERS[count - 1]}`}
                </option>
              ))}
            </Select>
            <Select
              id={`${ID}-digits`}
              label="Roll number"
              disabled={locked}
              value={test.spec.digits}
              onChange={(event) => spec({ digits: Number(event.target.value) as Spec["digits"] })}
            >
              {DIGITS.map((count) => (
                <option key={count} value={count}>
                  {count === 0 ? "None, only a box for the name" : `${count} digits`}
                </option>
              ))}
            </Select>
            <MarksInput
              id={`${ID}-right`}
              label="Marks for a right answer"
              least={0.25}
              value={test.right}
              onChange={(right) => put({ ...test, right }, "right")}
            />
            <MarksInput
              id={`${ID}-wrong`}
              label="Marks taken off for a wrong one"
              hint="0 for none. An empty answer costs nothing."
              least={0}
              value={test.wrong}
              onChange={(wrong) => put({ ...test, wrong }, "wrong")}
            />
          </div>
          <Switch
            id={`${ID}-sets`}
            label="Question papers in sets A, B, C and D"
            checked={test.spec.sets}
            disabled={locked}
            onChange={(event) => {
              spec({ sets: event.target.checked });
              setSet(0);
            }}
          />
          {test.sheets.length > 0 && (
            <p className="text-sm text-fg-muted">
              The kind of sheet cannot change, because sheets were read for this test. Start a new
              test for another one.
            </p>
          )}
          <details id={`${ID}-class`}>
            <summary className="cursor-pointer font-medium">
              {`Class list, if you want names (${test.students.length} students)`}
            </summary>
            <div className="mt-4 grid gap-4">
              {test.spec.digits === 0 ? (
                <p className="text-sm text-fg-muted">
                  Names are matched by roll number. Choose a sheet with one first.
                </p>
              ) : (
                <>
                  <ListInput
                    id={`${ID}-list`}
                    label="Paste roll numbers and names from a spreadsheet"
                    hint="Two columns: roll number, name. One student on each row."
                    rows={4}
                    state={list.state}
                  />
                  <div className="ni-workspace__actions">
                    <Button
                      id={`${ID}-list-use`}
                      disabled={!ready || list.rows.length === 0}
                      onClick={() => void takeList()}
                    >
                      Use this list
                    </Button>
                    {test.students.length > 0 && (
                      <Button
                        variant="ghost"
                        onClick={() => {
                          put({ ...test, students: [] });
                          setListSaid([]);
                        }}
                      >
                        Remove the class list
                      </Button>
                    )}
                  </div>
                  {listSaid.length > 0 && (
                    <Alert
                      tone={listSaid.length > 1 ? "warning" : "success"}
                      id={`${ID}-list-said`}
                    >
                      {listSaid.map((line) => (
                        <span className="block" key={line}>
                          {line}
                        </span>
                      ))}
                    </Alert>
                  )}
                </>
              )}
            </div>
          </details>
          <div className="flex flex-wrap items-end gap-3">
            <Select
              id={`${ID}-paper`}
              label="Paper"
              value={paper}
              onChange={(event) => setPaper(event.target.value as Paper)}
            >
              {Object.entries(PAPERS).map(([value, { name }]) => (
                <option key={value} value={value}>
                  {name}
                </option>
              ))}
            </Select>
            <Button
              variant="primary"
              disabled={!ready || busy !== ""}
              onClick={() => void print(false)}
            >
              {busy === "blank" ? "Making the PDF" : "Save the answer sheet"}
            </Button>
            {test.students.length > 0 && test.spec.digits > 0 && (
              <Button disabled={busy !== ""} onClick={() => void print(true)}>
                {busy === "students"
                  ? "Making the PDF"
                  : `Save ${test.students.length} sheets with names`}
              </Button>
            )}
          </div>
          <p className="text-sm text-fg-muted">
            Print or copy as many as you need. The four black corners must be on the paper, whole.
          </p>
        </div>
      )}

      {step === "key" && (
        <div className="grid gap-4">
          {test.spec.sets && (
            <Select
              id={`${ID}-set`}
              label="Set"
              value={set}
              onChange={(event) => setSet(Number(event.target.value))}
            >
              {[0, 1, 2, 3].map((one) => (
                <option key={one} value={one}>
                  {`Set ${setName(one)}`}
                </option>
              ))}
            </Select>
          )}
          <KeyField
            key={`${test.id}-${set}`}
            test={test}
            set={set}
            disabled={!ready}
            onChange={(key) => put(withKey(test, set, key), `key-${set}`)}
          />
          <details id={`${ID}-key-scan`}>
            <summary className="cursor-pointer font-medium">
              Read the key from a sheet I filled in
            </summary>
            <div className="mt-4 grid gap-4">
              <p className="text-sm text-fg-muted">
                Fill the right answers on one of your sheets. Two filled circles mean that either
                answer is right.
              </p>
              <Capture id={`${ID}-key-capture`} read={read} onSheet={takeKey} single />
            </div>
          </details>
        </div>
      )}

      {step === "scan" && (
        <div className="grid gap-4">
          <Alert tone="info">
            Mark three or four sheets by hand first and compare. Then you know that your paper, your
            students’ pencils and your light work with it.
          </Alert>
          {keyEmpty && (
            <p className="text-sm">
              There is no answer key yet. You can scan now; the scores follow when you add it.
            </p>
          )}
          {clash && (
            <section
              className="grid gap-3 rounded-lg border border-border bg-surface-raised p-4"
              id={`${ID}-clash`}
              aria-label="A sheet that may be there already"
            >
              <p>
                {clash.kind === "roll"
                  ? `Roll number ${clash.sheet.roll} is already there, with other answers. What is this sheet?`
                  : "This sheet has the same answers as the one before it. Is it another student’s?"}
              </p>
              <div className="flex flex-wrap gap-2">
                {clash.kind === "roll" ? (
                  <>
                    <Button onClick={() => answerClash("new")}>Use the new one instead</Button>
                    <Button onClick={() => answerClash("old")}>Keep the first one</Button>
                    <Button onClick={() => answerClash("both")}>Another student</Button>
                  </>
                ) : (
                  <>
                    <Button onClick={() => answerClash("both")}>Yes, count it</Button>
                    <Button onClick={() => answerClash("old")}>No, it is the same sheet</Button>
                  </>
                )}
              </div>
            </section>
          )}
          <Capture id={`${ID}-capture`} read={read} onSheet={take} waits={waiting.length > 0} />
          <Switch
            id={`${ID}-sound`}
            label="Beep when a sheet is read"
            checked={sound}
            onChange={(event) => setSound(event.target.checked)}
          />
          <p className="font-medium" id={`${ID}-count`}>
            {test.sheets.length === 1 ? "1 sheet read" : `${test.sheets.length} sheets read`}
          </p>
          {check}
        </div>
      )}

      {step === "results" && (
        <div className="grid gap-4" id={`${ID}-results-panel`}>
          {test.sheets.length === 0 ? (
            <p>No sheets have been read for this test yet.</p>
          ) : (
            <>
              {check}
              {keyEmpty && (
                <Alert tone="warning">The answer key is empty, so there are no scores yet.</Alert>
              )}
              <StatGrid
                items={[
                  { id: "sheets", label: "Sheets", value: String(test.sheets.length) },
                  { id: "average", label: "Average", value: String(summary.average ?? "–") },
                  { id: "best", label: "Highest", value: String(summary.best ?? "–") },
                  { id: "lowest", label: "Lowest", value: String(summary.lowest ?? "–") },
                ]}
              />
              {summary.open > 0 && !keyEmpty && (
                <p className="text-sm text-fg-muted">
                  {`${summary.open === 1 ? "1 sheet is" : `${summary.open} sheets are`} not in these numbers, because something on ${summary.open === 1 ? "it" : "them"} is still to be decided.`}
                </p>
              )}
              <DataTable
                id={`${ID}-results`}
                label="Results"
                phone="stack"
                columns={[
                  test.spec.digits > 0 ? "Roll number" : "Sheet",
                  "Name",
                  ...(test.spec.sets ? ["Set"] : []),
                  "Right",
                  "Wrong",
                  "Empty",
                  "Marks",
                ]}
                align={["start", "start"]}
                rows={ordered.map((one) => {
                  const score = scoreOf(test, one);
                  return [
                    test.spec.digits > 0 ? one.roll : String(one.id),
                    nameOf(test, one) || "–",
                    ...(test.spec.sets ? [setName(one.set) || "?"] : []),
                    String(score.right),
                    String(score.wrong),
                    String(score.empty),
                    score.marks === null
                      ? "to check"
                      : `${score.marks} of ${score.most} (${percentOf(score)}%)`,
                  ];
                })}
              />
              <div className="ni-workspace__actions">
                <Button
                  variant="primary"
                  disabled={busy !== ""}
                  onClick={() => void saveResults("xlsx")}
                >
                  Save as Excel
                </Button>
                <Button disabled={busy !== ""} onClick={() => void saveResults("csv")}>
                  Save as CSV
                </Button>
              </div>
              {summary.absent.length > 0 && (
                <p className="text-sm" id={`${ID}-absent`}>
                  {`In the class list but without a sheet: ${summary.absent
                    .slice(0, 30)
                    .map(({ roll, name }) => (name ? `${name} (${roll})` : roll))
                    .join(
                      ", ",
                    )}${summary.absent.length > 30 ? ` and ${summary.absent.length - 30} more` : ""}.`}
                </p>
              )}
              {hard.length > 0 && (
                <section className="grid gap-2">
                  <h3 className="font-semibold text-lg">Questions most students got wrong</h3>
                  <DataTable
                    id={`${ID}-hard`}
                    label="Questions most students got wrong"
                    phone="stack"
                    columns={["Question", "Answer", "Got it right", "Most chosen wrong answer"]}
                    align={["start", "start"]}
                    rows={hard.map((one) => {
                      const right = bitsOf(one.key);
                      const wrongs = one.chosen.map((count, choice) =>
                        right & (1 << choice) ? 0 : count,
                      );
                      const top = Math.max(...wrongs);
                      return [
                        `${one.set >= 0 ? `Set ${setName(one.set)}, ` : ""}${one.question + 1}`,
                        lettersOf(right),
                        `${one.right} of ${one.sheets}`,
                        top === 0 ? "–" : `${LETTERS[wrongs.indexOf(top)]} (${top})`,
                      ];
                    })}
                  />
                </section>
              )}
              {sheet && (
                <section className="grid gap-4" id={`${ID}-one`}>
                  <h3 className="font-semibold text-lg">Look at a sheet or correct it</h3>
                  <div className="flex flex-wrap items-end gap-2">
                    <Select
                      id={`${ID}-one-sheet`}
                      label="Sheet"
                      value={sheet.id}
                      onChange={(event) => setChosen(Number(event.target.value))}
                    >
                      {ordered.map((one) => (
                        <option key={one.id} value={one.id}>
                          {labelOf(test, one)}
                        </option>
                      ))}
                    </Select>
                    <Button
                      disabled={place === 0}
                      onClick={() => setChosen(ordered[place - 1]?.id ?? null)}
                    >
                      Previous
                    </Button>
                    <Button
                      disabled={place === ordered.length - 1}
                      onClick={() => setChosen(ordered[place + 1]?.id ?? null)}
                    >
                      Next
                    </Button>
                  </div>
                  <div className="grid items-start gap-4 md:grid-cols-2">
                    <div className="grid gap-2">
                      <SheetView
                        test={test}
                        sheet={sheet}
                        picture={pictureOf(sheet)}
                        label={`The sheet of ${labelOf(test, sheet)}`}
                      />
                      <p className="text-sm text-fg-muted">
                        Green ring: right. Red ring: wrong. Broken green ring: the right answer.
                        {pictureOf(sheet)
                          ? ""
                          : " The picture itself is gone, because pictures are never kept."}
                      </p>
                    </div>
                    <div className="grid gap-4">
                      {test.spec.digits > 0 && (
                        <RollField
                          key={`${sheet.id}-${sheet.roll}`}
                          id={`${ID}-one-roll`}
                          digits={test.spec.digits}
                          roll={sheet.roll}
                          onChange={(roll) => put(changeSheet(test, sheet.id, { roll }))}
                        />
                      )}
                      <Input
                        id={`${ID}-one-name`}
                        label="Name"
                        maxLength={LIMITS.name}
                        autoComplete="off"
                        placeholder={nameOf(test, { ...sheet, name: "" })}
                        value={sheet.name}
                        onChange={(event) =>
                          put(
                            changeSheet(test, sheet.id, { name: event.target.value }),
                            `name-${sheet.id}`,
                          )
                        }
                      />
                      {test.spec.sets && (
                        <Select
                          id={`${ID}-one-set`}
                          label="Set of this sheet"
                          value={sheet.set}
                          onChange={(event) =>
                            put(changeSheet(test, sheet.id, { set: Number(event.target.value) }))
                          }
                        >
                          <option value={-1}>Not known</option>
                          {[0, 1, 2, 3].map((one) => (
                            <option key={one} value={one}>
                              {setName(one)}
                            </option>
                          ))}
                        </Select>
                      )}
                      <Select
                        id={`${ID}-one-question`}
                        label="Correct an answer: question"
                        value={Math.min(question, test.spec.questions - 1)}
                        onChange={(event) => setQuestion(Number(event.target.value))}
                      >
                        {[...sheet.answers].map((mark, index) => (
                          // biome-ignore lint/suspicious/noArrayIndexKey: a question is its number
                          <option key={index} value={index}>
                            {`${index + 1}: ${lettersOf(bitsOf(mark)) || "empty"}`}
                          </option>
                        ))}
                      </Select>
                      <AnswerButtons
                        test={test}
                        sheet={sheet}
                        question={Math.min(question, test.spec.questions - 1)}
                        onChange={(next) => put(changeSheet(test, sheet.id, next))}
                      />
                      <Button variant="ghost" onClick={() => put(removeSheet(test, sheet.id))}>
                        Remove this sheet
                      </Button>
                    </div>
                  </div>
                </section>
              )}
            </>
          )}
        </div>
      )}

      <SavedWorkBar id={`${ID}-work`} what="work" state={bar} />
    </>
  );
}
