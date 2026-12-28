export interface DataTableProps {
  /** Required. It is the `id` of the <table>. */
  id: string;
  /** Names the table for screen readers, as its caption and as the name of the scrolling region. */
  label: string;
  columns: readonly string[];
  rows: readonly (readonly string[])[];
  /**
   * How each column lines up, by column: "start" for text, "end" for figures. Without it the first
   * column is left-aligned and the others are right-aligned figures.
   */
  align?: readonly ("start" | "end")[];
  /**
   * How the table fits a phone (ADR 0103). Without it the table scrolls sideways. "wrap" breaks long
   * values, for a name and a value; "stack" shows each row as a block, each value under its column's
   * name, for a few columns that would not fit. Wider screens show the plain table.
   */
  phone?: "wrap" | "stack" | undefined;
}

/** A table of figures: the first column is the row header, the others are right-aligned figures. */
export function DataTable({ id, label, columns, rows, align, phone }: DataTableProps) {
  const start = (index: number) =>
    align?.[index] === "start" && index > 0 ? "ni-table__start" : undefined;
  // A stacked table is laid out with display: block, which takes the meaning of a table away from its
  // elements in some browsers, so each one names its role itself.
  const role = (name: string) => (phone === "stack" ? { role: name } : {});
  return (
    // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling region must be focusable to be reached by keyboard
    <section className="ni-table" data-phone={phone} aria-label={label} tabIndex={0}>
      <table id={id} {...role("table")}>
        <caption className="sr-only">{label}</caption>
        <thead {...role("rowgroup")}>
          <tr {...role("row")}>
            {columns.map((column, index) => (
              <th scope="col" key={column} className={start(index)} {...role("columnheader")}>
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody {...role("rowgroup")}>
          {rows.map((row, rowIndex) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: the rows are a fixed ordered list
            <tr key={rowIndex} {...role("row")}>
              {row.map((cell, index) =>
                index === 0 ? (
                  <th scope="row" key={columns[index]} {...role("rowheader")}>
                    {cell}
                  </th>
                ) : (
                  <td
                    key={columns[index]}
                    className={start(index)}
                    data-column={phone === "stack" ? columns[index] : undefined}
                    {...role("cell")}
                  >
                    {cell}
                  </td>
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
