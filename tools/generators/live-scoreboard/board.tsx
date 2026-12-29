import {
  allOut,
  clockText,
  inkOn,
  type Match,
  oversText,
  partText,
  type Side,
  SPORTS,
  setsWon,
  shortLeft,
  statusText,
} from "./logic";

// What everyone looks at: the board itself, the same in the page, on the full screen and in the second
// window. Its letters are sized by the stage it stands on (cqw and cqh), so it fits a phone and a wall.

const sidesOf = (match: Match): readonly [Side, Side] => (match.swapped ? [1, 0] : [0, 1]);

export { sidesOf };

/** One line, however long the name is: `room` is the width for it, in hundredths of the stage, for each em. */
const nameSize = (name: string, room: number) =>
  `min(6cqw, 8cqh, ${Math.round((room * 10) / Math.max(8, name.length)) / 10}cqw)`;

function Panel({ match, side, big }: { match: Match; side: Side; big: boolean }) {
  const team = match.teams[side];
  const { kind, counters } = SPORTS[match.sport];
  const notes = [
    ...(kind === "sets" ? [`Won ${setsWon(match)[side]}`] : []),
    ...counters.map((name, index) => `${name} ${team.counters[index] ?? 0}`),
  ];
  return (
    <div
      className="grid min-w-0 content-center justify-items-center rounded-lg p-[1.5cqmin] text-center"
      style={{ backgroundColor: team.color, color: inkOn(team.color) }}
    >
      <p
        className="max-w-full whitespace-nowrap font-semibold leading-[1.35]"
        style={{ fontSize: nameSize(team.name, 72) }}
        dir="auto"
      >
        {team.name || "No name"}
      </p>
      <p
        id={`live-scoreboard-score-${side}${big ? "-big" : ""}`}
        className="font-semibold leading-none tabular-nums"
        style={{ fontSize: team.score > 999 ? "min(16cqw, 34cqh)" : "min(22cqw, 34cqh)" }}
      >
        {team.score}
      </p>
      <p
        className="min-h-[1.4em] leading-snug tabular-nums"
        style={{ fontSize: "max(0.75rem, min(2.6cqw, 5cqh))" }}
      >
        {notes.join(" · ")}
        {kind === "sets" && match.serving === side && (
          <span className="block">
            <span aria-hidden="true">● </span>Serving
          </span>
        )}
      </p>
    </div>
  );
}

function CricketPanel({ match, big }: { match: Match; big: boolean }) {
  const side = match.serving;
  const other: Side = side === 0 ? 1 : 0;
  const batting = match.teams[side];
  const fielding = match.teams[other];
  const { overs } = match.rules;
  return (
    <div
      className="grid min-w-0 content-center justify-items-center rounded-lg p-[1.5cqmin] text-center"
      style={{ backgroundColor: batting.color, color: inkOn(batting.color) }}
    >
      <p
        className="max-w-full whitespace-nowrap font-semibold leading-[1.35]"
        style={{ fontSize: nameSize(batting.name, 150) }}
        dir="auto"
      >
        {batting.name || "No name"}
      </p>
      <p
        id={`live-scoreboard-cricket${big ? "-big" : ""}`}
        className="font-semibold leading-none tabular-nums"
        style={{ fontSize: "min(20cqw, 28cqh)" }}
      >
        {`${batting.score}/${batting.wickets}`}
      </p>
      <p className="font-medium tabular-nums" style={{ fontSize: "min(5cqw, 7cqh)" }}>
        {`${oversText(batting.balls)}${overs > 0 ? ` of ${overs}` : ""} overs${allOut(match, side) ? ", all out" : ""}`}
      </p>
      <p
        className="min-h-[1.4em] font-mono"
        style={{ fontSize: "max(0.75rem, min(3.2cqw, 5cqh))" }}
      >
        {match.over.length > 0 ? `This over: ${match.over.join(" ")}` : ""}
      </p>
      {match.part === 2 && (
        <p
          className="break-words tabular-nums"
          style={{ fontSize: "max(0.75rem, min(3.2cqw, 5cqh))" }}
        >
          {`${fielding.name || "No name"} ${fielding.score}/${fielding.wickets} (${oversText(fielding.balls)})`}
        </p>
      )}
    </div>
  );
}

export function Board({ match, now, big }: { match: Match; now: number; big: boolean }) {
  const { kind, short: shortKind } = SPORTS[match.sport];
  const left = shortLeft(match, now);
  const part = partText(match);
  const status = statusText(match, now);
  const clock = kind === "points" && match.rules.clock !== "none";
  return (
    <div
      className={`grid gap-[1.5cqmin] p-[2cqmin] ${big ? "h-full grid-rows-[auto_minmax(0,1fr)_auto]" : ""}`}
    >
      <div className="grid justify-items-center text-center">
        {match.title.trim() !== "" && (
          <p
            className="w-full break-words font-medium leading-tight"
            style={{ fontSize: "max(0.8rem, min(3.6cqw, 5cqh))" }}
            dir="auto"
          >
            {match.title}
          </p>
        )}
        {clock && (
          <p
            id={`live-scoreboard-clock${big ? "-big" : ""}`}
            className="font-mono font-semibold leading-none tabular-nums"
            style={{ fontSize: "min(12cqw, 14cqh)" }}
          >
            {clockText(match, now)}
          </p>
        )}
        <p
          className="min-h-[1.4em] leading-snug tabular-nums"
          style={{ fontSize: "max(0.8rem, min(3.6cqw, 5cqh))" }}
        >
          {[part, left !== null && shortKind ? `${shortKind.name} ${left}` : ""]
            .filter(Boolean)
            .join(" · ")}
        </p>
      </div>
      {kind === "cricket" ? (
        <CricketPanel match={match} big={big} />
      ) : (
        <div className="grid grid-cols-2 gap-[1.5cqmin]">
          {sidesOf(match).map((side) => (
            <Panel key={side} match={match} side={side} big={big} />
          ))}
        </div>
      )}
      <div
        className="grid min-h-[1.4em] justify-items-center text-center font-medium leading-snug"
        style={{ fontSize: "max(0.85rem, min(3.6cqw, 5cqh))" }}
      >
        <p id={`live-scoreboard-status${big ? "-big" : ""}`} className="break-words">
          {status}
        </p>
        {match.sets.length > 0 && (
          <p className="tabular-nums">
            {match.sets
              .map((set) => {
                const [first, second] = sidesOf(match);
                return `${set[first]}–${set[second]}`;
              })
              .join(", ")}
          </p>
        )}
      </div>
    </div>
  );
}
