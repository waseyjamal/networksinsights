import { openWorkbook, readSheet } from "@networksinsights/tool-sdk/xlsx";
import { describe, expect, it } from "vitest";
import {
  checkFile,
  findStatement,
  joinStatements,
  LIMITS,
  MESSAGES,
  outputName,
  type PageWords,
  parseAmount,
  type ReadOptions,
  type ReadStatement,
  readDate,
  readStatement,
  roleOf,
  toCsv,
  toWorkbook,
} from "./logic";

// The statements below are made up, each laid out the way a kind of statement is: words with the
// positions PDF.js would give, five points a letter.
const W = 5;
type Placed = [text: string, x: number, align?: "right"];

function page(number: number, lines: Placed[][], top = 100): PageWords {
  return {
    page: number,
    width: 600,
    words: lines.flatMap((line, row) =>
      line.map(([text, x, align]) => ({
        text,
        x: align ? x - text.length * W : x,
        y: top + row * 14,
        width: text.length * W,
        height: 10,
      })),
    ),
  };
}

const AUTO: ReadOptions = { order: "auto", year: null };
const read = (pages: PageWords[], options = AUTO, name = "a.pdf"): ReadStatement =>
  readStatement(findStatement(name, pages), options);
const iso = (row: ReadStatement["rows"][number]) =>
  row.date
    ? [row.date.year, row.date.month, row.date.day].map((n) => String(n).padStart(2, "0")).join("-")
    : row.dateText;
const brief = (statement: ReadStatement) =>
  statement.rows.map((row) => [
    iso(row),
    row.description,
    row.debit,
    row.credit,
    row.balance,
    row.check,
  ]);

/** Debit, credit and balance columns, amounts in lakhs, a reference and descriptions on two lines. */
const INDIAN = [
  page(1, [
    [["Statement of account from 01/04/2026 to 30/04/2026", 40]],
    [
      ["Date", 40],
      ["Narration", 110],
      ["Chq./Ref.No.", 270],
      ["Withdrawal Amt.", 430, "right"],
      ["Deposit Amt.", 510, "right"],
      ["Closing Balance", 595, "right"],
    ],
    [
      ["01/04/26", 40],
      ["UPI-CORNER STORE", 110],
      ["0000609", 270],
      ["1,250.00", 430, "right"],
      ["1,48,750.00", 595, "right"],
    ],
    [["PAYMENT FROM PHONE", 110]],
    [
      ["03/04/26", 40],
      ["SALARY APRIL", 110],
      ["0000610", 270],
      ["85,000.00", 510, "right"],
      ["2,33,750.00", 595, "right"],
    ],
    [["Page 1 of 2", 260]],
  ]),
  page(2, [
    [
      ["Date", 40],
      ["Narration", 110],
      ["Chq./Ref.No.", 270],
      ["Withdrawal Amt.", 430, "right"],
      ["Deposit Amt.", 510, "right"],
      ["Closing Balance", 595, "right"],
    ],
    [
      ["15/04/26", 40],
      ["RENT", 110],
      ["0000611", 270],
      ["30,000.00", 430, "right"],
      ["2,03,750.00", 595, "right"],
    ],
    [
      ["Total", 40],
      ["31,250.00", 430, "right"],
      ["85,000.00", 510, "right"],
    ],
    [["This is a computer generated statement", 110]],
  ]),
];

describe("files", () => {
  it("takes PDFs up to 50 MB", () => {
    expect(checkFile({ name: "a.pdf", type: "application/pdf", size: 10 })).toBeNull();
    expect(checkFile({ name: "a.txt", type: "text/plain", size: 10 })).toBe(MESSAGES.notAPdf);
    expect(checkFile({ name: "a.pdf", type: "", size: LIMITS.maxInputBytes + 1 })).toBe(
      MESSAGES.tooLarge("50 MB"),
    );
  });

  it("names the downloads after one statement, or after what they are", () => {
    expect(outputName(["april.pdf"], "xlsx")).toBe("april.xlsx");
    expect(outputName(["a.pdf", "b.pdf"], "csv")).toBe("bank-statements.csv");
  });
});

