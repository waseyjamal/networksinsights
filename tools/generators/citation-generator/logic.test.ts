import { describe, expect, it } from "vitest";
import {
  cite,
  cleanIsbn,
  EMPTY_SOURCE,
  fromCrossref,
  fromOpenLibrary,
  listHtml,
  listRtf,
  listText,
  makeList,
  plainText,
  queryUrl,
  readQuery,
  type Source,
  type Span,
  STYLES,
  type Style,
  sentenceCase,
  withoutComma,
} from "./logic";
import {
  cleanDoi,
  curl,
  editionOf,
  initials,
  pageRange,
  readNames,
  shortTitle,
  titleCase,
} from "./source";
import { mlaPublisher } from "./styles";

const source = (fields: Partial<Source>): Source => ({ ...EMPTY_SOURCE, ...fields });
/** Italics as underscores, as the guides below are quoted. */
const marked = (spans: readonly Span[]) =>
  spans.map(({ text, italic }) => (italic ? `_${text}_` : text)).join("");
const reference = (fields: Partial<Source>, style: Style) =>
  marked(cite(source(fields), style).reference);
const inText = (fields: Partial<Source>, style: Style) =>
  cite(source(fields), style).inText.map(({ spans }) => marked(spans));

// The expected references marked with a guide are quoted from it (ADR 0093 names the pages).

