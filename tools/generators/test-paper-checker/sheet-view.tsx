import { bitsOf, EDGE, FRAME, LETTERS, layoutOf, type Sheet, type Test, verdictsOf } from "./logic";

// A sheet, or one part of it, as an SVG in the sheet's own points: the straightened picture when this
// tab still has it, or the circles alone, with what was read drawn on top.

export type Part = "all" | "name" | "roll" | "set" | number;

const COLORS = { right: "#15803d", wrong: "#dc2626", open: "#d97706", key: "#15803d" } as const;

/** The part of the sheet to show: left, top, width and height. */
function boxOf(test: Test, part: Part): [number, number, number, number] {
  const layout = layoutOf(test.spec);
  if (part === "all") return [-EDGE, -EDGE, FRAME.width + EDGE * 2, FRAME.height + EDGE * 2];
  if (part === "name") {
    const { x, y, width, height } = layout.name;
    return [x - 4, y - 4, width + 8, height + 8];
  }
  const spots =
    part === "roll" ? layout.roll.flat() : part === "set" ? layout.sets : layout.answers[part];
  const xs = (spots ?? []).map((spot) => spot.x);
  const ys = (spots ?? []).map((spot) => spot.y);
  // The number of the question stands left of its circles, the written digits above theirs.
  const [left, top] = [part === "roll" ? 14 : 36, part === "roll" ? 28 : 13];
  const x = Math.min(...xs) - left;
  const y = Math.min(...ys) - top;
  return [x, y, Math.max(...xs) + 14 - x, Math.max(...ys) + 13 - y];
}

export function SheetView({
  test,
  sheet,
  picture,
  part = "all",
  label,
}: {
  test: Test;
  sheet: Sheet;
  picture: string | undefined;
  part?: Part;
  label: string;
}) {
  const layout = layoutOf(test.spec);
  const [x, y, width, height] = boxOf(test, part);
  const verdicts = verdictsOf(test, sheet);
  const key = test.keys[test.spec.sets ? sheet.set : 0] ?? "";
  return (
    <svg
      viewBox={`${x} ${y} ${width} ${height}`}
      className="block h-auto w-full rounded-md border border-border bg-white"
      role="img"
      aria-label={label}
    >
      {picture && (
        <image
          href={picture}
          x={-EDGE}
          y={-EDGE}
          width={FRAME.width + EDGE * 2}
          height={FRAME.height + EDGE * 2}
          preserveAspectRatio="none"
        />
      )}
      {!picture &&
        [
          ...layout.answers.flatMap((row, question) =>
            row.map((bubble, choice) => ({
              ...bubble,
              filled: (bitsOf(sheet.answers[question] ?? "0") & (1 << choice)) !== 0,
              letter: LETTERS[choice],
            })),
          ),
          ...layout.roll.flatMap((column, digit) =>
            column.map((bubble, value) => ({
              ...bubble,
              filled: sheet.roll[digit] === String(value),
              letter: String(value),
            })),
          ),
          ...layout.sets.map((bubble, set) => ({
            ...bubble,
            filled: sheet.set === set,
            letter: LETTERS[set],
          })),
        ].map((bubble) => (
          <g key={`${bubble.x} ${bubble.y}`}>
            <circle
              cx={bubble.x}
              cy={bubble.y}
              r={bubble.radius}
              fill={bubble.filled ? "#374151" : "none"}
              stroke="#6b7280"
              strokeWidth={0.8}
            />
            {!bubble.filled && (
              <text
                x={bubble.x}
                y={bubble.y + 2.4}
                fontSize={6.5}
                textAnchor="middle"
                fill="#4b5563"
              >
                {bubble.letter}
              </text>
            )}
          </g>
        ))}
      {!picture &&
        layout.answers.map((row, question) => (
          <text
            // biome-ignore lint/suspicious/noArrayIndexKey: a question is its number
            key={question}
            x={(row[0]?.x ?? 0) - 11.5}
            y={(row[0]?.y ?? 0) + 3.2}
            fontSize={9}
            textAnchor="end"
            fill="#111827"
          >
            {question + 1}
          </text>
        ))}
      {part === "all" &&
        layout.answers.map((row, question) => {
          const verdict = verdicts[question];
          if (!verdict || verdict === "off") return null;
          const bits = bitsOf(sheet.answers[question] ?? "0");
          const right = bitsOf(key[question] ?? "0");
          return row.map((bubble, choice) => {
            const chosen = (bits & (1 << choice)) !== 0;
            const wanted =
              verdict !== "right" && verdict !== "open" && (right & (1 << choice)) !== 0;
            if (!chosen && !wanted && !(verdict === "open" && choice === 0)) return null;
            return (
              <circle
                key={`${bubble.x} ${bubble.y}`}
                cx={bubble.x}
                cy={bubble.y}
                r={bubble.radius + 1.6}
                fill="none"
                stroke={
                  verdict === "open"
                    ? COLORS.open
                    : wanted
                      ? COLORS.key
                      : COLORS[verdict as "right"]
                }
                strokeWidth={2}
                {...(wanted ? { strokeDasharray: "3 2.5" } : {})}
              />
            );
          });
        })}
    </svg>
  );
}
