// The citation styles (ADR 0093): APA 7, MLA 9, Harvard as in Cite Them Right 13, and Chicago 18 in its
// two systems. Each rule was checked against published university guides to that edition, named in
// the ADR. A style takes a source and gives its reference and how to cite it in the text. Pure.

import {
  american,
  british,
  curl,
  type DateParts,
  dateOf,
  dayMonth,
  doubleQuoted,
  editionOf,
  firstLast,
  initials,
  isoDate,
  isRange,
  type Line,
  lastFirst,
  line,
  linkOf,
  listOf,
  mlaDate,
  monthDay,
  type Name,
  ownFields,
  pageRange,
  plainText,
  readNames,
  type Source,
  type Span,
  shortTitle,
  singleQuoted,
  type TitleCase,
  titleCase,
} from "./source";

export const STYLES = ["apa", "mla", "harvard", "chicagoDate", "chicagoNotes"] as const;
export type Style = (typeof STYLES)[number];

export const STYLE_NAMES: Readonly<Record<Style, string>> = {
  apa: "APA, 7th edition",
  mla: "MLA, 9th edition",
  harvard: "Harvard (Cite Them Right)",
  chicagoDate: "Chicago, 18th edition: author-date",
  chicagoNotes: "Chicago, 18th edition: notes and bibliography",
};

/** What each style calls the list at the end. */
export const LIST_NAMES: Readonly<Record<Style, string>> = {
  apa: "References",
  mla: "Works Cited",
  harvard: "Reference list",
  chicagoDate: "References",
  chicagoNotes: "Bibliography",
};

export interface Citation {
  /** The entry in the list at the end. */
  reference: Span[];
  /** How to point to it in the text, each with where it is used. */
  inText: Array<{ label: string; spans: Span[] }>;
}

/** A source with its fields read once. */
interface Read {
  source: Source;
  authors: Name[];
  editors: Name[];
  title: string;
  container: string;
  publisher: string;
  /** The publisher is the author too, so most styles name it once. */
  ownPublisher: boolean;
  date: DateParts;
  /** "a" when the list has another work of the same author and year. */
  suffix: string;
  link: string;
  accessed: DateParts | null;
  edition: string;
}

function read(source: Source, suffix: string): Read {
  const authors = readNames(curlApostrophes(source.authors));
  const publisher = curl(source.publisher);
  return {
    source,
    authors,
    editors: readNames(curlApostrophes(source.editors)),
    title: curl(source.title).replace(/\.$/, ""),
    container: curl(source.container),
    publisher,
    ownPublisher:
      authors.length === 1 &&
      authors[0]?.given === "" &&
      authors[0].family.toLowerCase() === publisher.toLowerCase(),
    date: dateOf(source),
    suffix,
    link: linkOf(source),
    accessed: isoDate(source.accessed),
    edition: editionOf(source.edition),
  };
}

