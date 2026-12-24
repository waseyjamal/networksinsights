import type { Paragraph } from "@networksinsights/tool-sdk/docx";
import { describe, expect, it } from "vitest";
import {
  BookError,
  checkFile,
  composeBook,
  countEntries,
  isLocked,
  LIMITS,
  notesFor,
  type Options,
  outlineOf,
  outputName,
  pageSetup,
  readBook,
  resolveHref,
  scriptList,
  surveyText,
  zipMessage,
} from "./logic";

const OPTIONS: Options = {
  paper: "a5",
  margin: "normal",
  size: 11,
  font: "book",
  contents: true,
  numbers: true,
};
const CONTAINER = `<?xml version="1.0"?><container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`;
const page = (body: string, head = "") =>
  `<?xml version="1.0" encoding="utf-8"?><!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.1//EN" "http://www.w3.org/TR/xhtml11/DTD/xhtml11.dtd"><html xmlns="http://www.w3.org/1999/xhtml"><head><title>x</title>${head}</head><body>${body}</body></html>`;
/** The first 24 bytes of a PNG 200 by 100 pixels. */
const PNG = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 200, 0, 0,
  0, 100,
]);

const OPF = (spine = "", version = "3.0") =>
  `<package xmlns="http://www.idpf.org/2007/opf" version="${version}"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>A Tale &amp; More</dc:title><dc:creator>Asha Rao</dc:creator><dc:language>en</dc:language></metadata><manifest><item id="c0" href="cover.xhtml" media-type="application/xhtml+xml"/><item id="c1" href="text/one%20a.xhtml" media-type="application/xhtml+xml"/><item id="c2" href="text/two.xhtml" media-type="application/xhtml+xml"/><item id="nav" href="nav.xhtml" properties="nav" media-type="application/xhtml+xml"/><item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/><item id="p" href="img/p.png" media-type="image/png"/></manifest><spine toc="ncx"><itemref idref="c0"/><itemref idref="c1"/><itemref idref="c2"/>${spine}</spine></package>`;

function files(extra: Record<string, string | Uint8Array | null> = {}) {
  const all: Record<string, string | Uint8Array | null> = {
    "META-INF/container.xml": CONTAINER,
    "OEBPS/book.opf": OPF(),
    "OEBPS/cover.xhtml": page('<div><img src="img/p.png" alt="Cover"/></div>'),
    "OEBPS/text/one a.xhtml": page(
      '<h1 id="t">One</h1><p class="n">It began. <a href="two.xhtml#n1">1</a> <a href="https://example.com/a">site</a></p>',
      '<link rel="stylesheet" type="text/css" href="../css/a.css"/>',
    ),
    "OEBPS/text/two.xhtml": page(
      '<h1>Two</h1><p id="n1">A note, in \u0939\u093f\u0928\u094d\u0926\u0940.</p>',
    ),
    "OEBPS/css/a.css": ".n{text-align:right}",
    "OEBPS/nav.xhtml": page(
      '<nav epub:type="landmarks"><ol><li><a href="cover.xhtml">No</a></li></ol></nav><nav epub:type="toc"><ol><li><a href="text/one%20a.xhtml">One</a><ol><li><a href="text/two.xhtml#n1">Note</a></li></ol></li><li><span>Part</span><ol><li><a href="text/two.xhtml">Two</a></li></ol></li></ol></nav>',
    ),
    "OEBPS/toc.ncx":
      '<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/"><navMap><navPoint id="a"><navLabel><text>Old One</text></navLabel><content src="text/one%20a.xhtml"/><navPoint id="b"><navLabel><text>Old Two</text></navLabel><content src="text/two.xhtml"/></navPoint></navPoint></navMap></ncx>',
    "OEBPS/img/p.png": PNG,
    ...extra,
  };
  return (path: string) => {
    const found = all[path];
    return typeof found === "string" ? new TextEncoder().encode(found) : (found ?? null);
  };
}
const problemOf = (read: (path: string) => Uint8Array | null) => {
  try {
    readBook(read);
    return null;
  } catch (caught) {
    return caught instanceof BookError ? caught.problem : caught;
  }
};
const wordsOf = (blocks: readonly unknown[]) =>
  (blocks as Paragraph[]).map((block) =>
    block.inlines.map((one) => (one.kind === "text" ? one.text : `[${one.kind}]`)).join(""),
  );

