import { describe, expect, it } from "vitest";
import { allPages, PAGE_LIST_MESSAGES, parsePageList } from "./page-list";

describe("parsePageList", () => {
  it("reads pages and ranges in order, each once", () => {
    expect(parsePageList("5, 1, 3-4, 4", 9, 200)).toEqual({ ok: true, pages: [1, 3, 4, 5] });
    expect(parsePageList(" 2 – 3 ; 8-", 9, 200)).toEqual({ ok: true, pages: [2, 3, 8, 9] });
  });

  it("says what is wrong", () => {
    const error = (text: string, most = 200) => {
      const list = parsePageList(text, 9, most);
      return list.ok ? "" : list.error;
    };
    expect(error(" , ")).toBe(PAGE_LIST_MESSAGES.empty);
    expect(error("two")).toBe(PAGE_LIST_MESSAGES.badPart("two"));
    expect(error("0")).toBe(PAGE_LIST_MESSAGES.badPart("0"));
    expect(error("4-2")).toBe(PAGE_LIST_MESSAGES.backwards("4-2"));
    expect(error("10")).toBe("Page 10 does not exist: this PDF has 9 pages.");
    // A huge range is refused before it is counted.
    expect(error("1-999999999999")).toBe(PAGE_LIST_MESSAGES.outside(999999999999, 9));
    expect(error("1-5", 4)).toBe(PAGE_LIST_MESSAGES.tooMany(5, 4));
  });
});

describe("allPages", () => {
  it("gives every page, or says they are too many", () => {
    expect(allPages(3, 5)).toEqual({ ok: true, pages: [1, 2, 3] });
    expect(allPages(6, 5)).toEqual({ ok: false, error: PAGE_LIST_MESSAGES.tooMany(6, 5) });
  });
});