describe("APA 7", () => {
  it("writes a journal article (Victoria University)", () => {
    const article = {
      type: "article",
      authors: "Aspy, Denholm J.\nProeve, Michael",
      year: "2017",
      title:
        "Mindfulness and loving-kindness meditation: Effects on connectedness to humanity and to the natural world",
      container: "Psychological Reports",
      volume: "120",
      issue: "1",
      pages: "102-117",
      doi: "10.1177/0033294116685867",
    } as const;
    expect(reference(article, "apa")).toBe(
      "Aspy, D. J., & Proeve, M. (2017). Mindfulness and loving-kindness meditation: Effects on connectedness to humanity and to the natural world. _Psychological Reports_, _120_(1), 102–117. https://doi.org/10.1177/0033294116685867",
    );
    expect(inText({ ...article, cited: "110" }, "apa")).toEqual([
      "(Aspy & Proeve, 2017, p. 110)",
      "Aspy and Proeve (2017) … (p. 110)",
    ]);
  });

  it("writes a book with an edition, a thesis, a report and a video (Victoria University)", () => {
    expect(
      reference(
        {
          authors: "Moran, Aidan\nToner, John",
          year: "2017",
          title: "A critical introduction to sport psychology",
          edition: "3",
          publisher: "Routledge",
        },
        "apa",
      ),
    ).toBe(
      "Moran, A., & Toner, J. (2017). _A critical introduction to sport psychology_ (3rd ed.). Routledge.",
    );
    expect(
      reference(
        {
          type: "thesis",
          authors: "Mosek, E.",
          year: "2017",
          title: "Team flow: The missing piece in performance",
          publisher: "Victoria University",
          container: "Victoria University Research Repository",
          url: "http://vuir.vu.edu.au/35038/",
        },
        "apa",
      ),
    ).toBe(
      "Mosek, E. (2017). _Team flow: The missing piece in performance_ [Doctoral dissertation, Victoria University]. Victoria University Research Repository. http://vuir.vu.edu.au/35038/",
    );
    expect(
      reference(
        {
          type: "report",
          authors: "Australian Bureau of Statistics",
          year: "2017",
          title: "Childhood education and care",
          number: "No. 4402.0",
          publisher: "Australian Bureau of Statistics",
          url: "https://www.abs.gov.au/x",
        },
        "apa",
      ),
    ).toBe(
      "Australian Bureau of Statistics. (2017). _Childhood education and care_ (No. 4402.0). https://www.abs.gov.au/x",
    );
    expect(
      reference(
        {
          type: "video",
          authors: "Autism Spectrum Australia",
          year: "2022",
          month: "8",
          day: "22",
          title: "Meet Seham. Speech pathologist at Aspect Macarthur school",
          container: "YouTube",
          url: "https://youtu.be/tqVI4TCKyfY",
        },
        "apa",
      ),
    ).toBe(
      "Autism Spectrum Australia. (2022, August 22). _Meet Seham. Speech pathologist at Aspect Macarthur school_ [Video]. YouTube. https://youtu.be/tqVI4TCKyfY",
    );
  });

  it("puts the title first when nobody is named, and n.d. when no year is", () => {
    const page = {
      type: "website",
      title: "Researchers replicate famous marshmallow test, make new observations",
      container: "Medical Xpress",
      year: "2018",
      month: "5",
      day: "25",
    } as const;
    expect(reference(page, "apa")).toBe(
      "_Researchers replicate famous marshmallow test, make new observations_. (2018, May 25). Medical Xpress.",
    );
    expect(inText(page, "apa")[0]).toBe("(_Researchers Replicate Famous Marshmallow_, 2018)");
    expect(
      reference(
        {
          type: "website",
          authors: "Australian Bureau of Statistics",
          title: "Population clock",
          accessed: "2020-01-22",
          url: "https://www.abs.gov.au/clock",
        },
        "apa",
      ),
    ).toBe(
      "Australian Bureau of Statistics. (n.d.). _Population clock_. Retrieved January 22, 2020, from https://www.abs.gov.au/clock",
    );
  });

  it("writes a chapter with its editors, and an edited book", () => {
    expect(
      reference(
        {
          type: "chapter",
          authors: "Beecher, H. K.",
          editors: "Kuhse, H.\nSchuklenk, U.\nSinger, P.",
          year: "2016",
          title: "Ethics and clinical research",
          container: "Bioethics: An anthology",
          edition: "3rd",
          pages: "451-458",
          publisher: "Blackwell",
        },
        "apa",
      ),
    ).toBe(
      "Beecher, H. K. (2016). Ethics and clinical research. In H. Kuhse, U. Schuklenk, & P. Singer (Eds.), _Bioethics: An anthology_ (3rd ed., pp. 451–458). Blackwell.",
    );
    expect(
      reference(
        { editors: "Perry, S. M.", year: "2018", title: "Data sets", publisher: "IGI Global" },
        "apa",
      ),
    ).toBe("Perry, S. M. (Ed.). (2018). _Data sets_. IGI Global.");
  });

  it("lists up to 20 authors, then 19 and the last", () => {
    const people = (count: number) =>
      Array.from({ length: count }, (_, index) => `N${index + 1}, A.`).join("\n");
    expect(reference({ authors: people(20), title: "T" }, "apa")).toContain("N19, A., & N20, A. (");
    expect(reference({ authors: people(21), title: "T" }, "apa")).toContain(
      "N19, A., . . . N21, A. (",
    );
    expect(inText({ authors: people(3), year: "2020", title: "T" }, "apa")).toEqual([
      "(N1 et al., 2020)",
      "N1 et al. (2020)",
    ]);
  });
});

