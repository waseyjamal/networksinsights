import { pastedList } from "@networksinsights/tool-sdk/lists";
import {
  Alert,
  Button,
  createWorkerClient,
  Input,
  ListInput,
  openDeviceStore,
  type Ring,
  SavedWorkBar,
  Select,
  Switch,
  Textarea,
  useFullScreen,
  useListInput,
  useNow,
  useRinger,
  useSavedWork,
  useScreenOn,
} from "@ui";
import { BigScreen, useSecondScreen } from "@ui/big-screen";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  addScore,
  BUZZERS,
  type Buzzer,
  buzz,
  closeClue,
  clueAt,
  countCategories,
  countClues,
  countTeams,
  emptyQuiz,
  endsAt,
  exampleQuiz,
  finish,
  type Game,
  hasFinal,
  isColumn,
  isFilled,
  type Job,
  type JobResult,
  judge,
  keyProblems,
  LIMITS,
  mostBet,
  nameCategory,
  newGame,
  newRound,
  openBuzzers,
  openClue,
  placeOf,
  pointsAt,
  type Quiz,
  questionsFrom,
  ROWS,
  readQuiz,
  SECONDS,
  type Shown,
  secondsLeft,
  setClue,
  setTeam,
  showAnswer,
  shownOf,
  startBets,
  startFinal,
  VERSION,
} from "./logic";
import { Show } from "./show";

// The workspace of Quiz Board: write the questions on the board itself, then play. The quiz and the
// scores are kept in this browser (ADR 0086). The audience sees the stage, here, on the full screen or
// in a second window (ADR 0104); worker.ts opens an Excel or CSV file of questions.

const STAGE = "quiz-board-stage";
const client = createWorkerClient<Job, JobResult>(
  () => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }),
);
const openList = async (file: File) => (await client.run({ file })).sheets;
const fileName = (quiz: Quiz) => quiz.title.trim() || "quiz";

const isTyping = (event: KeyboardEvent) =>
  event.target instanceof Element &&
  event.target.closest("input, select, textarea, [contenteditable]") !== null;