describe("readBook", () => {
  it("reads the title, the author, the chapters in order and the contents", () => {
    const book = readBook(files());
    expect(book).toMatchObject({ title: "A Tale & More", author: "Asha Rao", language: "en" });
    expect(book.chapters).toEqual([
      "OEBPS/cover.xhtml",
      "OEBPS/text/one a.xhtml",
      "OEBPS/text/two.xhtml",
    ]);
    expect(book.contents).toEqual([
      {
        title: "One",
        place: "OEBPS/text/one a.xhtml",
        children: [{ title: "Note", place: "OEBPS/text/two.xhtml#n1", children: [] }],
      },
      {
        title: "Part",
        place: "OEBPS/text/two.xhtml",
        children: [{ title: "Two", place: "OEBPS/text/two.xhtml", children: [] }],
      },
    ]);
    expect(book.showsContents).toBe(false);
    expect(countEntries(book.contents)).toBe(4);
  });

  it("falls back to the contents of EPUB 2, and sees a contents page in the book", () => {
    const old = readBook(files({ "OEBPS/nav.xhtml": null }));
    expect(old.contents.map((entry) => entry.title)).toEqual(["Old One"]);
    expect(old.contents[0]?.children[0]?.title).toBe("Old Two");
    const shows = readBook(files({ "OEBPS/book.opf": OPF('<itemref idref="nav"/>') }));
    expect(shows.showsContents).toBe(true);
  });

  it("refuses a locked book, but not one whose fonts alone are scrambled", () => {
    const lock = (method: string, target: string) =>
      `<encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><enc:EncryptedData xmlns:enc="http://www.w3.org/2001/04/xmlenc#"><enc:EncryptionMethod Algorithm="${method}"/><enc:CipherData><enc:CipherReference URI="${target}"/></enc:CipherData></enc:EncryptedData></encryption>`;
    const aes = "http://www.w3.org/2001/04/xmlenc#aes128-cbc";
    const locked = files({ "META-INF/encryption.xml": lock(aes, "OEBPS/text/two.xhtml") });
    expect(problemOf(locked)).toBe("protected");
    const fonts = lock("http://www.idpf.org/2008/embedding", "OEBPS/fonts/a.otf");
    expect(isLocked(files({ "META-INF/encryption.xml": fonts }))).toBe(false);
    expect(isLocked(files({ "META-INF/sinf.xml": "<x/>" }))).toBe(true);
  });

  it("says what is wrong with a file that is no book", () => {
    expect(problemOf(files({ "META-INF/container.xml": null }))).toBe("notEpub");
    expect(problemOf(files({ "OEBPS/book.opf": null }))).toBe("damaged");
    expect(problemOf(files({ "OEBPS/book.opf": "<package></package>" }))).toBe("empty");
  });
});

