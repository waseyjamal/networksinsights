import { describe, expect, it } from "vitest";
import { missingScripts, textFont, wrapToWidth } from "./canvas-text";

describe("text in pictures", () => {
  it("names the scripts the font has no letters for", () => {
    const tamil = String.fromCharCode(0xba4, 0xbae, 0xbbf, 0xbb4, 0xbcd);
    const arabic = String.fromCharCode(0x633, 0x644, 0x627, 0x645);
    expect(missingScripts(`Hi ${tamil} ${arabic} ${tamil}`)).toEqual(["Tamil", "Arabic"]);
    expect(missingScripts("नमस्ते १२३ – Hello, Привет, γειά, ñ, €5, ₹10")).toEqual([]);
  });

  it("lets emoji, music notes and arrows through", () => {
    expect(
      missingScripts(`${String.fromCodePoint(0x1f389, 0x266a, 0x2192, 0x2764)} party`),
    ).toEqual([]);
  });

  it("wraps at spaces, keeps typed line breaks and never cuts a word", () => {
    const measure = (text: string) => text.length;
    expect(wrapToWidth("one two three four", 9, measure)).toEqual(["one two", "three", "four"]);
    expect(wrapToWidth("a\nb c", 9, measure)).toEqual(["a", "b c"]);
    expect(wrapToWidth("extraordinarily so", 6, measure)).toEqual(["extraordinarily", "so"]);
    expect(wrapToWidth("  ", 6, measure)).toEqual([]);
  });

  it("asks for the bold font first", () => {
    expect(textFont(40)).toBe('700 40px "NI Text", sans-serif');
  });
});
