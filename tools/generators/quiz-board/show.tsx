import { endsAt, ROWS, type Shown, secondsLeft, standings, TEAM_COLORS, winnerText } from "./logic";

// What the audience looks at, the same in the page, on the full screen and in the second window. It gets
// only what everyone may know (`shownOf`). Its letters are sized by the stage (cqw, cqh, cqmin).

/** Letters as large as this many characters allow on the stage. */
const textSize = (length: number, most: number) =>
  `max(0.9rem, ${Math.round(Math.min(most, Math.sqrt(4200 / Math.max(1, length))) * 10) / 10}cqmin)`;

export function Show({
  shown,
  now,
  big,
  chosen = null,
  tileWords,
  onTile,
  onBuzz,
}: {
  shown: Shown;
  now: number;
  big: boolean;
  /** The place that is being written, while the quiz is made. */
  chosen?: number | null;
  /** What pressing a tile does, for its label; without it a tile is not a button. */
  tileWords?: ((place: number) => string) | undefined;
  onTile?: ((place: number) => void) | undefined;
  onBuzz?: ((team: number) => void) | undefined;
}) {
  const { game, teams } = shown;
  const left = secondsLeft(shown, game, now);
  const late = endsAt(shown, game) !== null && left === 0;
  const id = (part: string) => `quiz-board-${part}${big ? "-big" : ""}`;
  return (
    <div
      className={`grid gap-[1.5cqmin] p-[2cqmin] ${big ? "min-h-full grid-rows-[auto_minmax(0,1fr)_auto]" : ""}`}
    >
      <p
        className="break-words text-center font-semibold leading-snug"
        style={{ fontSize: "max(0.95rem, min(3.4cqw, 5cqh))" }}
        dir="auto"
      >
        {shown.title || "Quiz"}
      </p>

      {game.stage === "board" && (
        <div
          id={id("tiles")}
          className="grid gap-[0.8cqmin]"
          style={{
            gridTemplateColumns: `repeat(${shown.categories.length}, minmax(0, 1fr))`,
            gridTemplateRows: `auto repeat(${ROWS}, minmax(${big ? "0" : "2.75rem"}, 1fr))`,
          }}
        >
          {shown.categories.map((category, column) => (
            <p
              // biome-ignore lint/suspicious/noArrayIndexKey: a category is its place on the board
              key={column}
              className="grid min-h-[2.6em] place-content-center overflow-hidden rounded-md bg-surface-raised p-1 text-center font-semibold leading-tight [overflow-wrap:anywhere]"
              style={{ fontSize: "max(0.65rem, min(2.1cqw, 3.6cqh))" }}
              dir="auto"
            >
              {category.name || `Category ${column + 1}`}
            </p>
          ))}
          {shown.points.map((points, row) =>
            shown.categories.map((category, column) => {
              const place = column * ROWS + row;
              const tile = category.tiles[row] ?? "empty";
              const words = points.toLocaleString("en");
              const look = `grid min-h-0 place-content-center rounded-md border font-semibold tabular-nums leading-none ${
                tile === "open"
                  ? "border-brand-ui bg-brand-soft text-brand-soft-fg"
                  : "border-border bg-surface text-fg-muted"
              } ${chosen === place ? "outline-2 outline-ring outline-offset-2" : ""}`;
              const style = { fontSize: "max(0.8rem, min(4cqw, 7cqh))" };
              const active = onTile && (tileWords ? tileWords(place) : "");
              if (!active)
                return (
                  // biome-ignore lint/suspicious/noArrayIndexKey: a tile is its place on the board
                  <div key={`${column}-${row}`} className={look} style={style}>
                    {tile === "open" ? words : ""}
                  </div>
                );
              return (
                <button
                  // biome-ignore lint/suspicious/noArrayIndexKey: a tile is its place on the board
                  key={`${column}-${row}`}
                  type="button"
                  data-place={place}
                  className={`${look} cursor-pointer`}
                  style={style}
                  aria-label={`${words}, ${category.name || `category ${column + 1}`}, ${active}`}
                  onClick={() => onTile(place)}
                >
                  {words}
                </button>
              );
            }),
          )}
        </div>
      )}

      {(game.stage === "clue" || game.stage === "bets" || game.stage === "final") && (
        <div
          id={id("clue")}
          className="grid min-h-64 content-center justify-items-center gap-[3cqmin] rounded-lg bg-surface-raised p-[3cqmin] text-center"
        >
          <p
            className="break-words font-medium text-fg-muted"
            style={{ fontSize: "max(0.9rem, 4cqmin)" }}
            dir="auto"
          >
            {[game.stage === "clue" ? "" : "The last question", shown.heading]
              .filter(Boolean)
              .join(" · ")}
          </p>
          <p
            id={id("question")}
            className="max-w-full whitespace-pre-line break-words font-semibold leading-tight"
            style={{ fontSize: textSize(shown.question.length + shown.answer.length, 9) }}
            dir="auto"
          >
            {game.stage === "bets" ? "Place your bets" : shown.question}
          </p>
          {shown.answer !== "" && (
            <p
              id={id("answer")}
              className="max-w-full break-words rounded-md bg-success-soft px-[2cqmin] py-[1cqmin] font-semibold text-success-text leading-tight"
              style={{ fontSize: textSize(shown.question.length + shown.answer.length, 8) }}
              dir="auto"
            >
              {shown.answer}
            </p>
          )}
          <p
            id={id("state")}
            className="min-h-[1.4em] font-semibold tabular-nums"
            style={{ fontSize: "max(1rem, 6cqmin)" }}
          >
            {game.buzzed !== null
              ? `${teams[game.buzzed]?.name} buzzed first`
              : late
                ? "Time is up"
                : (left ?? "")}
          </p>
        </div>
      )}

      {game.stage === "end" && (
        <div
          id={id("end")}
          className="grid content-center justify-items-center gap-[2cqmin] rounded-lg bg-surface-raised p-[3cqmin] text-center"
        >
          <p
            className="break-words font-semibold leading-tight"
            style={{ fontSize: "max(1.4rem, 9cqmin)" }}
            dir="auto"
          >
            {winnerText(teams)}
          </p>
          <ol className="grid gap-1 tabular-nums" style={{ fontSize: "max(1rem, 4.4cqmin)" }}>
            {standings(teams).map((team, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: two teams may have one name
              <li key={index} dir="auto">
                {`${team.rank}. ${team.name}: ${team.score.toLocaleString("en")}`}
              </li>
            ))}
          </ol>
        </div>
      )}

      <div
        className="grid gap-[1cqmin]"
        style={{
          gridTemplateColumns: `repeat(auto-fit, minmax(max(6.5rem, ${teams.length > 4 ? 20 : 15}cqw), 1fr))`,
        }}
      >
        {teams.map((team, index) => {
          const out = game.out.includes(index);
          const buzzed = game.buzzed === index;
          const inside = (
            <>
              <span
                className="block max-w-full break-words font-medium leading-tight"
                style={{ fontSize: "max(0.8rem, min(2.4cqw, 4cqh))" }}
                dir="auto"
              >
                {team.name || `Team ${index + 1}`}
              </span>
              <span
                id={id(`score-${index}`)}
                className="block font-semibold tabular-nums leading-none"
                style={{ fontSize: "max(1.1rem, min(4cqw, 7cqh))" }}
              >
                {team.score.toLocaleString("en")}
              </span>
              <span className="block min-h-[1.3em] text-xs">
                {buzzed
                  ? "Buzzed first"
                  : out
                    ? "Has answered"
                    : onBuzz
                      ? "Press here to buzz"
                      : shown.buzzer !== "off" && team.key
                        ? `Key ${team.key.toUpperCase()}`
                        : ""}
              </span>
            </>
          );
          const look = `grid min-w-0 content-center justify-items-center gap-1 rounded-lg p-[1cqmin] text-center text-white ${
            buzzed ? "outline-4 outline-ring outline-offset-2" : ""
          } ${big ? "min-h-20" : "min-h-16"}`;
          const style = { backgroundColor: TEAM_COLORS[index] };
          return onBuzz && !out ? (
            <button
              // biome-ignore lint/suspicious/noArrayIndexKey: a team is its place
              key={index}
              type="button"
              className={`${look} cursor-pointer touch-manipulation select-none ${big ? "min-h-32" : "min-h-24"}`}
              style={style}
              data-buzzer={index}
              // At the touch, not when the finger is lifted: the first hand down has buzzed.
              onPointerDown={() => onBuzz(index)}
              onClick={() => onBuzz(index)}
            >
              {inside}
            </button>
          ) : (
            // biome-ignore lint/suspicious/noArrayIndexKey: a team is its place
            <div key={index} className={look} style={style}>
              {inside}
            </div>
          );
        })}
      </div>
    </div>
  );
}