describe("MLA 9", () => {
  it("writes an article, a chapter and a book of three authors (Monmouth University)", () => {
    expect(
      reference(
        {
          type: "article",
          authors: "Goldsmith, Meredith",
          title: "White Skin, White Mask: Passing, Posing, and Performing in The Great Gatsby",
          container: "MFS Modern Fiction Studies",
          volume: "49",
          issue: "3",
          year: "2003",
          pages: "443-468",
        },
        "mla",
      ),
    ).toBe(
      "Goldsmith, Meredith. “White Skin, White Mask: Passing, Posing, and Performing in The Great Gatsby.” _MFS Modern Fiction Studies_, vol. 49, no. 3, 2003, pp. 443–68.",
    );
    expect(
      reference(
        {
          type: "chapter",
          authors: "Hurt, James\nWilkie, Brian",
          editors: "Jewell, Leah",
          title: "Volume 1: the ancient world through the Renaissance",
          container: "Literature of the Western World",
          edition: "5",
          publisher: "Prentice-Hall",
          year: "2001",
          pages: "24-29",
        },
        "mla",
      ),
    ).toBe(
      "Hurt, James, and Brian Wilkie. “Volume 1: The Ancient World through the Renaissance.” _Literature of the Western World_, edited by Leah Jewell, 5th ed., Prentice-Hall, 2001, pp. 24–29.",
    );
    const book = {
      authors: "Wysocki, Anne Frances\nJohnson-Eilola, Johndan\nSelfe, Cynthia L.",
      title: "Writing new media: theory and applications for expanding the teaching of composition",
      publisher: "Utah State University Press",
      year: "2004",
      cited: "12",
    };
    expect(reference(book, "mla")).toBe(
      "Wysocki, Anne Frances, et al. _Writing New Media: Theory and Applications for Expanding the Teaching of Composition_. Utah State UP, 2004.",
    );
    expect(inText(book, "mla")).toEqual(["(Wysocki et al. 12)", "Wysocki et al. … (12)"]);
  });

  it("writes a video, a web page and a news story (Monmouth University)", () => {
    expect(
      reference(
        {
          type: "video",
          authors: "cromulantman",
          title: "Ukulele Weeps by Jake Shimabukuro",
          container: "YouTube",
          year: "2006",
          month: "4",
          day: "22",
          url: "https://www.youtube.com/watch?v=puSkP3uym5k",
        },
        "mla",
      ),
    ).toBe(
      "“Ukulele Weeps by Jake Shimabukuro.” _YouTube_, uploaded by cromulantman, 22 Apr. 2006, https://www.youtube.com/watch?v=puSkP3uym5k.",
    );
    expect(
      reference(
        {
          type: "news",
          authors: "Norris, Floyd",
          title: "Are 20 Years of Market Joy About to End?",
          container: "The New York Times",
          year: "1994",
          month: "11",
          day: "27",
          pages: "F1",
        },
        "mla",
      ),
    ).toBe(
      "Norris, Floyd. “Are 20 Years of Market Joy About to End?” _The New York Times_, 27 Nov. 1994, F1.",
    );
    expect(
      reference(
        {
          type: "website",
          title: "Office hours",
          container: "City Library",
          url: "https://example.org/hours",
          accessed: "2026-12-24",
        },
        "mla",
      ),
    ).toBe("“Office Hours.” _City Library_, https://example.org/hours. Accessed 24 Dec. 2026.");
  });

  it("writes a thesis, and leaves out an author who is the publisher", () => {
    expect(
      reference(
        {
          type: "thesis",
          authors: "Njus, Jesse",
          title: "Performing the Passion: A Study on the Nature of Medieval Acting",
          publisher: "Northwestern University",
          year: "2010",
        },
        "mla",
      ),
    ).toBe(
      "Njus, Jesse. _Performing the Passion: A Study on the Nature of Medieval Acting_. 2010. Northwestern University, PhD dissertation.",
    );
    const report = {
      type: "report",
      authors: "World Bank",
      publisher: "World Bank",
      title: "World development report",
      year: "2024",
    } as const;
    expect(reference(report, "mla")).toBe("_World Development Report_. World Bank, 2024.");
    expect(inText(report, "mla")[0]).toBe("(_World Development Report_)");
  });

  it("shortens publishers", () => {
    expect(mlaPublisher("Oxford University Press")).toBe("Oxford UP");
    expect(mlaPublisher("University of Chicago Press")).toBe("U of Chicago P");
    expect(mlaPublisher("Penguin Books India Pvt. Ltd.")).toBe("Penguin Books India");
  });
});

