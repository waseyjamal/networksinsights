import { describe, expect, it } from "vitest";
import {
  advertWords,
  checkFile,
  contactIn,
  findingsOf,
  matchWords,
  type PdfPage,
  phoneIn,
  type Reading,
  readDocx,
  readPdf,
  sectionOf,
  shownText,
  stemOf,
  type TextPiece,
  textName,
  wordList,
} from "./logic";

const font = { name: "", bold: false, italic: false, serif: false, mono: false };
/** A piece of 10-point text, about 5 points a letter. */
const piece = (text: string, x: number, y: number): TextPiece => ({
  text,
  x,
  y,
  width: text.length * 5,
  size: 10,
  font,
});
const page = (pieces: TextPiece[], pictures = 0): PdfPage => ({ width: 600, pieces, pictures });

const BASE: Reading = {
  file: "pdf",
  pages: 1,
  lines: [
    "Asha Verma",
    "asha.verma@example.com | +91 98765 43210",
    "Work Experience",
    "Analyst, 2019 - 2023",
    "Education",
    "Skills",
    "Python, SQL",
  ],
  across: null,
  empty: [],
  columns: [],
  tables: 0,
  boxes: [],
  margins: [],
  pictures: 0,
};
const ids = (change: Partial<Reading>) =>
  findingsOf({ ...BASE, ...change }).map(({ tone, id }) => `${tone}:${id}`);

describe("reading a PDF", () => {
  it("joins the pieces of a line with a space only where there is a gap", () => {
    const { lines } = readPdf([
      page([piece("Work", 50, 100), piece("ing", 70, 100), piece("2019", 400, 100)]),
    ]);
    expect(lines).toEqual(["Working 2019"]);
  });

  it("reads two columns one after the other, and straight across as a second text", () => {
    const left = [
      "Skills and tools I use",
      "Python for my reports",
      "Excel for the budgets",
      "SQL for all the data",
    ];
    const right = [
      "Work experience in Delhi",
      "Senior analyst at Acme",
      "Led a team of twelve",
      "Cut costs by a tenth.",
    ];
    const pieces = left.flatMap((text, row) => [
      piece(text, 50, 100 + row * 20),
      piece(right[row] ?? "", 330, 100 + row * 20),
    ]);
    const reading = readPdf([page(pieces), page([])]);
    expect(reading.lines).toEqual([...left, ...right]);
    expect(reading.across?.[1]).toBe("Python for my reports Senior analyst at Acme");
    expect(reading).toMatchObject({ pages: 2, columns: [1], empty: [2] });
  });

  it("has no second text without columns", () => {
    expect(readPdf([page([piece("One line", 50, 100)], 2)])).toMatchObject({
      across: null,
      columns: [],
      pictures: 2,
    });
  });
});