describe("words of a statement", () => {
  it("knows what headers mean", () => {
    const roles = {
      "Txn Date": "date",
      "Value Date": "date",
      Particulars: "description",
      "Payment type and details": "description",
      "Chq./Ref.No.": "reference",
      "Withdrawal Amt.": "debit",
      "Paid out": "debit",
      "Deposit Amt.": "credit",
      "Money in": "credit",
      "Transaction amount": "amount",
      "Dr/Cr": "type",
      "Running balance": "balance",
      "Branch code": null,
    };
    for (const [header, role] of Object.entries(roles)) expect(roleOf(header), header).toBe(role);
  });

  it("reads amounts with their marks, in Indian and European writing too", () => {
    const amounts = [
      "1,23,456.78",
      "500.00 Cr",
      "500.00Dr",
      "(12.00)",
      "+45.10",
      "₹ 10.00",
      "1.234,56",
      "45,50-",
      "INR 7.00",
    ];
    expect(amounts.map(parseAmount)).toEqual([
      { value: 123456.78, mark: null },
      { value: 500, mark: "cr" },
      { value: 500, mark: "dr" },
      { value: -12, mark: null },
      { value: 45.1, mark: "cr" },
      { value: 10, mark: null },
      { value: 1234.56, mark: null },
      { value: -45.5, mark: null },
      { value: 7, mark: null },
    ]);
    expect(["Cr", "", "-", "Rent", "01/02/2026"].map(parseAmount)).toEqual(new Array(5).fill(null));
  });

  it("reads dates in the ways statements print them, and nothing that is not one", () => {
    const parts = (text: string) => {
      const date = readDate(text);
      return date ? [date.a, date.b, date.year] : null;
    };
    expect(parts("05/02/2026")).toEqual([5, 2, 2026]);
    expect(parts("5-Feb-26")).toEqual([5, 2, 2026]);
    expect(parts("5 February 2026")).toEqual([5, 2, 2026]);
    expect(parts("Feb 5, 2026")).toEqual([5, 2, 2026]);
    expect(parts("2026-02-05")).toEqual([5, 2, 2026]);
    expect(parts("05 Feb Card payment")).toEqual([5, 2, null]);
    expect(parts("05 Feb 24 Hour Gym")).toEqual([5, 2, null]);
    expect(parts("02/05")).toEqual([2, 5, null]);
    expect(["45/99/2026", "Total", "12.50", "1234"].map(parts)).toEqual(new Array(4).fill(null));
  });
});