describe("Harvard, Cite Them Right", () => {
  it("writes a journal article (Robert Gordon University)", () => {
    const article = {
      type: "article",
      authors: "Yang, C.",
      year: "2023",
      title: "Changing mindsets to create a new mental health nursing landscape",
      container: "Journal of Nursing",
      volume: "70",
      issue: "4",
      pages: "4-6",
    } as const;
    expect(reference(article, "harvard")).toBe(
      "Yang, C. (2023) ‘Changing mindsets to create a new mental health nursing landscape’, _Journal of Nursing_, 70(4), pp. 4–6.",
    );
  });

  it("has no place of publication (Queen Margaret University), unless one is typed", () => {
    const book = {
      authors: "Hill, Fiona",
      year: "2023",
      title: "There's nothing for you here: finding opportunity in the twenty-first century",
      publisher: "Mariner Books",
      cited: "26",
    };
    expect(reference(book, "harvard")).toBe(
      "Hill, F. (2023) _There’s nothing for you here: finding opportunity in the twenty-first century_. Mariner Books.",
    );
    expect(reference({ ...book, place: "Boston" }, "harvard")).toContain(
      "_. Boston: Mariner Books.",
    );
    expect(inText(book, "harvard")).toEqual(["(Hill, 2023, p. 26)", "Hill (2023, p. 26)"]);
  });

  it("writes a web page (Robert Gordon University) and a numbered report (Dundee)", () => {
    expect(
      reference(
        {
          type: "website",
          authors: "NHS Inform",
          year: "2022",
          title: "Covid status: common questions",
          url: "https://www.nhsinform.scot/questions/",
          accessed: "2023-04-05",
        },
        "harvard",
      ),
    ).toBe(
      "NHS Inform (2022) _Covid status: common questions_. Available at: https://www.nhsinform.scot/questions/ (Accessed: 5 April 2023).",
    );
    expect(
      reference(
        {
          type: "report",
          authors: "NICE",
          year: "2024",
          title: "Twin and triplet pregnancy",
          number: "NG137",
          url: "https://www.nice.org.uk/guidance/ng137",
          accessed: "2024-05-18",
        },
        "harvard",
      ),
    ).toBe(
      "NICE (2024) _Twin and triplet pregnancy_. NG137. Available at: https://www.nice.org.uk/guidance/ng137 (Accessed: 18 May 2024).",
    );
  });

  it("uses an italic et al. from four authors on", () => {
    const people = "Kotler, P.\nKeller, K.\nBrady, M.\nGoodman, M.";
    expect(reference({ authors: people, year: "2016", title: "Marketing" }, "harvard")).toBe(
      "Kotler, P. _et al._ (2016) _Marketing_.",
    );
    expect(inText({ authors: people, year: "2016", title: "Marketing" }, "harvard")[0]).toBe(
      "(Kotler _et al._, 2016)",
    );
    expect(inText({ authors: "A, B.\nC, D.\nE, F.", year: "2016", title: "M" }, "harvard")[0]).toBe(
      "(A, C and E, 2016)",
    );
  });

  it("writes a chapter and a thesis with no date", () => {
    expect(
      reference(
        {
          type: "chapter",
          authors: "Partridge, H.",
          editors: "Lipu, S.\nWilliamson, K.",
          year: "2007",
          title: "Evidence-based practice",
          container: "Exploring methods",
          pages: "149-170",
          publisher: "CIS",
        },
        "harvard",
      ),
    ).toBe(
      "Partridge, H. (2007) ‘Evidence-based practice’, in S. Lipu and K. Williamson (eds) _Exploring methods_. CIS, pp. 149–170.",
    );
    expect(
      reference(
        {
          type: "thesis",
          thesis: "masters",
          authors: "Rao, A.",
          title: "Rivers",
          publisher: "Delhi University",
        },
        "harvard",
      ),
    ).toBe("Rao, A. (no date) _Rivers_. Master’s thesis. Delhi University.");
  });
});

