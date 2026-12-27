// The reading half of "EPUB to PDF": what an EPUB's own files say about the book. A container names the
// package file, the package lists every file and the order they are read in, and a navigation file holds
// the contents. All of it is read with the forgiving HTML reader, as many books bend the rules. Pure.

import {
  findAll,
  findFirst,
  type HtmlElement,
  localName,
  parseHtml,
  textOf,
} from "@networksinsights/tool-sdk/html";

/** One entry of the book's own contents. */
export interface Entry {
  title: string;
  /** The place it leads to: a file in the package, with "#id" when it names one. */
  place: string;
  children: Entry[];
}

export interface BookFile {
  path: string;
  type: string;
}

export interface Book {
  title: string;
  author: string;
  language: string;
  /** The chapters' files, in reading order. */
  chapters: string[];
  files: Map<string, BookFile>;
  contents: Entry[];
  /** The contents are also a page of the book itself. */
  showsContents: boolean;
  /** Every page is drawn to a fixed size, as in comics and picture books. */
  fixed: boolean;
}

export type BookProblem = "notEpub" | "protected" | "damaged" | "empty";
export class BookError extends Error {
  readonly problem: BookProblem;
  constructor(problem: BookProblem) {
    super(problem);
    this.name = "BookError";
    this.problem = problem;
  }
}

/** Reads a file of the package as bytes, or null when there is none of that name. */
export type ReadFile = (path: string) => Uint8Array | null;

const decodeAddress = (address: string) => {
  try {
    return decodeURIComponent(address);
  } catch {
    return address;
  }
};

/** An address in a file of the package as a path from its top, with its "#id" kept apart. */
export function resolveHref(from: string, href: string): { path: string; id: string } {
  const hash = href.indexOf("#");
  const id = hash === -1 ? "" : decodeAddress(href.slice(hash + 1));
  const file = decodeAddress((hash === -1 ? href : href.slice(0, hash)).split("?")[0] ?? "");
  if (file === "") return { path: from, id };
  const parts = file.startsWith("/") ? [] : from.split("/").slice(0, -1);
  for (const part of file.split("/")) {
    if (part === "..") parts.pop();
    else if (part !== "." && part !== "") parts.push(part);
  }
  return { path: parts.join("/"), id };
}

/** The name of a place in the book: links, bookmarks and pages all use it. */
export const placeOf = (path: string, id = "") => (id === "" ? path : `${path}#${id}`);

