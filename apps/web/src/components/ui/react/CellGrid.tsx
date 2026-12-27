import { type KeyboardEvent, useRef } from "react";
import type { GridCell } from "../attrs";

// A table whose cells are chosen, such as the lessons of a week (ADR 0096). Every cell is a button; one
// of them takes Tab and the arrow keys go from cell to cell, so the table is one stop. A cell with a
// warning has a mark as well as a colour, and says so to a screen reader.

export interface CellGridProps {
  /** Required. It is the `id` of the table. */
  id: string;
  label: string;
  /** The heading over the column of row names. */
  corner: string;
  columns: readonly string[];
  rows: readonly { name: string; note?: string | undefined; cells: readonly GridCell[] }[];
  /** The chosen cell, by row and column from 0. */
  selected?: { row: number; column: number } | null | undefined;
  onSelect?: ((row: number, column: number) => void) | undefined;
}

export function CellGrid({
  id,
  label,
  corner,
  columns,
  rows,
  selected = null,
  onSelect,
}: CellGridProps) {
  const table = useRef<HTMLTableElement>(null);
  const isFixed = (row: number, column: number) => rows[row]?.cells[column]?.fixed === true;
  const first = rows
    .flatMap((row, r) => row.cells.map((_, c) => ({ row: r, column: c })))
    .find(({ row, column }) => !isFixed(row, column));
  const stop = selected ?? first;

  const onKey = (event: KeyboardEvent, row: number, column: number) => {
    const move = {
      ArrowLeft: [0, -1],
      ArrowRight: [0, 1],
      ArrowUp: [-1, 0],
      ArrowDown: [1, 0],
    }[event.key];
    if (!move) return;
    event.preventDefault();
    let [r, c] = [row + (move[0] ?? 0), column + (move[1] ?? 0)];
    // A break is stepped over.
    while (isFixed(r, c)) {
      r += move[0] ?? 0;
      c += move[1] ?? 0;
    }
    if (!rows[r]?.cells[c]) return;
    onSelect?.(r, c);
    table.current?.querySelector<HTMLElement>(`[data-cell="${r}-${c}"]`)?.focus();
  };

  return (
    // biome-ignore lint/a11y/noNoninteractiveTabindex: a wide table scrolls, and must be reachable to scroll it with the keys
    <section className="ni-cellgrid" aria-label={label} tabIndex={0}>
      <table className="ni-cellgrid__table" id={id} ref={table}>
        <thead>
          <tr>
            <th scope="col">{corner}</th>
            {columns.map((column, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: two columns may have one name
              <th scope="col" key={index}>
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, r) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: two rows may have one name
            <tr key={r}>
              <th scope="row">
                {row.name}
                {row.note && <span className="ni-cellgrid__note">{row.note}</span>}
              </th>
              {row.cells.map((cell, c) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: a cell is its place
                <td key={c}>
                  {cell.fixed ? (
                    <span className="ni-cellgrid__fixed">{cell.title}</span>
                  ) : (
                    <button
                      type="button"
                      className="ni-cellgrid__cell"
                      data-cell={`${r}-${c}`}
                      data-warning={cell.warning ? "true" : undefined}
                      aria-label={cell.label}
                      aria-pressed={selected?.row === r && selected.column === c}
                      tabIndex={stop?.row === r && stop.column === c ? 0 : -1}
                      onClick={() => onSelect?.(r, c)}
                      onKeyDown={(event) => onKey(event, r, c)}
                    >
                      <span className="ni-cellgrid__title">{cell.title}</span>
                      {cell.lines?.map((line, index) => (
                        // biome-ignore lint/suspicious/noArrayIndexKey: a fixed ordered list
                        <span className="ni-cellgrid__line" key={index}>
                          {/* A space, so that the words do not run together when they are read out. */}
                          {` ${line}`}
                        </span>
                      ))}
                    </button>
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