describe("Chicago 18", () => {
  const book = {
    authors: "Boxer, Marilyn J.\nQuataert, Jean H.",
    title: "Connecting spheres: European women in a globalizing world, 1500 to the present",
    edition: "2",
    publisher: "Oxford University Press",
    year: "2000",
    cited: "69",
  };

  it("writes a book by date (Douglas College)", () => {
    expect(reference(book, "chicagoDate")).toBe(
      "Boxer, Marilyn J., and Jean H. Quataert. 2000. _Connecting Spheres: European Women in a Globalizing World, 1500 to the Present_. 2nd ed. Oxford University Press.",
    );
    expect(inText(book, "chicagoDate")).toEqual([
      "(Boxer and Quataert 2000, 69)",
      "Boxer and Quataert (2000, 69)",
    ]);
  });

  it("writes a book in notes and bibliography (Trinity University)", () => {
    const three = {
      authors: "Patten, Michael A.\nMcCaskie, Guy\nUnitt, Philip",
      title: "Birds of the Salton Sea: Status, Biogeography, and Ecology",
      publisher: "University of California Press",
      year: "2003",
      cited: "37",
    };
    expect(reference(three, "chicagoNotes")).toBe(
      "Patten, Michael A., Guy McCaskie, and Philip Unitt. _Birds of the Salton Sea: Status, Biogeography, and Ecology_. University of California Press, 2003.",
    );
    // From three authors on a note names the first; the 18th edition's own rule.
    expect(inText(three, "chicagoNotes")).toEqual([
      "Michael A. Patten et al., _Birds of the Salton Sea: Status, Biogeography, and Ecology_ (University of California Press, 2003), 37.",
      "Patten et al., _Birds of the Salton Sea_, 37.",
    ]);
  });

  it("writes a journal article both ways (Trinity University)", () => {
    const article = {
      type: "article",
      authors: "Haraway, Donna J.",
      title: "A game of cat's cradle: science studies, feminist theory, cultural studies",
      container: "Configurations",
      volume: "2",
      issue: "1",
      year: "1994",
      pages: "59-71",
      cited: "64",
    } as const;
    const title = "“A Game of Cat’s Cradle: Science Studies, Feminist Theory, Cultural Studies";
    expect(reference(article, "chicagoDate")).toBe(
      `Haraway, Donna J. 1994. ${title}.” _Configurations_ 2 (1): 59–71.`,
    );
    expect(reference(article, "chicagoNotes")).toBe(
      `Haraway, Donna J. ${title}.” _Configurations_ 2, no. 1 (1994): 59–71.`,
    );
    expect(inText(article, "chicagoNotes")).toEqual([
      `Donna J. Haraway, ${title},” _Configurations_ 2, no. 1 (1994): 64.`,
      "Haraway, “A Game of Cat’s Cradle,” 64.",
    ]);
  });

  it("writes a chapter (Trinity University), a web page (Douglas College) and a thesis", () => {
    const chapter = {
      type: "chapter",
      authors: "Wells, Ida B.",
      editors: "Logan, Shirley Wilson",
      title: "Lynch Law in All Its Phases",
      container: "With Pen and Voice",
      publisher: "Southern Illinois University Press",
      year: "1995",
      cited: "82",
    } as const;
    expect(reference(chapter, "chicagoDate")).toBe(
      "Wells, Ida B. 1995. “Lynch Law in All Its Phases.” In _With Pen and Voice_, edited by Shirley Wilson Logan. Southern Illinois University Press.",
    );
    expect(inText(chapter, "chicagoNotes")[0]).toBe(
      "Ida B. Wells, “Lynch Law in All Its Phases,” in _With Pen and Voice_, ed. Shirley Wilson Logan (Southern Illinois University Press, 1995), 82.",
    );
    const page = {
      type: "website",
      authors: "Ministry for Primary Industries",
      title: "Rural communities",
      url: "http://www.mpi.govt.nz/rural",
      accessed: "2016-05-01",
    } as const;
    expect(reference(page, "chicagoDate")).toBe(
      "Ministry for Primary Industries. n.d. “Rural Communities.” Accessed May 1, 2016. http://www.mpi.govt.nz/rural.",
    );
    expect(inText(page, "chicagoDate")[0]).toBe("(Ministry for Primary Industries, n.d.)");
    const thesis = {
      type: "thesis",
      authors: "Rutz, Cynthia Lillian",
      title: "King Lear and its folktale analogues",
      publisher: "University of Chicago",
      year: "2013",
      cited: "99-100",
    } as const;
    expect(reference(thesis, "chicagoDate")).toBe(
      "Rutz, Cynthia Lillian. 2013. “King Lear and Its Folktale Analogues.” PhD diss., University of Chicago.",
    );
    expect(inText(thesis, "chicagoNotes")[0]).toBe(
      "Cynthia Lillian Rutz, “King Lear and Its Folktale Analogues” (PhD diss., University of Chicago, 2013), 99–100.",
    );
  });

  it("writes a newspaper story and lists seven authors as three", () => {
    const news = {
      type: "news",
      authors: "Mapes, Lynda V.",
      title: "Unearthing Tse-whit-zen",
      container: "Seattle Times",
      year: "2005",
      month: "5",
      day: "25",
    } as const;
    expect(reference(news, "chicagoDate")).toBe(
      "Mapes, Lynda V. 2005. “Unearthing Tse-Whit-Zen.” _Seattle Times_, May 25.",
    );
    expect(reference(news, "chicagoNotes")).toBe(
      "Mapes, Lynda V. “Unearthing Tse-Whit-Zen.” _Seattle Times_, May 25, 2005.",
    );
    const people = (count: number) =>
      Array.from({ length: count }, (_, at) => `F${at + 1}, G${at + 1}`).join("\n");
    expect(reference({ authors: people(7), title: "T", year: "2020" }, "chicagoDate")).toMatch(
      /^F1, G1, G2 F2, G3 F3, et al\. 2020\./,
    );
    expect(reference({ authors: people(6), title: "T", year: "2020" }, "chicagoDate")).toMatch(
      /G5 F5, and G6 F6\. 2020\./,
    );
  });
});

