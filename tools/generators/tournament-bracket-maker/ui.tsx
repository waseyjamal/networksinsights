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
  champion,
  emptyTournament,
  evenly,
  expected,
  isOver,
  type Job,
  type JobResult,
  type Kind,
  LIMITS,
  type Played,
  play,
  type Result,
  readTournament,
  roundName,
  setResult,
  settled,
  shuffled,
  TEAM_LIMITS,
  type Tournament,
  teamProblem,
  teamsFrom,
  VERSION,
} from "./logic";

// The workspace of Tournament Bracket Maker: type the teams, choose the kind of tournament, and click
// a match to write its score; the winner moves on by itself. worker.ts draws it after each change. The
// tournament is kept in this browser (ADR 0086, ADR 0096).

const client = createWorkerClient<Job, JobResult>(
  () => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }),
);

const draw = async (tournament: Tournament) => {
  const result = await client.run({ kind: "preview", tournament });
  return result.kind === "preview" ? result : null;
};

const KIND_LABELS: Readonly<Record<Kind, string>> = {
  single: "Knockout: out after one defeat",
  double: "Double elimination: out after two defeats",
  league: "Round robin: everyone meets everyone",
};

const fileName = (tournament: Tournament) => tournament.heading.trim() || "tournament";
const random = () => crypto.getRandomValues(new Uint32Array(1))[0] ?? 0;
const scoreOf = (text: string) => {
  const digits = text.replace(/\D/g, "").slice(0, 4);
  return digits === "" ? null : Number(digits);
};
const namesOf = (tournament: Tournament) => tournament.teams.map((team) => team.name).join("\n");

