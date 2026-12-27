// The pages a visitor chooses by typing, such as "1, 3-4, 9-" (ADR 0094). PDF to Word and PDF to
// PowerPoint read them with it. Pure.

export type PageList = { ok: true; pages: number[] } | { ok: false; error: string };

export const PAGE_LIST_MESSAGES = {
  empty: "Type the pages to convert, such as 1, 3-4.",
  badPart: (part: string) => `"${part}" is not a page or a range. Write pages like 4 or 2-6.`,
  backwards: (part: string) => `"${part}" runs backwards. Write the smaller page first.`,
  outside: (page: number, pages: number) =>
    `Page ${page} does not exist: this PDF has ${pages} ${pages === 1 ? "page" : "pages"}.`,
  tooMany: (count: number, most: number) =>
    `That is ${count.toLocaleString("en")} pages; this tool converts up to ${most} at a time. Choose fewer pages.`,
} as const;

/** The pages in order and each once. */
export function parsePageList(text: string, pages: number, most: number): PageList {
  const no = (error: string): PageList => ({ ok: false, error });
  const parts = text
    .split(/[,;]/)
    .map((part) => part.replace(/\s+/g, "").replace(/[–—]/g, "-"))
    .filter((part) => part !== "");
  if (parts.length === 0) return no(PAGE_LIST_MESSAGES.empty);
  const chosen = new Set<number>();
  for (const part of parts) {
    const match = /^(\d+)(?:-(\d*))?$/.exec(part);
    if (!match) return no(PAGE_LIST_MESSAGES.badPart(part));
    const from = Number(match[1]);
    const to = match[2] === "" ? pages : Number(match[2] ?? from);
    if (from < 1) return no(PAGE_LIST_MESSAGES.badPart(part));
    if (to < from) return no(PAGE_LIST_MESSAGES.backwards(part));
    if (from > pages) return no(PAGE_LIST_MESSAGES.outside(from, pages));
    if (to > pages) return no(PAGE_LIST_MESSAGES.outside(to, pages));
    for (let page = from; page <= to; page++) chosen.add(page);
  }
  if (chosen.size > most) return no(PAGE_LIST_MESSAGES.tooMany(chosen.size, most));
  return { ok: true, pages: [...chosen].sort((a, b) => a - b) };
}

/** Every page, when they are not too many. */
export function allPages(pages: number, most: number): PageList {
  if (pages > most) return { ok: false, error: PAGE_LIST_MESSAGES.tooMany(pages, most) };
  return { ok: true, pages: Array.from({ length: pages }, (_, index) => index + 1) };
}