describe("every style, every kind of source", () => {
  const types = [
    "book",
    "chapter",
    "article",
    "website",
    "news",
    "report",
    "thesis",
    "video",
  ] as const;
  const full = source({
    authors: "Smith, John\nJones, Ann",
    editors: "Lee, Kim",
    title: "Does it work?",
    container: "The Place",
    publisher: "Good Press",
    year: "2020",
    month: "5",
    day: "2",
    edition: "2",
    volume: "3",
    issue: "4",
    pages: "5-9",
    number: "7",
    url: "https://example.org/a",
    accessed: "2026-01-02",
    cited: "6",
  });

  it("never doubles a mark, leaves a hole or prints an empty bracket, with much or little filled in", () => {
    const thin = source({ title: "Only a title" });
    for (const style of STYLES)
      for (const type of types)
        for (const base of [
          full,
          thin,
          { ...full, authors: "" },
          { ...full, container: "", publisher: "" },
        ]) {
          const { reference: spans, inText: ways } = cite({ ...base, type }, style);
          for (const text of [spans, ...ways.map((way) => way.spans)].map(plainText)) {
            const seen = `${style} ${type}: ${text}`;
            expect(seen).not.toMatch(/ {2}|\(\)|\?\.|\.\.(?!\.)|,,|, \.|\( | \)| ,|undefined/);
            expect(text.trim()).toBe(text);
          }
        }
  });
});

describe("a value left over from another kind of source", () => {
  it("never shows", () => {
    const left = { title: "T", volume: "3", issue: "4", pages: "9", number: "77", container: "C" };
    for (const style of STYLES)
      expect(
        reference({ ...left, type: "book", month: "5", day: "2", year: "2020" }, style),
      ).not.toMatch(/3|4|9|77|C|May/);
  });

  it("does not hide a report's own number", () => {
    const report = {
      type: "report",
      authors: "A, B.",
      title: "Rivers: a study",
      number: "7",
      year: "2020",
    } as const;
    expect(STYLES.map((style) => reference(report, style))).toEqual([
      "A, B. (2020). _Rivers: A study_ (Report No. 7).",
      "A, B. _Rivers: A Study_. Report no. 7, 2020.",
      "A, B. (2020) _Rivers: a study_. Report no. 7.",
      "A, B. 2020. _Rivers: A Study_. Report no. 7.",
      "A, B. _Rivers: A Study_. Report no. 7. 2020.",
    ]);
  });
});