export default function ToolUi() {
  const store = useMemo(() => openDeviceStore("tournament-bracket-maker"), []);
  const { work, change, ready, bar } = useSavedWork<Tournament>({
    store,
    tool: "tournament-bracket-maker",
    version: VERSION,
    empty: emptyTournament,
    read: readTournament,
    fileName,
  });
  // The text as typed, with an unfinished last line; the teams of the work have the last word.
  const [typed, setTyped] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const files = useChartFiles();

  const text =
    teamsFrom(typed, work.teams)
      .map((team) => team.name)
      .join("\n") === namesOf(work)
      ? typed
      : namesOf(work);
  const problem = teamProblem(work);
  const played = useMemo(() => play(work), [work]);
  const matches = useMemo(() => new Map([...played].map(([id, one]) => [id, one.match])), [played]);
  const names = new Map(work.teams.map((team) => [team.id, team.name]));
  const rounds = Math.max(
    1,
    ...[...matches.values()].flatMap((match) => (match.side === "W" ? [match.round] : [])),
  );
  const winner = champion(work, played);
  const doubled =
    work.teams.length - new Set(work.teams.map((team) => team.name.toLowerCase())).size;

  const preview = usePreview(draw, problem ? null : work, [work]);
  const shown = preview.result;
  const picture = useObjectUrl(shown?.picture);
  const missing = shown ? missingWords(shown.missing) : null;

  const sidesOf = (one: Played) =>
    [["a", one.a, one.match.a] as const, ["b", one.b, one.match.b] as const].map(
      ([side, id, source]) => ({
        side,
        id,
        name: id === null ? expected(source, matches) || "Not known yet" : (names.get(id) ?? ""),
      }),
    );
  const labelOf = (one: Played) => {
    const [a, b] = sidesOf(one);
    const { result } = one;
    const score =
      result && result.x !== null && result.y !== null
        ? `, ${result.x} to ${result.y}`
        : one.winner !== null
          ? `, won by ${names.get(one.winner)}`
          : "";
    return `Match ${one.match.number}, ${roundName(work, one.match, rounds)}: ${a?.name} against ${b?.name}${score}`;
  };

  const chosen = (selected && played.get(selected)) || null;
  const canPlay = chosen !== null && chosen.a !== null && chosen.b !== null;
  const write = (part: Partial<Pick<Result, "x" | "y" | "winner">>, key?: string) => {
    if (!chosen || chosen.a === null || chosen.b === null) return;
    const now: Result = chosen.result ?? {
      match: chosen.match.id,
      a: chosen.a,
      b: chosen.b,
      x: null,
      y: null,
      winner: null,
    };
    const next = { ...now, ...part };
    // A score that decides leaves nothing to be said by hand, and in a league a level one is a draw.
    if (next.x !== null && next.y !== null && (next.x !== next.y || work.kind === "league"))
      next.winner = null;
    change(setResult(work, next), key);
  };
  const result = chosen?.result ?? null;
  const decided =
    result !== null && result.x !== null && result.y !== null && result.x !== result.y;
  const level = result !== null && result.x !== null && result.x === result.y;
  const open = [...played.values()].find((one) => one.a !== null && one.b !== null && !isOver(one));

  return (
    <>
      <SavedWorkBar id="tournament-bracket-maker-work" what="tournament" state={bar} />
      <div className="grid items-start gap-4 sm:grid-cols-2">
        <Textarea
          id="tournament-bracket-maker-teams"
          label="Teams or players"
          hint={`One on each line, the strongest first: they meet as late as possible. Up to ${TEAM_LIMITS[work.kind].most}.`}
          rows={8}
          disabled={!ready}
          value={text}
          onChange={(event) => {
            setTyped(event.target.value);
            const teams = teamsFrom(event.target.value, work.teams);
            if (teams.map((team) => team.name).join("\n") !== namesOf(work))
              change(settled({ ...work, teams }), "teams");
          }}
        />
        <div className="grid gap-4">
          <Select
            id="tournament-bracket-maker-kind"
            label="Kind of tournament"
            disabled={!ready}
            value={work.kind}
            onChange={(event) => {
              setSelected(null);
              change(settled({ ...work, kind: event.target.value as Kind }));
            }}
          >
            {Object.entries(KIND_LABELS).map(([kind, label]) => (
              <option key={kind} value={kind}>
                {label}
              </option>
            ))}
          </Select>
          <div>
            <Button
              disabled={!ready || work.teams.length < 2}
              onClick={() => {
                const teams = shuffled(work.teams, evenly(random));
                setTyped("");
                change({ ...work, teams, results: [] });
              }}
            >
              Draw the order at random
            </Button>
            {work.results.length > 0 && (
              <p className="pt-2 text-sm text-fg-muted">A new draw clears the results.</p>
            )}
          </div>
          {work.kind === "single" && (
            <Checkbox
              id="tournament-bracket-maker-third"
              label="Play for third place"
              disabled={!ready}
              checked={work.third}
              onChange={(event) => change(settled({ ...work, third: event.target.checked }))}
            />
          )}
          {work.kind === "double" && (
            <Checkbox
              id="tournament-bracket-maker-reset"
              label="A second final when the team from the losers' side wins the first"
              disabled={!ready}
              checked={work.reset}
              onChange={(event) => change(settled({ ...work, reset: event.target.checked }))}
            />
          )}
          {work.kind === "league" ? (
            <>
              <Checkbox
                id="tournament-bracket-maker-twice"
                label="Everyone meets twice"
                disabled={!ready}
                checked={work.twice}
                onChange={(event) => change(settled({ ...work, twice: event.target.checked }))}
              />
              <div className="grid grid-cols-2 gap-3">
                {(["win", "draw"] as const).map((key) => (
                  <Select
                    key={key}
                    id={`tournament-bracket-maker-${key}`}
                    label={`Points for a ${key}`}
                    value={String(work.points[key])}
                    onChange={(event) =>
                      change({
                        ...work,
                        points: { ...work.points, [key]: Number(event.target.value) },
                      })
                    }
                  >
                    {Array.from({ length: LIMITS.points + 1 }, (_, points) => points).map(
                      (points) => (
                        <option key={points} value={points}>
                          {points}
                        </option>
                      ),
                    )}
                  </Select>
                ))}
              </div>
            </>
          ) : (
            <Checkbox
              id="tournament-bracket-maker-seeds"
              label="Show the seed numbers"
              disabled={!ready}
              checked={work.seeds}
              onChange={(event) => change({ ...work, seeds: event.target.checked })}
            />
          )}
        </div>
      </div>
      {problem && work.teams.length > 0 && (
        <Alert tone="info" id="tournament-bracket-maker-problem">
          {problem}
        </Alert>
      )}
      {doubled > 0 && <Alert tone="warning">Two lines have the same name.</Alert>}
      {winner !== null && (
        <Alert tone="success" id="tournament-bracket-maker-winner">
          {`${names.get(winner)} ${work.kind === "league" ? "is first in the table" : "has won"}.`}
        </Alert>
      )}

      {shown && !problem && (
        <ChartView
          id="tournament-bracket-maker-chart"
          label={`${work.teams.length} teams, ${played.size} ${played.size === 1 ? "match" : "matches"}`}
          hint="Choose a match to write its score. The arrow keys go from one to the next."
          src={picture ?? undefined}
          width={shown.width}
          height={shown.height}
          boxes={shown.matches.flatMap((box) => {
            const one = played.get(box.id);
            return one
              ? [
                  {
                    id: box.id,
                    label: labelOf(one),
                    x: box.x / shown.width,
                    y: box.y / shown.height,
                    width: box.width / shown.width,
                    height: box.height / shown.height,
                  },
                ]
              : [];
          })}
          selectedId={selected}
          onSelect={setSelected}
        />
      )}
      {shown && !shown.picture && (
        <Alert tone="info">
          This browser cannot show the picture here, but the PDF will be complete.
        </Alert>
      )}
      {preview.error !== null && (
        <Alert tone="danger">
          {preview.error instanceof WorkerJobError && preview.error.expected
            ? preview.error.message
            : "The tournament could not be drawn. Try again."}
        </Alert>
      )}
      {missing && <Alert tone="warning">{missing}</Alert>}

      {!problem && (
        <Select
          id="tournament-bracket-maker-match"
          label="Match to score"
          value={chosen?.match.id ?? ""}
          onChange={(event) => setSelected(event.target.value || null)}
        >
          <option value="">Choose here or in the chart</option>
          {[...played.values()].map((one) => (
            <option key={one.match.id} value={one.match.id}>
              {labelOf(one)}
            </option>
          ))}
        </Select>
      )}
      {chosen && !canPlay && (
        <p className="text-sm text-fg-muted" id="tournament-bracket-maker-wait">
          {chosen.idle
            ? "This second final is played only when the team from the losers' side wins the first one."
            : "Not known yet who plays here. Write the scores of the earlier matches first."}
        </p>
      )}
      {chosen && canPlay && (
        <div className="grid gap-4" id="tournament-bracket-maker-form">
          <div className="grid items-start gap-4 sm:grid-cols-2">
            {sidesOf(chosen).map(({ side, name }) => {
              const key = side === "a" ? "x" : "y";
              return (
                <Input
                  key={side}
                  id={`tournament-bracket-maker-score-${side}`}
                  label={`Score of ${name}`}
                  inputMode="numeric"
                  autoComplete="off"
                  value={result?.[key] ?? ""}
                  onChange={(event) =>
                    write({ [key]: scoreOf(event.target.value) }, `${key}-${chosen.match.id}`)
                  }
                />
              );
            })}
          </div>
          {!decided && (
            <div className="grid gap-2">
              <p className="text-sm text-fg-muted">
                {level
                  ? work.kind === "league"
                    ? "A draw."
                    : "The score is level. Who won, for example on penalties?"
                  : "No score, or a walkover? Say who won."}
              </p>
              {!(level && work.kind === "league") && (
                <div className="flex flex-wrap gap-2">
                  {sidesOf(chosen).map(({ side, id, name }) => (
                    <Button
                      key={side}
                      size="sm"
                      aria-pressed={result?.winner === id}
                      variant={result?.winner === id ? "primary" : "secondary"}
                      onClick={() => write({ winner: result?.winner === id ? null : id })}
                    >
                      {`${name} won`}
                    </Button>
                  ))}
                </div>
              )}
            </div>
          )}
          <div className="ni-workspace__actions">
            <Button
              size="sm"
              disabled={!result}
              variant="ghost"
              onClick={() => write({ x: null, y: null, winner: null })}
            >
              Clear this result
            </Button>
            {open && open !== chosen && (
              <Button size="sm" onClick={() => setSelected(open.match.id)}>
                Next match without a result
              </Button>
            )}
          </div>
        </div>
      )}

      <div className="grid items-end gap-3 sm:grid-cols-[1fr_auto]">
        <Input
          id="tournament-bracket-maker-heading"
          label="Title"
          placeholder="Summer Cup"
          maxLength={LIMITS.heading}
          disabled={!ready}
          value={work.heading}
          onChange={(event) => change({ ...work, heading: event.target.value }, "heading")}
        />
        <Button
          variant="ghost"
          disabled={work.results.length === 0}
          onClick={() => change({ ...work, results: [] })}
        >
          Clear all results
        </Button>
      </div>
      <PaperFields
        id="tournament-bracket-maker"
        paper={work.paper}
        turn={work.turn}
        onPaper={(paper) => change({ ...work, paper })}
        onTurn={(turn) => change({ ...work, turn })}
        chart={problem ? null : shown}
      />
      <ChartButtons
        id="tournament-bracket-maker"
        files={files}
        disabled={problem !== null}
        offers={(["pdf", "png"] as const).map((kind) => ({
          label: kind === "pdf" ? "Download PDF" : "Download PNG",
          make: async (options) => {
            const made = await client.run({ kind, tournament: work }, options);
            const name = `${fileName(work)}.${kind}`;
            if (made.kind === "pdf")
              return { data: made.bytes, name, words: "The tournament is saved on one page." };
            if (made.kind === "png")
              return { data: made.picture, name, words: "The picture is saved." };
            throw new Error(made.kind);
          },
        }))}
      />
    </>
  );
}