/** Curly apostrophes in names, line by line; a name's own quotes still mark it as whole. */
const curlApostrophes = (text: string) => text.replace(/(\S)'/g, "$1’");

/** Works that are whole things have italic titles; parts of something have quoted or plain ones. */
const isPart = ({ type }: Source) => type === "chapter" || type === "article" || type === "news";

const pageWords = (pages: string) => `${isRange(pages) ? "pp." : "p."} ${pages}`;
/** "5" as "p. 5"; anything that is no number ("para. 3") as it is. */
const citedPage = (cited: string, words: boolean) => {
  const pages = pageRange(cited, "full");
  return words && /^[\divxlc]/i.test(pages) && !/[a-z]{3}/i.test(pages) ? pageWords(pages) : pages;
};

/** "7" as "Report no. 7"; a number that has its own words or letters as it is. */
function reportNumber({ type, number }: Source, word: string): string {
  const text = curl(number);
  if (type !== "report" || text === "") return "";
  return /^\d+$/.test(text) ? `${word} ${text}` : text;
}

// ---------------------------------------------------------------------------------------------
// APA 7

function apaNames(names: readonly Name[]): string {
  const all = names.map(({ family, given }) =>
    given ? `${family}, ${initials(given, true)}` : family,
  );
  if (all.length > 20) return `${all.slice(0, 19).join(", ")}, . . . ${all.at(-1)}`;
  if (all.length < 2) return all[0] ?? "";
  return `${all.slice(0, -1).join(", ")}, & ${all.at(-1)}`;
}

function apa(source: Source, suffix: string): Citation {
  const work = read(source, suffix);
  const { authors, date, link } = work;
  // APA keeps titles as sentences, with a capital after a colon.
  const title = work.title.replace(
    /([:?!.—]\s+)(\p{Ll})/gu,
    (_, gap: string, letter: string) => gap + letter.toUpperCase(),
  );
  const dated = source.type === "website" || source.type === "news" || source.type === "video";
  const year = date.year ? date.year + suffix : `n.d.${suffix ? `-${suffix}` : ""}`;
  const when = dated && date.year && date.month ? `${year}, ${monthDay(date)}` : year;
  const out = line();

  /** What stands in round brackets after the title: "(2nd ed., pp. 1–20)". */
  const brackets = (extra: string) => {
    const inside = [work.edition && `${work.edition} ed.`, extra].filter(Boolean).join(", ");
    return inside ? ` (${inside})` : "";
  };
  const number = reportNumber(source, "Report No.");
  const writeTitle = () => {
    if (isPart(source)) out.add(title);
    else {
      out.italic(title);
      if (source.type === "book") out.add(brackets(""));
      if (number) out.add(` (${number})`);
      if (source.type === "thesis")
        out.add(
          ` [${source.thesis === "masters" ? "Master’s thesis" : "Doctoral dissertation"}${
            work.publisher ? `, ${work.publisher}` : ""
          }]`,
        );
      if (source.type === "video") out.add(" [Video]");
    }
    out.mark(".");
  };

  // A book known by its editors has them in the author's place.
  const edited = authors.length === 0 && source.type === "book" && work.editors.length > 0;
  const first = edited ? work.editors : authors;
  if (first.length > 0) {
    out.add(apaNames(first));
    if (edited) out.add(first.length > 1 ? " (Eds.)" : " (Ed.)");
    out.mark(".").add(` (${when}). `);
    writeTitle();
  } else {
    writeTitle();
    out.add(` (${when}).`);
  }

  switch (source.type) {
    case "chapter": {
      if (!work.container) {
        if (work.publisher) out.add(` ${work.publisher}`).mark(".");
        break;
      }
      out.add(" In ");
      if (work.editors.length > 0) {
        const editors = work.editors.map(({ family, given }) =>
          given ? `${initials(given, true)} ${family}` : family,
        );
        out.add(`${listOf(editors, "&", true)} (${editors.length > 1 ? "Eds." : "Ed."}), `);
      }
      const pages = pageRange(source.pages, "full");
      out
        .italic(work.container)
        .add(brackets(pages && pageWords(pages)))
        .mark(".");
      if (work.publisher) out.add(` ${work.publisher}`).mark(".");
      break;
    }
    case "article":
    case "news": {
      if (work.container) out.add(" ").italic(work.container);
      if (source.volume.trim()) out.add(", ").italic(source.volume.trim());
      if (source.issue.trim())
        out.add(`${source.volume.trim() ? "" : ", "}(${source.issue.trim()})`);
      const pages = pageRange(source.pages, "full");
      // An online article may have a number in place of pages: "Article e0225883".
      if (pages) out.add(`, ${/^e\d+$/i.test(pages) ? `Article ${pages}` : pages}`);
      out.mark(".");
      break;
    }
    case "website":
    case "thesis":
    case "video":
      if (work.container && work.container.toLowerCase() !== authors[0]?.family.toLowerCase())
        out.add(` ${work.container}`).mark(".");
      break;
    default:
      if (work.publisher && !work.ownPublisher) out.add(` ${work.publisher}`).mark(".");
  }
  if (link) {
    // A date of reading only for a page that says none itself.
    const retrieved = source.type === "website" && !date.year && work.accessed;
    out.add(retrieved ? ` Retrieved ${american(retrieved)}, from ${link}` : ` ${link}`);
  }

  const cite = (and: string) => {
    const names = first.map((name) => name.family);
    if (names.length > 2) return line().add(`${names[0]} et al.`);
    if (names.length > 0) return line().add(names.join(` ${and} `));
    return shortForm(work, "mla", ",");
  };
  const page = source.cited.trim() && citedPage(source.cited, true);
  return {
    reference: out.spans(),
    inText: [
      {
        label: "In brackets",
        spans: wrap(cite("&"), ` ${year}${page ? `, ${page}` : ""}`, first.length > 0 ? "," : ""),
      },
      {
        label: "In the sentence",
        spans: append(cite("and"), ` (${year})${page ? ` … (${page})` : ""}`),
      },
    ],
  };
}

/** A work with no author, by its title: italic for a whole work, in quotes for a part of one. */
function shortForm(work: Read, style: TitleCase, mark: "" | ","): Line {
  const title = titleCase(shortTitle(work.title), style);
  const quoted = isPart(work.source) || (style === "chicago" && work.source.type !== "book");
  return quoted ? line().add(doubleQuoted(title, mark)) : line().italic(title).add(mark);
}

const append = (start: Line, text: string) => start.add(text).spans();

/** "(" + who + mark + rest + ")". */
function wrap(who: Line, rest: string, mark: string): Span[] {
  const out = line().add("(");
  for (const span of who.spans()) {
    if (span.italic) out.italic(span.text);
    else out.add(span.text);
  }
  return out.add(`${mark}${rest})`).spans();
}

// ---------------------------------------------------------------------------------------------
// MLA 9

/** Publishers as MLA shortens them: "U of Chicago P", and no "Inc." or "Company". */
export function mlaPublisher(name: string): string {
  const short = name
    .replace(/,?\s+(?:Inc|Ltd|LLC|LLP|Co|Corp|Company|Corporation|Limited|Pvt|PLC)\b\.?/gi, "")
    .replace(/\s+Pvt\b\.?/gi, "");
  if (!/\bUniversity\b/.test(short) || !/\bPress\b/.test(short)) return short;
  return short
    .replace(/\bUniversity Press\b/, "UP")
    .replace(/\bUniversity\b/, "U")
    .replace(/\bPress\b/, "P");
}

function mla(source: Source, suffix: string): Citation {
  const work = read(source, suffix);
  const { link, date } = work;
  const title = titleCase(work.title, "mla");
  const out = line();
  // The uploader of a video, and an organisation that is its own publisher, are named later.
  const authors = source.type === "video" || work.ownPublisher ? [] : work.authors;
  const edited = authors.length === 0 && source.type === "book" && work.editors.length > 0;
  const first = edited ? work.editors : authors;
  if (first.length > 0) {
    out.add(lastFirst(first[0] ?? { family: "", given: "" }));
    if (first.length === 2) out.add(`, and ${firstLast(first[1] ?? { family: "", given: "" })}`);
    if (first.length > 2) out.add(", et al");
    if (edited) out.add(first.length > 1 ? ", editors" : ", editor");
    out.mark(".").add(" ");
  }
  const parts: Array<(to: Line) => void> = [];
  const part = (text: string) => {
    if (text) parts.push((to) => to.add(text));
  };
  const whole = source.type === "book" || source.type === "report" || source.type === "thesis";
  if (whole) out.italic(title).mark(".");
  else out.add(doubleQuoted(title, "."));
  if (!whole && work.container)
    parts.push((to) =>
      to.italic(source.type === "article" ? work.container : titleCase(work.container, "mla")),
    );
  const publisher = mlaPublisher(work.publisher);
  switch (source.type) {
    case "book":
    case "chapter": {
      const editors = work.editors;
      if (editors.length > 0 && !edited)
        part(
          `edited by ${
            editors.length > 2
              ? `${firstLast(editors[0] ?? { family: "", given: "" })} et al.`
              : editors.map(firstLast).join(" and ")
          }`,
        );
      if (work.edition) part(work.edition === "Rev." ? "rev. ed." : `${work.edition} ed.`);
      part(publisher);
      part(date.year);
      break;
    }
    case "article":
      if (source.volume.trim()) part(`vol. ${source.volume.trim()}`);
      if (source.issue.trim()) part(`no. ${source.issue.trim()}`);
      part(date.month && !date.day ? mlaDate(date) : date.year);
      break;
    case "report":
      part(reportNumber(source, "Report no."));
      part(publisher);
      part(mlaDate(date));
      break;
    case "thesis":
      break;
    case "video":
      if (work.authors.length > 0)
        part(`uploaded by ${listOf(work.authors.map(firstLast), "and", true)}`);
      part(mlaDate(date));
      break;
    default:
      if (publisher.toLowerCase() !== work.container.toLowerCase()) part(publisher);
      part(mlaDate(date));
  }
  if (source.type === "thesis") {
    if (date.year) out.add(` ${date.year}`).mark(".");
    part(work.publisher);
    part(source.thesis === "masters" ? "Master’s thesis" : "PhD dissertation");
    if (work.container) {
      out.add(" ");
      parts.forEach((write, index) => {
        if (index > 0) out.add(", ");
        write(out);
      });
      out.mark(".");
      parts.length = 0;
      parts.push((to) => to.italic(work.container));
    }
  }
  const pages = pageRange(source.pages, "mla");
  if (pages && !whole) part(/^\d/.test(pages) ? pageWords(pages) : pages);
  part(link);
  if (parts.length > 0) out.add(" ");
  parts.forEach((write, index) => {
    if (index > 0) out.add(", ");
    write(out);
  });
  out.mark(".");
  if (link && work.accessed && !source.doi.trim()) out.add(` Accessed ${mlaDate(work.accessed)}.`);

  const names = first.map((name) => name.family);
  const who = () => {
    if (names.length > 2) return line().add(`${names[0]} et al.`);
    if (names.length > 0) return line().add(names.join(" and "));
    const short = titleCase(shortTitle(work.title), "mla");
    return whole ? line().italic(short) : line().add(doubleQuoted(short, ""));
  };
  const page = source.cited.trim() && citedPage(source.cited, false);
  return {
    reference: out.spans(),
    inText: [
      { label: "In brackets", spans: wrap(who(), page ? ` ${page}` : "", "") },
      { label: "In the sentence", spans: page ? append(who(), ` … (${page})`) : who().spans() },
    ],
  };
}

// ---------------------------------------------------------------------------------------------
// Harvard, Cite Them Right

/** "et al." is italic in this style, and stands for the rest from four names on. */
function harvardNames(to: Line, names: readonly string[]): Line {
  if (names.length > 3) return to.add(`${names[0]} `).italic("et al.");
  return to.add(listOf(names, "and", false));
}

function harvard(source: Source, suffix: string): Citation {
  const work = read(source, suffix);
  const { authors, title, date, link } = work;
  const year = date.year ? date.year + suffix : `no date${suffix ? ` ${suffix}` : ""}`;
  const out = line();
  const edited = authors.length === 0 && source.type === "book" && work.editors.length > 0;
  const first = edited ? work.editors : authors;
  const inverted = ({ family, given }: Name) =>
    given ? `${family}, ${initials(given, false)}` : family;
  const quoted = isPart(source);
  if (first.length > 0) {
    harvardNames(out, first.map(inverted));
    if (edited) out.add(first.length > 1 ? " (eds)" : " (ed.)");
    out.add(` (${year}) `);
    if (quoted) out.add(singleQuoted(title));
    else out.italic(title);
  } else {
    if (quoted) out.add(singleQuoted(title));
    else out.italic(title);
    out.add(` (${year})`);
  }
  const edition = work.edition ? `${work.edition} edn` : "";
  const place = curl(source.place);
  const number = reportNumber(source, "Report no.");
  const publisher = work.publisher && (place ? `${place}: ${work.publisher}` : work.publisher);
  const pages = pageRange(source.pages, "full");
  const pagesText = pages && (/^\d/.test(pages) ? pageWords(pages) : pages);
  switch (source.type) {
    case "chapter": {
      if (!work.container) {
        out.mark(".");
        if (publisher) out.add(` ${publisher}`).mark(".");
        break;
      }
      out.add(", in ");
      if (work.editors.length > 0) {
        harvardNames(
          out,
          work.editors.map(({ family, given }) =>
            given ? `${initials(given, false)} ${family}` : family,
          ),
        );
        out.add(work.editors.length > 1 ? " (eds) " : " (ed.) ");
      }
      out.italic(work.container).mark(".");
      if (edition) out.add(` ${edition}`).mark(".");
      if (publisher) out.add(` ${publisher}${pagesText ? `, ${pagesText}` : ""}`).mark(".");
      else if (pagesText) out.add(` ${pagesText}`).mark(".");
      break;
    }
    case "article":
      if (work.container) out.add(", ").italic(work.container);
      if (source.volume.trim() || source.issue.trim())
        out.add(
          `, ${source.volume.trim()}${source.issue.trim() ? `(${source.issue.trim()})` : ""}`,
        );
      if (pages) out.add(`, ${/^e\d+$/i.test(pages) ? `article ${pages}` : pagesText}`);
      out.mark(".");
      break;
    case "news":
      if (work.container) out.add(", ").italic(work.container);
      if (dayMonth(date)) out.add(`, ${dayMonth(date)}`);
      if (pagesText) out.add(`, ${pagesText}`);
      out.mark(".");
      break;
    case "video":
      out.mark(".");
      if (dayMonth(date)) out.add(` ${dayMonth(date)}`).mark(".");
      break;
    case "thesis":
      out.mark(".").add(source.thesis === "masters" ? " Master’s thesis." : " PhD thesis.");
      if (work.publisher) out.add(` ${work.publisher}`).mark(".");
      break;
    case "website":
      out.mark(".");
      break;
    default:
      out.mark(".");
      if (number) out.add(` ${number}`).mark(".");
      if (edition) out.add(` ${edition}`).mark(".");
      if (publisher && !work.ownPublisher) out.add(` ${publisher}`).mark(".");
  }
  if (link) {
    const readOn = work.accessed && !link.startsWith("https://doi.org/") ? work.accessed : null;
    out.add(` Available at: ${link}${readOn ? ` (Accessed: ${british(readOn)})` : ""}.`);
  }

  const names = first.map((name) => name.family);
  const who = () =>
    names.length > 0
      ? harvardNames(line(), names)
      : quoted
        ? line().add(singleQuoted(shortTitle(title)))
        : line().italic(shortTitle(title));
  const page = source.cited.trim() ? `, ${citedPage(source.cited, true)}` : "";
  return {
    reference: out.spans(),
    inText: [
      { label: "In brackets", spans: wrap(who(), ` ${year}${page}`, ",") },
      { label: "In the sentence", spans: append(who(), ` (${year}${page})`) },
    ],
  };
}

// ---------------------------------------------------------------------------------------------
// Chicago 18

/** Up to six names in the list; more are cut to three and "et al.". */
function chicagoNames(names: readonly Name[]): string {
  const shown = names.length > 6 ? names.slice(0, 3) : names;
  const all = shown.map((name, index) => (index === 0 ? lastFirst(name) : firstLast(name)));
  if (names.length > 6) return `${all.join(", ")}, et al.`;
  if (all.length < 2) return all[0] ?? "";
  return `${all.slice(0, -1).join(", ")}, and ${all.at(-1)}`;
}

const degree = (source: Source) => (source.thesis === "masters" ? "Master’s thesis" : "PhD diss.");
/** Edition as Chicago writes it after a title. */
const chicagoEdition = (edition: string) => (edition === "Rev." ? "rev. ed." : `${edition} ed.`);
/** Whole works in italics; web pages, videos and theses are quoted like articles. */
const chicagoItalic = ({ type }: Source) => type === "book" || type === "report";

/** Volume and issue: "12 (3)" by date, "12, no. 3" in notes, and "no. 3" alone. */
function volumeIssue(source: Source, notes: boolean): string {
  const [volume, issue] = [source.volume.trim(), source.issue.trim()];
  if (volume && issue) return notes ? ` ${volume}, no. ${issue}` : ` ${volume} (${issue})`;
  if (volume) return ` ${volume}`;
  return issue ? `, no. ${issue}` : "";
}

function chicago(source: Source, suffix: string, notes: boolean): Citation {
  const work = read(source, suffix);
  const { authors, date, link } = work;
  const title = titleCase(work.title, "chicago");
  const edited = authors.length === 0 && source.type === "book" && work.editors.length > 0;
  const first = edited ? work.editors : authors;
  const year = date.year ? date.year + suffix : `n.d.${suffix ? `-${suffix}` : ""}`;
  const accessed = !date.year && work.accessed ? `Accessed ${american(work.accessed)}` : "";
  const pages = pageRange(source.pages, "chicago");
  const container =
    source.type === "article" ? work.container : titleCase(work.container, "chicago");
  const number = reportNumber(source, "Report no.");
  /** The date after the name of a site or a newspaper. */
  const when = notes ? (date.year ? american(date) : "") : monthDay(date);

  const out = line();
  const writeTitle = () => {
    if (chicagoItalic(source)) out.italic(title).mark(".");
    else out.add(doubleQuoted(title, "."));
  };
  if (first.length > 0) {
    out.add(chicagoNames(first));
    if (edited) out.add(first.length > 1 ? ", eds" : ", ed");
    out.mark(".");
    if (!notes) out.add(` ${year}`).mark(".");
    out.add(" ");
    writeTitle();
  } else {
    writeTitle();
    if (!notes) out.add(` ${year}`).mark(".");
  }
  /** A publisher or a university, with the year that ends a bibliography entry. */
  const end = (name: string) => {
    const text = [name, notes ? date.year || "n.d." : ""].filter(Boolean).join(", ");
    if (text) out.add(` ${text}`).mark(".");
  };
  switch (source.type) {
    case "chapter": {
      if (container) {
        out.add(" In ").italic(container);
        if (work.edition) out.add(`, ${chicagoEdition(work.edition)}`);
        if (work.editors.length > 0)
          out.add(`, edited by ${listOf(work.editors.map(firstLast), "and", true)}`);
        out.mark(".");
      }
      end(work.publisher);
      break;
    }
    case "article": {
      if (container) out.add(" ").italic(container);
      out.add(volumeIssue(source, notes));
      if (notes && date.year)
        out.add(` (${date.month ? american({ ...date, day: 0 }) : date.year})`);
      if (pages) out.add(`: ${pages}`);
      out.mark(".");
      break;
    }
    case "news":
    case "website":
    case "video": {
      const own = container.toLowerCase() === first[0]?.family.toLowerCase();
      const name = own && source.type === "website" ? "" : container;
      if (name) {
        out.add(" ");
        if (source.type === "news") out.italic(name);
        else out.add(name);
      }
      if (when) out.add(`${name ? "," : ""} ${when}`);
      if (name || when) out.mark(".");
      if (source.type === "video") out.add(" Video.");
      if (accessed && link) out.add(` ${accessed}.`);
      break;
    }
    case "thesis":
      out.add(` ${degree(source)}`);
      if (work.publisher) out.add(`, ${work.publisher}`);
      if (notes) out.add(`, ${date.year || "n.d."}`);
      out.mark(".");
      break;
    default:
      if (work.edition) out.add(` ${work.edition === "Rev." ? "Rev. ed." : `${work.edition} ed.`}`);
      if (number) out.add(` ${number}`).mark(".");
      end(work.ownPublisher ? "" : work.publisher);
  }
  if (link) out.add(` ${link}`).mark(".");

  const page = source.cited.trim() && pageRange(source.cited, "chicago");
  const names = first.map((name) => name.family);
  if (!notes) {
    const who = () => {
      if (names.length > 2) return line().add(`${names[0]} et al.`);
      if (names.length > 0) return line().add(names.join(" and "));
      return shortForm(work, "chicago", "");
    };
    // "n.d." takes a comma before it, a year does not.
    const rest = `${date.year ? "" : ","} ${year}${page ? `, ${page}` : ""}`;
    return {
      reference: out.spans(),
      inText: [
        { label: "In brackets", spans: wrap(who(), rest, "") },
        {
          label: "In the sentence",
          spans: append(who(), ` (${year}${page ? `, ${page}` : ""})`),
        },
      ],
    };
  }

  // The footnotes: names the other way round, commas in place of stops, the publisher in brackets.
  const note = line();
  if (first.length > 2) note.add(`${firstLast(first[0] ?? { family: "", given: "" })} et al.`);
  else note.add(first.map(firstLast).join(" and "));
  if (edited) note.add(first.length > 1 ? ", eds." : ", ed.");
  if (first.length > 0) note.add(", ");
  if (chicagoItalic(source)) note.italic(title);
  else note.add(doubleQuoted(title, source.type === "thesis" ? "" : ","));
  const inBrackets = (name: string) =>
    ` (${[name, date.year || "n.d."].filter(Boolean).join(", ")})`;
  switch (source.type) {
    case "chapter":
      if (container) note.add(" in ").italic(container);
      if (work.edition) note.add(`, ${chicagoEdition(work.edition)}`);
      if (work.editors.length > 0)
        note.add(
          `, ed. ${
            work.editors.length > 2
              ? `${firstLast(work.editors[0] ?? { family: "", given: "" })} et al.`
              : work.editors.map(firstLast).join(" and ")
          }`,
        );
      note.add(inBrackets(work.publisher));
      break;
    case "article":
      if (container) note.add(" ").italic(container);
      note.add(volumeIssue(source, true));
      if (date.year) note.add(` (${date.month ? american({ ...date, day: 0 }) : date.year})`);
      break;
    case "news":
    case "website":
    case "video":
      if (container) {
        note.add(" ");
        if (source.type === "news") note.italic(container);
        else note.add(container);
      }
      if (when) note.add(`${container ? "," : ""} ${when}`);
      if (source.type === "video") note.add(", video");
      if (accessed && link) note.add(`, ${accessed.replace("Accessed", "accessed")}`);
      break;
    case "thesis":
      note.add(
        ` (${[degree(source), work.publisher, date.year || "n.d."].filter(Boolean).join(", ")})`,
      );
      break;
    default:
      if (work.edition) note.add(`, ${chicagoEdition(work.edition)}`);
      if (number) note.add(`, ${number.replace(/^Report no/, "report no")}`);
      note.add(inBrackets(work.ownPublisher ? "" : work.publisher));
  }
  if (page) note.add(source.type === "article" ? `: ${page}` : `, ${page}`);
  if (link) note.add(`, ${link}`);
  note.mark(".");

  const later = line();
  if (names.length > 2) later.add(`${names[0]} et al., `);
  else if (names.length > 0) later.add(`${names.join(" and ")}, `);
  const short = titleCase(shortTitle(work.title), "chicago");
  if (chicagoItalic(source)) later.italic(short);
  else later.add(doubleQuoted(short, page ? "," : ""));
  if (page) later.add(`${chicagoItalic(source) ? "," : ""} ${page}`);
  later.mark(".");
  return {
    reference: out.spans(),
    inText: [
      { label: "First footnote", spans: note.spans() },
      { label: "Later footnotes", spans: later.spans() },
    ],
  };
}

/** A source in a style. `suffix` is the letter of its year, when the list needs one. */
export function cite(typed: Source, style: Style, suffix = ""): Citation {
  const source = ownFields(typed);
  switch (style) {
    case "apa":
      return apa(source, suffix);
    case "mla":
      return mla(source, suffix);
    case "harvard":
      return harvard(source, suffix);
    case "chicagoDate":
      return chicago(source, suffix, false);
    case "chicagoNotes":
      return chicago(source, suffix, true);
  }
}

/** The authors as the text names them, to find works that would be cited alike. */
export const citedAs = (source: Source, style: Style): string =>
  plainText(cite({ ...source, cited: "" }, style).inText[0]?.spans ?? []);