describe("the list", () => {
  const entry = (id: number, fields: Partial<Source>) => ({ id, source: source(fields) });
  const list = [
    entry(1, { authors: "Smith, John", year: "2020", title: "Zebras" }),
    entry(2, { title: "The apple tree", year: "2019" }),
    entry(3, { authors: "Smith, John", year: "2020", title: "Ants" }),
    entry(4, { authors: "Åberg, Eva", year: "2021", title: "Lakes" }),
  ];

  it("is sorted by author and title, with letters for the same author and year", () => {
    const made = makeList(list, "apa");
    expect(made.map(({ id }) => id)).toEqual([4, 2, 3, 1]);
    expect(plainText(made[2]?.citation.reference ?? [])).toBe("Smith, J. (2020a). Ants.");
    expect(plainText(made[3]?.citation.inText[0]?.spans ?? [])).toBe("(Smith, 2020b)");
  });

  it("writes a repeated author as three hyphens in MLA", () => {
    expect(listText(makeList(list, "mla"))).toBe(
      "Åberg, Eva. Lakes. 2021.\nThe Apple Tree. 2019.\nSmith, John. Ants. 2020.\n---. Zebras. 2020.",
    );
  });

  it("goes to the clipboard with its italics and nothing that could run", () => {
    const html = listHtml(makeList([entry(1, { title: "<img src=x> & co", year: "2020" })], "apa"));
    expect(html).toBe(
      '<p style="margin-left:0.5in;text-indent:-0.5in"><i>&lt;img src=x&gt; &amp; co</i>. (2020).</p>',
    );
  });

  it("goes into a Word file, every letter kept", () => {
    const rtf = listRtf(makeList([entry(1, { authors: "देव, अ", title: "{a\\b}" })], "apa"), "apa");
    expect(rtf.startsWith("{\\rtf1\\ansi")).toBe(true);
    expect(rtf).toContain("{\\b References}");
    expect(rtf).toContain("\\u2342?\\u2375?\\u2357?, \\u2309?.");
    expect(rtf).toContain("{\\i \\{a\\\\b\\}}");
    expect((rtf.match(/(?<!\\)\{/g) ?? []).length).toBe((rtf.match(/(?<!\\)\}/g) ?? []).length);
  });
});

describe("looking a source up", () => {
  it("tells a DOI from an ISBN, and checks an ISBN's last digit", () => {
    expect(readQuery("https://doi.org/10.1038/nature12373.")).toEqual({
      kind: "doi",
      value: "10.1038/nature12373",
    });
    expect(readQuery("ISBN 978-0-14-032872-1")).toEqual({ kind: "isbn", value: "9780140328721" });
    expect(cleanIsbn("0-8044-2957-X")).toBe("080442957X");
    expect(cleanIsbn("9780140328722")).toBe("");
    expect(readQuery("a good book")).toBeNull();
    expect(cleanDoi("(10.1016/S0140-6736(05)66987-7)")).toBe("10.1016/S0140-6736(05)66987-7");
  });

  it("asks the one service with the number alone", () => {
    expect(queryUrl({ kind: "doi", value: "10.1/a?b=c&d" })).toBe(
      "https://api.crossref.org/works/10.1%2Fa%3Fb%3Dc%26d",
    );
    expect(queryUrl({ kind: "isbn", value: "9780140328721" })).toBe(
      "https://openlibrary.org/api/books?bibkeys=ISBN:9780140328721&format=json&jscmd=data",
    );
  });

  it("reads Crossref's answer", () => {
    const answer = {
      message: {
        type: "journal-article",
        title: ["Nanometre-scale <i>thermometry</i> in a living cell &amp; more"],
        subtitle: [],
        "container-title": ["Nature"],
        publisher: "Springer",
        page: "54-58",
        volume: "500",
        issue: "7460",
        issued: { "date-parts": [[2013, 7, 31]] },
        author: [{ given: "G.", family: "Kucsko" }, { name: "Group A, B" }],
      },
    };
    const found = fromCrossref(answer, "10.1038/nature12373");
    expect(found).toMatchObject({
      type: "article",
      authors: 'Kucsko, G.\n"Group A, B"',
      title: "Nanometre-scale thermometry in a living cell & more",
      publisher: "",
      year: "2013",
    });
    expect(plainText(cite(found ?? EMPTY_SOURCE, "apa").reference)).toBe(
      "Kucsko, G., & Group A, B. (2013). Nanometre-scale thermometry in a living cell & more. Nature, 500(7460), 54–58. https://doi.org/10.1038/nature12373",
    );
    expect(fromCrossref({ message: "no" }, "10.1/x")).toBeNull();
    expect(fromCrossref({ message: { issued: { "date-parts": [[null]] } } }, "10.1/x")?.year).toBe(
      "",
    );
  });

  it("reads Open Library's answer, and its empty one", () => {
    const answer = {
      "ISBN:9780140328721": {
        title: "Fantastic Mr. Fox",
        authors: [{ name: "Roald Dahl" }, { name: "Ludwig van Beethoven" }],
        publishers: [{ name: "Puffin" }],
        publish_date: "October 1, 1988",
      },
    };
    expect(fromOpenLibrary(answer, "9780140328721")).toMatchObject({
      type: "book",
      authors: "Dahl, Roald\nvan Beethoven, Ludwig",
      publisher: "Puffin",
      year: "1988",
    });
    expect(fromOpenLibrary({}, "9780140328721")).toBeNull();
  });

  it("survives an answer of the wrong shape", () => {
    for (const bad of [null, "text", 5, [], {}, { message: null }, { message: [] }])
      expect(fromCrossref(bad, "10.1/x")).toBeNull();
    const odd = {
      type: 5,
      title: "text",
      author: [null, 5, {}, { family: 7 }],
      issued: { "date-parts": 5 },
      page: {},
    };
    expect(fromCrossref({ message: odd }, "10.1/x")).toEqual({
      ...EMPTY_SOURCE,
      type: "article",
      doi: "10.1/x",
    });
    for (const bad of [null, [], { "ISBN:1": null }, { "ISBN:1": { title: 5 } }])
      expect(fromOpenLibrary(bad, "1")).toBeNull();
    expect(
      fromOpenLibrary({ "ISBN:1": { title: "T", authors: "x", publish_date: 1988 } }, "1"),
    ).toEqual({
      ...EMPTY_SOURCE,
      title: "T",
    });
  });
});