describe("composeBook", () => {
  const book = readBook(files());
  it("starts each chapter on a page, after the cover and the contents", () => {
    const { document, pictures } = composeBook(book, files(), OPTIONS);
    const pages = document.sections.map(({ blocks }) => wordsOf(blocks));
    expect(pages).toEqual([
      ["[image]"],
      ["Contents", "One", "Note", "Part", "Two"],
      ["One", "It began. 1 site"],
      ["Two", "A note, in \u0939\u093f\u0928\u094d\u0926\u0940."],
    ]);
    expect(pictures).toEqual(["OEBPS/img/p.png"]);
    expect(
      composeBook(book, files(), { ...OPTIONS, contents: false }).document.sections,
    ).toHaveLength(3);
  });

  it("follows the chapter's style sheet and keeps its links and places", () => {
    const { document } = composeBook(book, files(), OPTIONS);
    const [title, text] = (document.sections[2]?.blocks ?? []) as Paragraph[];
    expect(title?.places).toEqual(["OEBPS/text/one a.xhtml", "OEBPS/text/one a.xhtml#t"]);
    expect(text?.style.align).toBe("right");
    const links = text?.inlines.flatMap((one) =>
      one.kind === "text" && one.style.link ? [one.style.link] : [],
    );
    expect(links).toEqual(["#OEBPS/text/two.xhtml#n1", "https://example.com/a"]);
    expect(outlineOf(book.contents)[0]).toMatchObject({ title: "One" });
  });

  it("asks for nothing outside the book", () => {
    const asked: string[] = [];
    const inner = files({
      "OEBPS/text/two.xhtml": page(
        '<img src="https://t.example/x.png" alt="Map"/><img src="file:///etc/x.png"/><a href="javascript:alert(1)">x</a>',
        '<link rel="stylesheet" href="https://t.example/x.css"/>',
      ),
    });
    const { skipped, document } = composeBook(
      book,
      (path) => {
        asked.push(path);
        return inner(path);
      },
      OPTIONS,
    );
    expect(skipped.pictures).toBe(2);
    expect(asked.some((path) => /^(?:https?|file):/.test(path) && inner(path))).toBe(false);
    expect(wordsOf(document.sections.at(-1)?.blocks ?? [])).toEqual(["[Map]x"]);
  });

  it("finds the book's characters and a chapter to preview", () => {
    const { characters, sample } = surveyText(book, files());
    expect(characters.get(0x0939)).toBe(1);
    expect(sample).toBe("OEBPS/text/two.xhtml");
  });
});

describe("the page", () => {
  it("resolves addresses inside the package", () => {
    expect(resolveHref("a/b/c.xhtml", "../img/p%20q.png")).toEqual({
      path: "a/img/p q.png",
      id: "",
    });
    expect(resolveHref("a/c.xhtml", "#x")).toEqual({ path: "a/c.xhtml", id: "x" });
    expect(resolveHref("a.xhtml", "../../../b.xhtml?q=1#y")).toEqual({ path: "b.xhtml", id: "y" });
    expect(resolveHref("a.xhtml", "100%.png").path).toBe("100%.png");
  });

  it("checks the file, by name and size", () => {
    expect(checkFile({ name: "a.EPUB", size: LIMITS.maxInputBytes })).toBeNull();
    expect(checkFile({ name: "a.epub", size: LIMITS.maxInputBytes + 1 })).toContain("100 MB");
    expect(checkFile({ name: "a.mobi", size: 1 })).toContain("not an EPUB");
    expect(outputName("My Book.epub")).toBe("My Book.pdf");
    expect(zipMessage("encrypted")).toContain("copy-protected");
  });

  it("leaves the margins the visitor chose", () => {
    const { width, margins } = pageSetup({ paper: "book", margin: "wide" });
    expect(margins.left / width).toBeCloseTo(0.16);
    expect(margins.bottom).toBeGreaterThanOrEqual(40);
  });

  it("lists what the PDF does not show", () => {
    const none = { pictures: 0, drawings: 0, media: 0, formulas: 0 };
    expect(notesFor({ cut: false, skipped: none, missing: {}, unread: 0 })).toEqual([]);
    const notes = notesFor({
      cut: true,
      skipped: { pictures: 1, drawings: 1, media: 2, formulas: 1 },
      missing: { Tamil: 1, Chinese: 1200 },
      unread: 1,
    });
    expect(notes).toHaveLength(6);
    expect(notes[1]).toBe("2 pictures could not be read and are left out.");
    expect(scriptList({ Tamil: 1, Chinese: 1200 })).toBe(
      "Chinese (1,200 characters), Tamil (1 character)",
    );
  });
});