describe("reading a Word file", () => {
  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
  const R = 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
  const MC = 'xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"';
  const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const PKG = 'xmlns="http://schemas.openxmlformats.org/package/2006/relationships"';
  const p = (text: string) => `<w:p><w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;
  const box = (text: string) =>
    `<w:p><w:r><mc:AlternateContent><mc:Choice Requires="wps"><w:drawing><w:txbxContent>${p(text)}</w:txbxContent></w:drawing></mc:Choice><mc:Fallback><w:pict><w:txbxContent>${p(text)}</w:txbxContent></w:pict></mc:Fallback></mc:AlternateContent></w:r></w:p>`;
  const read = (body: string, sectPr = "") => {
    const files: Record<string, string> = {
      "_rels/.rels": `<Relationships ${PKG}><Relationship Id="r1" Type="${REL}/officeDocument" Target="word/document.xml"/></Relationships>`,
      "word/_rels/document.xml.rels": `<Relationships ${PKG}><Relationship Id="h" Type="${REL}/header" Target="header1.xml"/></Relationships>`,
      "word/header1.xml": `<w:hdr ${W}>${p("asha@example.com")}</w:hdr>`,
      "word/document.xml": `<w:document ${W} ${R} ${MC}><w:body>${body}<w:sectPr>${sectPr}</w:sectPr></w:body></w:document>`,
    };
    const result = readDocx((path) => files[path] ?? null, "word/document.xml");
    if (!result.ok) throw new Error(result.problem);
    return result.reading;
  };

  it("takes the body's lines, a table's cells in turn, and counts tables", () => {
    const table = `<w:tbl><w:tr><w:tc>${p("2019")}</w:tc><w:tc>${p("Analyst")}${p("Acme")}</w:tc></w:tr></w:tbl>`;
    expect(read(`${p("Asha  Verma")}${table}${p("Skills")}`)).toMatchObject({
      lines: ["Asha Verma", "2019", "Analyst", "Acme", "Skills"],
      tables: 1,
      boxes: [],
      margins: [],
      columns: [],
    });
  });

  it("keeps headers and text boxes apart, and reads each box once", () => {
    const reading = read(
      `${p("Asha Verma")}${box("Python and SQL")}`,
      '<w:headerReference w:type="default" r:id="h"/><w:cols w:num="2"/>',
    );
    expect(reading).toMatchObject({
      lines: ["Asha Verma"],
      boxes: ["Python and SQL"],
      margins: ["asha@example.com"],
      columns: [1],
    });
  });

  it("says what is wrong with a file that is not a document", () => {
    expect(readDocx(() => null, "word/document.xml")).toEqual({ ok: false, problem: "notWord" });
  });
});

describe("contact details", () => {
  it("knows phone numbers from dates and years", () => {
    expect(
      [
        "+91 98765 43210",
        "(555) 010-1234",
        "Tel: 020 7946 0958",
        "2018 - 2020",
        "2018 2019 2020",
        "05 2019 - 07 2021",
        "12-10-2020",
        "01.02.2019 – 03.04.2021",
        "Raised 1200 units",
      ].map(phoneIn),
    ).toEqual(["+91 98765 43210", "(555) 010-1234", "020 7946 0958", "", "", "", "", "", ""]);
    expect(contactIn(["Mail: a.b@mail.example.co.in, call 9876543210"])).toEqual({
      email: "a.b@mail.example.co.in",
      phone: "9876543210",
    });
  });
});

describe("headings", () => {
  it("knows the usual ones and leaves sentences alone", () => {
    for (const line of [
      "Work Experience",
      "PROFESSIONAL EXPERIENCE:",
      "Employment History",
      "Internships",
      "Career History",
    ])
      expect([line, sectionOf(line)]).toEqual([line, "experience"]);
    for (const line of [
      "Education",
      "Academic Qualifications",
      "EDUCATION & TRAINING",
      "Educational Background",
    ])
      expect([line, sectionOf(line)]).toEqual([line, "education"]);
    for (const line of [
      "Skills",
      "• Technical Skills",
      "Core Competencies",
      "Skills: Python, SQL",
      "Tools and Technologies",
    ])
      expect([line, sectionOf(line)]).toEqual([line, "skills"]);
    for (const line of [
      "I have ten years of experience in sales and finance",
      "E D U C A T I O N",
      "Delhi",
      "",
    ])
      expect([line, sectionOf(line)]).toEqual([line, null]);
  });
});

describe("findings", () => {
  it("has only good news for a plain resume", () => {
    expect(ids({})).toEqual(["good:contact", "good:sections"]);
    expect(findingsOf(BASE)[0]?.detail).toBe("asha.verma@example.com, +91 98765 43210");
  });

  it("says only that there is no text when there is none", () => {
    expect(ids({ lines: [], empty: [1] })).toEqual(["problem:no-text"]);
  });

  it("puts problems first, then what to check", () => {
    expect(
      ids({
        file: "docx",
        lines: ["Asha Verma", "E X P E R I E N C E", "Education", "Skills"],
        columns: [1],
        tables: 2,
        boxes: ["+91 98765 43210"],
        margins: ["asha@example.com"],
        pictures: 1,
      }),
    ).toEqual([
      "problem:spaced",
      "problem:boxes",
      "problem:email",
      "problem:phone",
      "check:columns",
      "check:tables",
      "check:margins",
      "check:headings",
      "check:pictures",
      "good:sections",
    ]);
  });

  it("says where a contact detail stands when it is outside the body", () => {
    const found = findingsOf({ ...BASE, lines: ["Asha", "Skills"], margins: ["asha@example.com"] });
    expect(found.find(({ id }) => id === "email")?.detail).toContain(
      "“asha@example.com” stands in",
    );
    expect(found.find(({ id }) => id === "phone")?.title).toBe("No phone number found");
  });

  it("tells a few icons from letters that are lost", () => {
    expect(ids({ lines: [...BASE.lines, "\uf0e0 mail"] })).toContain("check:icons");
    expect(
      ids({ lines: ["\uf041\uf042\uf043\uf044 \uf045", ...BASE.lines.slice(0, 2)] }),
    ).toContain("problem:unreadable");
    expect(shownText(["\uf0e0 mail"])).toBe("□ mail");
  });

  it("does not look for English headings in another script", () => {
    const lines = ["आशा वर्मा, दिल्ली में रहने वाली एक लेखाकार", ...BASE.lines.slice(1, 2)];
    expect(ids({ lines })).toEqual(["check:language", "good:contact"]);
  });
});

describe("a job advert", () => {
  const ADVERT = `About the role
We are looking for a Data Analyst with strong knowledge of SQL, Python and Power BI.
You will build dashboards in Power BI and share dashboards with our stakeholders.
Requirements:
- 3+ years of experience in stakeholder management
- Good knowledge of C++, Node.js and CI/CD is a plus
- Machine learning is nice to have; machine learning projects even more.`;

  it("gives its names, repeated words and phrases, and none of the usual filler", () => {
    const words = advertWords(ADVERT, 40);
    for (const wanted of [
      "Data Analyst",
      "SQL",
      "Python",
      "Power BI",
      "dashboards",
      "C++",
      "Node.js",
      "CI/CD",
    ])
      expect(words).toContain(wanted);
    expect(words.map((word) => word.toLowerCase())).toContain("machine learning");
    for (const filler of [
      "experience",
      "years",
      "knowledge",
      "good",
      "role",
      "requirements",
      "bi",
      "3",
      "machine",
    ])
      expect(words.map((word) => word.toLowerCase())).not.toContain(filler);
    expect(advertWords(ADVERT, 5)).toHaveLength(5);
    expect(advertWords("", 5)).toEqual([]);
  });

  it("finds words as written, in another form, or not at all", () => {
    const resume =
      "Managed budgets in Excel.\nWrote NodeJS services; C++ and problem solving, R&D.";
    expect(
      matchWords(
        [
          "excel",
          "management",
          "Node.js",
          "C++",
          "C#",
          "problem-solving",
          "R&D",
          "budgeting",
          "Python",
        ],
        resume,
      ),
    ).toEqual([
      { word: "excel", state: "found" },
      { word: "management", state: "form", as: "managed" },
      { word: "Node.js", state: "found" },
      { word: "C++", state: "found" },
      { word: "C#", state: "missing" },
      { word: "problem-solving", state: "found" },
      { word: "R&D", state: "found" },
      { word: "budgeting", state: "form", as: "budgets" },
      { word: "Python", state: "missing" },
    ]);
  });

  it("says the page's own example is missing", () => {
    expect(matchWords(["stakeholder management"], "I managed stakeholders in Delhi")).toEqual([
      { word: "stakeholder management", state: "missing" },
    ]);
  });

  it("takes an ending off a word without inventing one", () => {
    expect(["managed", "management", "managing", "manage"].map(stemOf)).toEqual(
      Array(4).fill("manag"),
    );
    expect(["planning", "plans", "analysis", "business", "sql"].map(stemOf)).toEqual([
      "plan",
      "plan",
      "analys",
      "business",
      "sql",
    ]);
  });
});

describe("files and lists", () => {
  it("takes PDF and .docx, and explains the rest", () => {
    const file = (name: string, type = "", size = 1000) => checkFile({ name, type, size });
    expect(file("cv.pdf")).toEqual({ ok: true, kind: "pdf" });
    expect(file("cv", "application/pdf")).toEqual({ ok: true, kind: "pdf" });
    expect(file("CV.DOCX")).toEqual({ ok: true, kind: "docx" });
    expect(file("cv.doc")).toMatchObject({
      ok: false,
      error: expect.stringContaining("save it as .docx"),
    });
    expect(file("cv.png", "image/png")).toMatchObject({ ok: false });
    expect(file("cv.pdf", "", 1e9)).toMatchObject({
      ok: false,
      error: expect.stringContaining("20 MB"),
    });
  });

  it("keeps each word once and names the text file", () => {
    expect(wordList(" SQL \n\nsql\nPower   BI")).toEqual(["SQL", "Power BI"]);
    expect(textName("My CV.v2.pdf")).toBe("My CV.v2-text.txt");
  });
});