describe("the small pieces", () => {
  it("reads names one per line", () => {
    expect(readNames('Smith,  John \n\nWorld Bank\n"Dept. of Health, NSW"')).toEqual([
      { family: "Smith", given: "John" },
      { family: "World Bank", given: "" },
      { family: "Dept. of Health, NSW", given: "" },
    ]);
    expect(initials("John Ronald", true)).toBe("J. R.");
    expect(initials("J.R.", false)).toBe("J.R.");
    expect(initials("Jean-Paul", true)).toBe("J.-P.");
    expect(withoutComma("John Smith\nWorld Bank\nAnn B. Lee\nSmith, Jo")).toEqual([
      "John Smith",
      "Ann B. Lee",
    ]);
  });

  it("changes the case of a title", () => {
    expect(titleCase("life between the rivers: an iPhone story of", "mla")).toBe(
      "Life between the Rivers: An iPhone Story Of",
    );
    expect(titleCase("life between the rivers", "chicago")).toBe("Life Between the Rivers");
    expect(sentenceCase("The Great DNA Race: A Story")).toBe("The great DNA race: A story");
    expect(sentenceCase("THE GREAT RACE")).toBe("The great race");
    expect(shortTitle("A history of the people of the hills")).toBe("A history");
    expect(curl(`"It's" a 'test'`)).toBe("“It’s” a ‘test’");
  });

  it("writes editions and page ranges", () => {
    expect(["2", "2nd edition", "1", "11", "Revised", "Kindle ed."].map(editionOf)).toEqual([
      "2nd",
      "2nd",
      "",
      "11th",
      "Rev.",
      "Kindle",
    ]);
    expect(["443-468", "95-106", "103-104"].map((pages) => pageRange(pages, "mla"))).toEqual([
      "443–68",
      "95–106",
      "103–04",
    ]);
    expect(
      ["100-104", "101-108", "321-328", "498-532"].map((pages) => pageRange(pages, "chicago")),
    ).toEqual(["100–104", "101–8", "321–28", "498–532"]);
    expect(pageRange("pp. 54 - 58", "full")).toBe("54–58");
  });
});