/** The text of a file, in the character set it names. */
export function decodeFile(bytes: Uint8Array): string {
  const [a, b] = bytes;
  if (a === 0xff && b === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (a === 0xfe && b === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  const head = String.fromCharCode(...bytes.subarray(0, 200));
  const named = /^\s*(?:\u00ef\u00bb\u00bf)?<\?xml[^>]*encoding\s*=\s*["']([\w.:-]+)["']/i.exec(
    head,
  )?.[1];
  try {
    return new TextDecoder(named ?? "utf-8").decode(bytes);
  } catch {
    return new TextDecoder("utf-8").decode(bytes);
  }
}

const words = (value: string | undefined) => (value ?? "").split(/\s+/).filter(Boolean);
const FONT = /\.(?:ttf|otf|ttc|woff2?)$/i;

/** True when the shop that sold the book locked its text; scrambled fonts alone lock nothing. */
export function isLocked(read: ReadFile): boolean {
  if (read("META-INF/sinf.xml") || read("META-INF/license.lcpl")) return true;
  const bytes = read("META-INF/encryption.xml");
  if (!bytes) return false;
  const root = parseHtml(decodeFile(bytes), { xhtml: true });
  return findAll(root, "encrypteddata").some((data) => {
    const method = findAll(data, "encryptionmethod").map((one) => one.attrs.algorithm ?? "");
    if (method.some((name) => /idpf\.org\/2008\/embedding|ns\.adobe\.com\/pdf\/enc#RC/i.test(name)))
      return false;
    const target = findFirst(data, "cipherreference")?.attrs.uri ?? "";
    return !FONT.test(target);
  });
}

/** The entries of an EPUB 3 navigation list. */
function navEntries(list: HtmlElement, from: string): Entry[] {
  const found: Entry[] = [];
  for (const item of list.children) {
    if (typeof item === "string" || localName(item) !== "li") continue;
    const label = item.children.find(
      (child): child is HtmlElement =>
        typeof child !== "string" && ["a", "span"].includes(localName(child)),
    );
    const inner = item.children.find(
      (child): child is HtmlElement => typeof child !== "string" && localName(child) === "ol",
    );
    const children = inner ? navEntries(inner, from) : [];
    const title = label ? textOf(label) : "";
    const href = label?.attrs.href;
    const first = children[0];
    if (title !== "" && href !== undefined) {
      const { path, id } = resolveHref(from, href);
      found.push({ title, place: placeOf(path, id), children });
    } else if (title !== "" && first) found.push({ title, place: first.place, children });
    else found.push(...children);
  }
  return found;
}

/** The entries of an EPUB 2 "toc.ncx". */
function ncxEntries(parent: HtmlElement, from: string): Entry[] {
  const found: Entry[] = [];
  for (const point of parent.children) {
    if (typeof point === "string" || localName(point) !== "navpoint") continue;
    const direct = (name: string) =>
      point.children.find(
        (child): child is HtmlElement => typeof child !== "string" && localName(child) === name,
      );
    const label = direct("navlabel");
    const title = label ? textOf(label) : "";
    const source = direct("content")?.attrs.src;
    const children = ncxEntries(point, from);
    if (title === "" || source === undefined) {
      found.push(...children);
      continue;
    }
    const { path, id } = resolveHref(from, source);
    found.push({ title, place: placeOf(path, id), children });
  }
  return found;
}

/** Reads the book's own files: what it is called, its chapters in order and its contents. */
export function readBook(read: ReadFile): Book {
  const container = read("META-INF/container.xml");
  if (!container) throw new BookError("notEpub");
  if (isLocked(read)) throw new BookError("protected");
  const named = findAll(parseHtml(decodeFile(container), { xhtml: true }), "rootfile")
    .map((file) => file.attrs["full-path"] ?? "")
    .filter(Boolean);
  const packagePath = decodeAddress(named[0] ?? "");
  const packageBytes = read(packagePath);
  if (!packageBytes) throw new BookError("damaged");
  const root = parseHtml(decodeFile(packageBytes), { xhtml: true });

  const files = new Map<string, BookFile>();
  const byId = new Map<string, BookFile & { properties: string[] }>();
  const manifest = findFirst(root, "manifest");
  for (const item of manifest ? findAll(manifest, "item") : []) {
    const { id, href } = item.attrs;
    if (id === undefined || href === undefined) continue;
    const file = {
      path: resolveHref(packagePath, href).path,
      type: (item.attrs["media-type"] ?? "").toLowerCase(),
      properties: words(item.attrs.properties),
    };
    files.set(file.path, file);
    byId.set(id, file);
  }
  const spine = findFirst(root, "spine");
  const chapters: string[] = [];
  const aside: string[] = [];
  for (const item of spine ? findAll(spine, "itemref") : []) {
    const file = byId.get(item.attrs.idref ?? "");
    if (!file || !/html|xml|svg|^image\//.test(file.type) || chapters.includes(file.path)) continue;
    // Notes a reader opens from the text stand outside the reading order: they follow the book.
    (item.attrs.linear === "no" ? aside : chapters).push(file.path);
  }
  chapters.push(...aside.filter((path) => !chapters.includes(path)));
  if (chapters.length === 0) throw new BookError("empty");

  let contents: Entry[] = [];
  let shown = "";
  const nav = [...byId.values()].find((file) => file.properties.includes("nav"));
  const navBytes = nav && read(nav.path);
  if (nav && navBytes) {
    shown = nav.path;
    const page = parseHtml(decodeFile(navBytes), { xhtml: true });
    const navs = findAll(page, "nav");
    const list = navs.find((one) => words(one.attrs["epub:type"]).includes("toc")) ?? navs[0];
    const first = list && findFirst(list, "ol");
    if (first) contents = navEntries(first, nav.path);
  }
  if (contents.length === 0) {
    const ncx =
      byId.get(spine?.attrs.toc ?? "") ??
      [...byId.values()].find((file) => file.type === "application/x-dtbncx+xml");
    const bytes = ncx && read(ncx.path);
    const map = bytes && findFirst(parseHtml(decodeFile(bytes), { xhtml: true }), "navmap");
    if (ncx && map) contents = ncxEntries(map, ncx.path);
  }
  const guide = findAll(root, "reference").find((one) => one.attrs.type?.toLowerCase() === "toc");
  if (guide?.attrs.href && !chapters.includes(shown))
    shown = resolveHref(packagePath, guide.attrs.href).path;

  const meta = (name: string) => {
    const found = findFirst(findFirst(root, "metadata") ?? root, name);
    return found ? textOf(found) : "";
  };
  const layout = findAll(root, "meta").find((one) => one.attrs.property === "rendition:layout");
  const display = read("META-INF/com.apple.ibooks.display-options.xml");
  return {
    title: meta("title"),
    author: findAll(findFirst(root, "metadata") ?? root, "creator")
      .map(textOf)
      .filter(Boolean)
      .join(", "),
    language: meta("language"),
    chapters,
    files,
    contents,
    showsContents: chapters.includes(shown),
    fixed:
      (layout !== undefined && textOf(layout) === "pre-paginated") ||
      (display !== null && /fixed-layout["']\s*>\s*true/i.test(decodeFile(display))),
  };
}