describe("reading a statement", () => {
  it("reads debits, credits, two-line descriptions and two pages, and checks every balance", () => {
    const statement = read(INDIAN);
    expect(brief(statement)).toEqual([
      ["2026-04-01", "UPI-CORNER STORE PAYMENT FROM PHONE", 1250, null, 148750, "first"],
      ["2026-04-03", "SALARY APRIL", null, 85000, 233750, "ok"],
      ["2026-04-15", "RENT", 30000, null, 203750, "ok"],
    ]);
    expect(statement.rows.map((row) => row.reference)).toEqual(["0000609", "0000610", "0000611"]);
    expect([statement.opening, statement.closing]).toEqual([150000, 203750]);
  });

  it("says which row does not add up, and by how much", () => {
    const pages = structuredClone(INDIAN);
    const salary = pages[0]?.words.find((word) => word.text === "85,000.00");
    if (salary) salary.text = "58,000.00";
    const statement = read(pages);
    expect(statement.rows.map((row) => row.check)).toEqual(["first", "off", "ok"]);
    expect(statement.rows[1]?.difference).toBe(27000);
  });

  it("finds which way plain amounts went from the balances, newest row first", () => {
    const statement = read([
      page(1, [
        [
          ["Date", 40],
          ["Description", 130],
          ["Amount", 400, "right"],
          ["Balance", 500, "right"],
        ],
        [
          ["02/20/2026", 40],
          ["Paycheck", 130],
          ["2,000.00", 400, "right"],
          ["2,850.00", 500, "right"],
        ],
        [
          ["02/14/2026", 40],
          ["Groceries", 130],
          ["100.00", 400, "right"],
          ["850.00", 500, "right"],
        ],
        [
          ["02/03/2026", 40],
          ["Electric", 130],
          ["50.00", 400, "right"],
          ["950.00", 500, "right"],
        ],
      ]),
    ]);
    // Read oldest first; month first, because no month is 20.
    expect(brief(statement)).toEqual([
      ["2026-02-03", "Electric", 50, null, 950, "first"],
      ["2026-02-14", "Groceries", 100, null, 850, "ok"],
      ["2026-02-20", "Paycheck", null, 2000, 2850, "ok"],
    ]);
  });

  it("takes the year from the statement's period, across a new year", () => {
    const pages = [
      page(1, [
        [["Statement period 10 December 2025 to 9 January 2026", 40]],
        [
          ["Date", 40],
          ["Details", 110],
          ["Paid out", 360, "right"],
          ["Paid in", 430, "right"],
          ["Balance", 520, "right"],
        ],
        [
          ["28 Dec", 40],
          ["Balance brought forward", 110],
          ["500.00", 520, "right"],
        ],
        [
          ["30 Dec", 40],
          ["Bus", 110],
          ["2.50", 360, "right"],
        ],
        [
          ["Coffee", 110],
          ["3.50", 360, "right"],
          ["494.00", 520, "right"],
        ],
        [
          ["05 Jan", 40],
          ["Refund", 110],
          ["6.00", 430, "right"],
          ["500.00", 520, "right"],
        ],
      ]),
    ];
    // Two payments on 30 December, with the day and the balance printed once.
    expect(brief(read(pages))).toEqual([
      ["2025-12-28", "Balance brought forward", null, null, 500, "first"],
      ["2025-12-30", "Bus", 2.5, null, null, "none"],
      ["2025-12-30", "Coffee", 3.5, null, 494, "ok"],
      ["2026-01-05", "Refund", null, 6, 500, "ok"],
    ]);
  });

  it("asks for the year when the PDF has none, and uses the one it is given", () => {
    const pages = [
      page(1, [
        [
          ["Date", 40],
          ["Details", 110],
          ["Amount", 360, "right"],
          ["Balance", 520, "right"],
        ],
        [
          ["30/12", 40],
          ["Bus", 110],
          ["2.50", 360, "right"],
          ["97.50", 520, "right"],
        ],
      ]),
    ];
    expect(read(pages)).toMatchObject({
      needsYear: true,
      rows: [{ date: null, dateText: "30/12" }],
    });
    expect(iso(read(pages, { order: "auto", year: 2025 }).rows[0] as never)).toBe("2025-12-30");
  });

  it("says when day and month could be the other way round, and follows the choice", () => {
    const pages = [
      page(1, [
        [
          ["Date", 40],
          ["Details", 130],
          ["Amount", 360, "right"],
          ["Balance", 520, "right"],
        ],
        [
          ["02/03/2026", 40],
          ["Bus", 130],
          ["2.50", 360, "right"],
          ["97.50", 520, "right"],
        ],
      ]),
    ];
    expect(read(pages).unclearOrder).toBe(true);
    expect(iso(read(pages).rows[0] as never)).toBe("2026-03-02");
    const chosen = read(pages, { order: "mdy", year: null });
    expect([iso(chosen.rows[0] as never), chosen.unclearOrder]).toEqual(["2026-02-03", false]);
  });

  it("reads a card: Cr marks, and a balance owed that grows with every purchase", () => {
    const statement = read([
      page(1, [
        [
          ["Date", 40],
          ["Transaction details", 130],
          ["Amount", 400, "right"],
          ["Balance", 500, "right"],
        ],
        [
          ["01/05/2026", 40],
          ["Fuel", 130],
          ["300.00", 400, "right"],
          ["1,300.00", 500, "right"],
        ],
        [
          ["13/05/2026", 40],
          ["Payment received", 130],
          ["1,000.00 Cr", 400, "right"],
          ["300.00", 500, "right"],
        ],
        [
          ["19/05/2026", 40],
          ["Books", 130],
          ["40.00", 400, "right"],
          ["340.00", 500, "right"],
        ],
      ]),
    ]);
    expect(brief(statement)).toEqual([
      ["2026-05-01", "Fuel", 300, null, 1300, "first"],
      ["2026-05-13", "Payment received", null, 1000, 300, "ok"],
      ["2026-05-19", "Books", 40, null, 340, "ok"],
    ]);
  });

  it("reads a statement without a header by what its columns hold", () => {
    const found = findStatement("a.pdf", [
      page(1, [
        [
          ["01/05/2026", 40],
          ["Fuel station on the road", 130],
          ["300.00", 400, "right"],
          ["700.00", 500, "right"],
        ],
        [
          ["13/05/2026", 40],
          ["Transfer", 130],
          ["100.00", 400, "right"],
          ["800.00", 500, "right"],
        ],
      ]),
    ]);
    expect(found.headerFound).toBe(false);
    expect(found.columns.map((column) => column.role)).toEqual([
      "date",
      "description",
      "amount",
      "balance",
    ]);
    expect(brief(readStatement(found, AUTO)).map((row) => row.slice(1))).toEqual([
      ["Fuel station on the road", 300, null, 700, "first"],
      ["Transfer", null, 100, 800, "ok"],
    ]);
  });

  it("follows a column's role when it is changed by hand", () => {
    const found = findStatement("a.pdf", INDIAN);
    const columns = found.columns.map((column) =>
      column.role === "debit"
        ? { ...column, role: "credit" as const }
        : column.role === "credit"
          ? { ...column, role: "debit" as const }
          : column,
    );
    const rows = readStatement({ ...found, columns }, AUTO).rows;
    expect(rows.map((row) => [row.debit, row.credit])).toEqual([
      [null, 1250],
      [85000, null],
      [null, 30000],
    ]);
  });
});