export default function ToolUi() {
  const store = useMemo(() => openDeviceStore("quiz-board"), []);
  const {
    work: quiz,
    change,
    ready,
    bar,
  } = useSavedWork<Quiz>({
    store,
    tool: "quiz-board",
    version: VERSION,
    empty: emptyQuiz,
    read: readQuiz,
    fileName,
  });
  const [playing, setPlaying] = useState(false);
  const [place, setPlace] = useState(0);
  const [game, setGame] = useState<Game>(newRound);
  const [filled, setFilled] = useState(false);
  const [bare, setBare] = useState(false);
  const [sound, setSound] = useState(true);
  const [buzzedAt, setBuzzedAt] = useState(0);
  const [loaded, setLoaded] = useState<{ count: number; problems: string[] } | null>(null);
  const list = useListInput({ open: openList, parse: pastedList, isHeading: isColumn });

  const latest = useRef({ quiz, game });
  latest.current = { quiz, game };
  const press = useCallback((team: number) => {
    const now = Date.now();
    const next = buzz(latest.current.quiz, latest.current.game, team, now);
    if (next === latest.current.game) return;
    // Two keys in one moment: the second one finds the buzzers closed.
    latest.current = { ...latest.current, game: next };
    setGame(next);
    setBuzzedAt(now);
  }, []);
  const pressKey = useCallback(
    (key: string) => {
      const team = latest.current.quiz.teams.findIndex((one) => one.key === key.toLowerCase());
      if (team >= 0) press(team);
    },
    [press],
  );

  const shown = useMemo(() => shownOf(quiz, playing ? game : newRound()), [quiz, game, playing]);
  const screen = useSecondScreen<Shown>({
    tool: "quiz-board",
    version: VERSION,
    state: shown,
    ready,
    onKey: pressKey,
  });
  const seen = screen.isScreen ? screen.shown : shown;
  const ends = seen ? endsAt(seen, seen.game) : null;
  const [clock] = useNow(100, ends !== null);
  const now = clock ?? 0;
  const full = useFullScreen(STAGE);
  useScreenOn(filled || screen.isScreen);
  const { set } = useRinger();

  useEffect(() => {
    if (screen.isScreen || !playing) return;
    const listen = (event: KeyboardEvent) => {
      if (event.repeat || event.ctrlKey || event.metaKey || event.altKey || isTyping(event)) return;
      if (event.key.length === 1) pressKey(event.key);
    };
    document.addEventListener("keydown", listen);
    return () => document.removeEventListener("keydown", listen);
  }, [screen.isScreen, playing, pressKey]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: set again on every tick, as the ringer asks
  useEffect(() => {
    if (screen.isScreen) return;
    const rings: Ring[] = [];
    if (sound && buzzedAt > 0)
      rings.push({ key: `buzz-${buzzedAt}`, at: buzzedAt, ms: 600, sound: "beeps", gain: 1 });
    if (sound && ends !== null && ends + 1500 > Date.now())
      rings.push({ key: `end-${ends}`, at: ends, ms: 1500, sound: "bell", gain: 1 });
    set(rings);
  }, [set, ends, sound, buzzedAt, now, screen.isScreen]);
  useEffect(() => {
    if (buzzedAt === 0) return;
    const timer = setTimeout(() => setBuzzedAt(0), 800);
    return () => clearTimeout(timer);
  }, [buzzedAt]);

  const { all, left } = countClues(quiz);
  const clue = clueAt(quiz, place);
  const column = Math.floor(place / ROWS);
  const clash = quiz.buzzer === "off" ? [] : keyProblems(quiz);
  const apply = (next: { quiz: Quiz; game: Game }) => {
    if (next.quiz !== quiz) change(next.quiz);
    setGame(next.game);
  };
  const step = (by: number) => {
    // Down a category, then on to the next.
    const next = place + by;
    if (next >= 0 && next < quiz.categories.length * ROWS) setPlace(next);
  };
  const startPlaying = () => {
    setGame(newRound());
    setPlaying(true);
  };
  const points = pointsAt(quiz, game.place).toLocaleString("en");
  const timeUp = secondsLeft(quiz, game, now) === 0;
  const onTile = (one: number) => {
    if (!playing) setPlace(one);
    else setGame(openClue(quiz, one, Date.now()));
  };
  const tileWords = (one: number) => {
    const tile = shown.categories[Math.floor(one / ROWS)]?.tiles[one % ROWS];
    if (!playing) return tile === "empty" ? "write a question" : "change the question";
    return tile === "open" ? "show the question" : "";
  };

  if (screen.isScreen) {
    return (
      <BigScreen id={STAGE} label="Quiz board" filled fullScreen={false}>
        {seen ? (
          <Show shown={seen} now={now} big />
        ) : (
          <p className="p-6 text-center">Waiting for the first window. Keep the quiz open there.</p>
        )}
        {full.supported && !full.active && (
          <Button size="sm" className="absolute top-2 right-2" onClick={full.toggle}>
            Full screen
          </Button>
        )}
      </BigScreen>
    );
  }

  /** What the host presses. */
  const host = playing && (
    <div className="grid gap-3" id="quiz-board-host">
      {game.stage === "clue" && screen.windows > 0 && !filled && !game.answer && (
        <p className="text-sm" id="quiz-board-private">
          <span className="font-semibold">Answer, only in this window: </span>
          {clueAt(quiz, game.place).answer || "none was written"}
        </p>
      )}
      {game.stage === "clue" && quiz.buzzer === "off" && !game.answer && (
        <div className="flex flex-wrap gap-2">
          {quiz.teams.map((team, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a team is its place
            <div key={index} className="flex gap-1">
              <Button onClick={() => apply(judge(quiz, game, index, true, Date.now()))}>
                {`+${points} ${team.name}`}
              </Button>
              {quiz.minus && !game.out.includes(index) && (
                <Button
                  variant="ghost"
                  onClick={() => apply(judge(quiz, game, index, false, Date.now()))}
                >
                  {`−${points} ${team.name}`}
                </Button>
              )}
            </div>
          ))}
        </div>
      )}
      {game.stage === "bets" && (
        <div className="grid items-start gap-3 sm:grid-cols-2">
          {quiz.teams.map((team, index) => {
            const most = mostBet(quiz, index);
            const bet = game.bets[index] ?? 0;
            return (
              <Input
                // biome-ignore lint/suspicious/noArrayIndexKey: a team is its place
                key={index}
                id={`quiz-board-bet-${index}`}
                label={`Bet of ${team.name}, at most ${most.toLocaleString("en")}`}
                inputMode="numeric"
                maxLength={9}
                value={bet === 0 ? "" : String(bet)}
                error={
                  bet > most ? `The most is ${most.toLocaleString("en")}; that counts.` : undefined
                }
                onChange={(event) => {
                  const next = Number(event.target.value.replace(/\D/g, ""));
                  setGame({
                    ...game,
                    bets: game.bets.map((one, other) => (other === index ? next : one)),
                  });
                }}
              />
            );
          })}
        </div>
      )}
      {game.stage === "final" && (
        <div className="grid gap-3 sm:grid-cols-2">
          {quiz.teams.map((team, index) => (
            <Select
              // biome-ignore lint/suspicious/noArrayIndexKey: a team is its place
              key={index}
              id={`quiz-board-final-${index}`}
              label={`${team.name}, bet ${Math.min(game.bets[index] ?? 0, mostBet(quiz, index)).toLocaleString("en")}`}
              value={String(game.right[index] ?? "")}
              onChange={(event) => {
                const { value } = event.target;
                const verdict = value === "" ? null : value === "true";
                setGame({
                  ...game,
                  right: game.right.map((one, other) => (other === index ? verdict : one)),
                });
              }}
            >
              <option value="">No answer, keeps its score</option>
              <option value="true">Right, wins the bet</option>
              <option value="false">Wrong, loses the bet</option>
            </Select>
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {game.stage === "clue" &&
          quiz.buzzer !== "off" &&
          !game.answer &&
          (game.buzzed !== null ? (
            <>
              <Button
                variant="primary"
                onClick={() => apply(judge(quiz, game, game.buzzed ?? 0, true, Date.now()))}
              >
                {`Right, +${points}`}
              </Button>
              <Button onClick={() => apply(judge(quiz, game, game.buzzed ?? 0, false, Date.now()))}>
                {quiz.minus ? `Wrong, −${points}` : "Wrong"}
              </Button>
            </>
          ) : (
            (!game.open || timeUp) &&
            game.out.length < quiz.teams.length && (
              <Button variant="primary" onClick={() => setGame(openBuzzers(game, Date.now()))}>
                Open the buzzers
              </Button>
            )
          ))}
        {(game.stage === "clue" || game.stage === "final") && !game.answer && (
          <Button onClick={() => setGame(showAnswer(game))}>Show the answer</Button>
        )}
        {game.stage === "clue" && (
          <Button
            variant={game.answer ? "primary" : "secondary"}
            onClick={() => apply(closeClue(quiz, game))}
          >
            Back to the board
          </Button>
        )}
        {game.stage === "bets" && (
          <Button variant="primary" onClick={() => setGame(startFinal(game, Date.now()))}>
            Show the question
          </Button>
        )}
        {game.stage === "final" && (
          <Button
            variant={game.answer ? "primary" : "secondary"}
            onClick={() => apply(finish(quiz, game))}
          >
            Pay the bets and finish
          </Button>
        )}
        {game.stage === "board" && hasFinal(quiz) && (
          <Button
            variant={left === 0 ? "primary" : "secondary"}
            onClick={() => setGame(startBets(quiz))}
          >
            The last question
          </Button>
        )}
        {game.stage === "board" && (
          <Button onClick={() => setGame({ ...newRound(), stage: "end" })}>
            Finish and show the winner
          </Button>
        )}
        {game.stage === "end" && (
          <>
            <Button onClick={() => setGame(newRound())}>Back to the board</Button>
            <Button
              onClick={() => {
                change(newGame(quiz));
                setGame(newRound());
              }}
            >
              Play again from the start
            </Button>
          </>
        )}
      </div>
    </div>
  );

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          id="quiz-board-make"
          variant={playing ? "secondary" : "primary"}
          aria-pressed={!playing}
          disabled={!ready}
          onClick={() => setPlaying(false)}
        >
          Write the quiz
        </Button>
        <Button
          id="quiz-board-play"
          variant={playing ? "primary" : "secondary"}
          aria-pressed={playing}
          disabled={!ready || (all === 0 && !hasFinal(quiz))}
          onClick={startPlaying}
        >
          Play
        </Button>
        {all === 0 && (
          <Button
            variant="ghost"
            disabled={!ready}
            onClick={() => {
              change(exampleQuiz(quiz));
              setPlace(0);
            }}
          >
            Try the example
          </Button>
        )}
        <p className="text-sm text-fg-muted" id="quiz-board-count">
          {playing
            ? `${left} of ${all} questions left`
            : `${all} of ${quiz.categories.length * ROWS} questions written`}
        </p>
      </div>
      {playing && clash.length > 0 && (
        <Alert tone="warning">{`These teams need a buzzer key of their own: ${clash.join(", ")}.`}</Alert>
      )}

      <BigScreen
        id={STAGE}
        label="Quiz board"
        filled={filled}
        onLeave={() => setFilled(false)}
        className={filled ? "relative" : "relative mx-auto max-w-3xl"}
      >
        <div className={filled ? "flex h-full flex-col" : undefined}>
          <div
            className={filled ? "min-h-0 flex-1 overflow-auto [container-type:size]" : undefined}
          >
            <Show
              shown={shown}
              now={now}
              big={filled}
              chosen={playing ? null : place}
              onTile={ready ? onTile : undefined}
              tileWords={tileWords}
              onBuzz={playing && game.open && !timeUp ? press : undefined}
            />
          </div>
          {filled && (
            <div className="grid justify-items-center gap-2 border-border border-t bg-surface p-2">
              {!bare && host}
              <div className="flex flex-wrap justify-center gap-2">
                <Button size="sm" onClick={() => setBare(!bare)}>
                  {bare ? "Show the buttons" : "Hide the buttons"}
                </Button>
                <Button size="sm" id="quiz-board-leave" onClick={() => setFilled(false)}>
                  Close the big screen
                </Button>
              </div>
            </div>
          )}
        </div>
      </BigScreen>
      <p className="sr-only" role="status">
        {playing && game.buzzed !== null ? `${quiz.teams[game.buzzed]?.name} buzzed first` : ""}
      </p>

      {playing && !filled && host}

      {playing && (
        <>
          <div className="ni-workspace__actions">
            <Button id={`${STAGE}-toggle`} onClick={() => setFilled(true)}>
              Big screen
            </Button>
            <Button onClick={screen.open}>Second window for a projector</Button>
          </div>
          {screen.blocked && (
            <Alert tone="warning">
              Your browser did not open the second window. Allow pop-up windows for this site, then
              press the button again.
            </Alert>
          )}
          {screen.windows > 0 && (
            <p className="text-sm text-fg-muted" id="quiz-board-windows">
              The second window is open. Move it to the projector and press Full screen there. The
              answers stay in this window until you show them.
            </p>
          )}
          <details>
            <summary className="cursor-pointer font-medium">Correct a score</summary>
            <div className="mt-3 flex flex-wrap gap-2">
              {quiz.teams.map((team, index) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: a team is its place
                <div key={index} className="flex gap-1">
                  {([1, -1] as const).map((sign) => (
                    <Button
                      key={sign}
                      size="sm"
                      onClick={() => change(addScore(quiz, index, sign * (quiz.points[0] ?? 0)))}
                    >
                      {`${sign > 0 ? "+" : "−"}${(quiz.points[0] ?? 0).toLocaleString("en")} ${team.name}`}
                    </Button>
                  ))}
                </div>
              ))}
            </div>
          </details>
        </>
      )}

      {!playing && (
        <div className="grid gap-4" id="quiz-board-form">
          <p className="font-medium">
            {`Category ${column + 1}, for ${pointsAt(quiz, place).toLocaleString("en")} points`}
          </p>
          <Input
            id="quiz-board-category"
            label="Name of the category"
            maxLength={LIMITS.category}
            autoComplete="off"
            disabled={!ready}
            value={quiz.categories[column]?.name ?? ""}
            onChange={(event) =>
              change(nameCategory(quiz, column, event.target.value), `category-${column}`)
            }
          />
          <Textarea
            id="quiz-board-clue"
            label="Question"
            rows={2}
            maxLength={LIMITS.question}
            disabled={!ready}
            value={clue.question}
            onChange={(event) =>
              change(setClue(quiz, place, { question: event.target.value }), `q-${place}`)
            }
          />
          <Input
            id="quiz-board-clue-answer"
            label="Answer"
            maxLength={LIMITS.answer}
            autoComplete="off"
            disabled={!ready}
            value={clue.answer}
            onChange={(event) =>
              change(setClue(quiz, place, { answer: event.target.value }), `a-${place}`)
            }
          />
          <div className="flex flex-wrap items-center gap-2">
            <Button disabled={place === 0} onClick={() => step(-1)}>
              Previous
            </Button>
            <Button
              id="quiz-board-next"
              disabled={place === placeOf(quiz.categories.length - 1, ROWS - 1)}
              onClick={() => {
                step(1);
                document.getElementById("quiz-board-clue")?.focus();
              }}
            >
              Next question
            </Button>
            {isFilled(clue) && clue.answer.trim() === "" && (
              <p className="text-sm text-fg-muted">No answer yet.</p>
            )}
          </div>

          <details id="quiz-board-teams">
            <summary className="cursor-pointer font-medium">Teams, buzzers and time</summary>
            <div className="mt-4 grid gap-4">
              <div className="grid items-start gap-4 sm:grid-cols-2">
                <Select
                  id="quiz-board-team-count"
                  label="Teams"
                  value={quiz.teams.length}
                  onChange={(event) => change(countTeams(quiz, Number(event.target.value)))}
                >
                  {[2, 3, 4, 5, 6, 7, 8].map((count) => (
                    <option key={count} value={count}>
                      {count}
                    </option>
                  ))}
                </Select>
                <Select
                  id="quiz-board-buzzer"
                  label="Buzzers"
                  value={quiz.buzzer}
                  onChange={(event) => change({ ...quiz, buzzer: event.target.value as Buzzer })}
                >
                  {Object.entries(BUZZERS).map(([value, words]) => (
                    <option key={value} value={value}>
                      {words}
                    </option>
                  ))}
                </Select>
                <Select
                  id="quiz-board-seconds"
                  label="Time for a question"
                  value={quiz.seconds}
                  onChange={(event) => change({ ...quiz, seconds: Number(event.target.value) })}
                >
                  {SECONDS.map((seconds) => (
                    <option key={seconds} value={seconds}>
                      {seconds === 0 ? "No limit" : `${seconds} seconds`}
                    </option>
                  ))}
                </Select>
              </div>
              <Switch
                id="quiz-board-minus"
                label="A wrong answer costs the points"
                checked={quiz.minus}
                onChange={(event) => change({ ...quiz, minus: event.target.checked })}
              />
              <Switch
                id="quiz-board-sound"
                label="Sound for the buzzer and the end of the time"
                checked={sound}
                onChange={(event) => setSound(event.target.checked)}
              />
              {quiz.teams.map((team, index) => (
                <div
                  // biome-ignore lint/suspicious/noArrayIndexKey: a team is its place
                  key={index}
                  className="grid grid-cols-[minmax(0,1fr)_6rem] items-start gap-3"
                >
                  <Input
                    id={`quiz-board-team-${index}`}
                    label={`Name of team ${index + 1}`}
                    maxLength={LIMITS.team}
                    autoComplete="off"
                    value={team.name}
                    onChange={(event) =>
                      change(setTeam(quiz, index, { name: event.target.value }), `team-${index}`)
                    }
                  />
                  {quiz.buzzer !== "off" && (
                    <Input
                      id={`quiz-board-key-${index}`}
                      label="Buzzer key"
                      autoComplete="off"
                      autoCapitalize="off"
                      value={team.key.toUpperCase()}
                      onChange={(event) => {
                        // The last character typed takes the place of the one before.
                        const typed = [...event.target.value.trim()].at(-1) ?? "";
                        change(setTeam(quiz, index, { key: typed.toLowerCase().slice(0, 2) }));
                      }}
                    />
                  )}
                </div>
              ))}
              {clash.length > 0 && (
                <p className="text-danger-text text-sm" role="status">
                  {`These teams need a key of their own: ${clash.join(", ")}.`}
                </p>
              )}
            </div>
          </details>

          <details id="quiz-board-setup">
            <summary className="cursor-pointer font-medium">
              Title, categories, points and the last question
            </summary>
            <div className="mt-4 grid items-start gap-4 sm:grid-cols-2">
              <Input
                id="quiz-board-name"
                label="Title of the quiz"
                maxLength={LIMITS.title}
                autoComplete="off"
                value={quiz.title}
                onChange={(event) => change({ ...quiz, title: event.target.value }, "title")}
              />
              <Select
                id="quiz-board-categories"
                label="Categories"
                value={quiz.categories.length}
                onChange={(event) => {
                  const count = Number(event.target.value);
                  change(countCategories(quiz, count));
                  if (place >= count * ROWS) setPlace(0);
                }}
              >
                {[1, 2, 3, 4, 5, 6].map((count) => (
                  <option key={count} value={count}>
                    {count}
                  </option>
                ))}
              </Select>
              <Select
                id="quiz-board-points"
                label="Points of the first row"
                hint="Each row below is worth that much more."
                value={quiz.points[0]}
                onChange={(event) => {
                  const first = Number(event.target.value);
                  change({ ...quiz, points: quiz.points.map((_, row) => first * (row + 1)) });
                }}
              >
                {[...new Set([1, 5, 10, 50, 100, 200, quiz.points[0] ?? 100])]
                  .sort((a, b) => a - b)
                  .map((value) => (
                    <option key={value} value={value}>
                      {value}
                    </option>
                  ))}
              </Select>
              <Input
                id="quiz-board-final-category"
                label="Last question: its category"
                maxLength={LIMITS.category}
                autoComplete="off"
                value={quiz.final.category}
                onChange={(event) =>
                  change(
                    { ...quiz, final: { ...quiz.final, category: event.target.value } },
                    "final-c",
                  )
                }
              />
              <Textarea
                id="quiz-board-final-question"
                label="Last question, which teams bet on"
                rows={2}
                maxLength={LIMITS.question}
                value={quiz.final.question}
                onChange={(event) =>
                  change(
                    { ...quiz, final: { ...quiz.final, question: event.target.value } },
                    "final-q",
                  )
                }
              />
              <Input
                id="quiz-board-final-answer"
                label="Last question: its answer"
                maxLength={LIMITS.answer}
                autoComplete="off"
                value={quiz.final.answer}
                onChange={(event) =>
                  change(
                    { ...quiz, final: { ...quiz.final, answer: event.target.value } },
                    "final-a",
                  )
                }
              />
            </div>
          </details>

          <details id="quiz-board-load">
            <summary className="cursor-pointer font-medium">
              Load the questions from Excel or CSV
            </summary>
            <div className="mt-4 grid gap-4">
              <ListInput
                id="quiz-board-list"
                label="Paste cells from a spreadsheet"
                hint="Four columns: category, points, question, answer. One question on each row."
                rows={4}
                state={list.state}
              />
              <div className="ni-workspace__actions">
                <Button
                  id="quiz-board-take"
                  disabled={!ready || list.rows.length === 0}
                  onClick={() => {
                    const result = questionsFrom(list.rows, list.names, quiz);
                    if (result.count > 0) {
                      change(result.quiz);
                      setPlace(0);
                    }
                    setLoaded({ count: result.count, problems: result.problems });
                  }}
                >
                  Put them on the board
                </Button>
              </div>
              {loaded && (
                <Alert
                  tone={loaded.count === 0 || loaded.problems.length > 0 ? "warning" : "success"}
                  id="quiz-board-loaded"
                >
                  <span className="block">
                    {loaded.count === 0
                      ? "No questions were found in this list."
                      : `${loaded.count} ${loaded.count === 1 ? "question is" : "questions are"} on the board, in place of the ones before. Undo brings those back.`}
                  </span>
                  {loaded.problems.map((problem) => (
                    <span className="block" key={problem}>
                      {problem}
                    </span>
                  ))}
                </Alert>
              )}
            </div>
          </details>
        </div>
      )}

      <SavedWorkBar id="quiz-board-work" what="quiz" state={bar} />
    </>
  );
}