describe("joining statements", () => {
  const month = (name: string, date: string, out: string, balance: string) =>
    read(
      [
        page(1, [
          [
            ["Date", 40],
            ["Details", 130],
            ["Debit", 360, "right"],
            ["Credit", 430, "right"],
            ["Balance", 520, "right"],
          ],
          [
            [date, 40],
            ["=Bill", 130],
            [out, 360, "right"],
            [balance, 520, "right"],
          ],
        ]),
      ],
      AUTO,
      name,
    );
  const march = month("march.pdf", "15/03/2026", "20.00", "70.00");
  const january = month("january.pdf", "15/01/2026", "10.00", "90.00");

  it("puts them in order of their dates, adds them up, and names a gap between two", () => {
    const joined = joinStatements([march, january]);
    expect(joined.rows.map((row) => row.file)).toEqual(["january.pdf", "march.pdf"]);
    expect(joined).toMatchObject({ debit: 30, credit: 0, opening: 100, closing: 70, breaks: [] });
    const april = month("april.pdf", "15/04/2026", "5.00", "60.00");
    expect(joinStatements([march, april, january]).breaks).toEqual([
      { from: "march.pdf", to: "april.pdf", closing: 70, opening: 65 },
    ]);
  });

  it("writes real dates and numbers, and no text that could run as a formula", () => {
    const joined = joinStatements([january, march]);
    expect(toCsv(joined)).toBe(
      "\uFEFFDate,Description,Debit,Credit,Balance,Check,File\r\n" +
        "2026-01-15,'=Bill,10.00,,90.00,,january.pdf\r\n" +
        "2026-03-15,'=Bill,20.00,,70.00,,march.pdf\r\n",
    );
    const files = toWorkbook(joined);
    const book = openWorkbook((path) => files[path] ?? null);
    expect(book.sheets.map((sheet) => sheet.name)).toEqual(["Transactions", "Summary"]);
    const rows = readSheet(book, 0).rows.map((row) => row.cells.map((cell) => cell.value));
    expect(rows[1]).toEqual([46037, "=Bill", 10, 90, "january.pdf"]);
  });
});
