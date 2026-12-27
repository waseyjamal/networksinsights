import { describe, expect, it } from "vitest";
import {
  checkFile,
  checkPassword,
  type Form,
  LIMITS,
  limitsText,
  MESSAGES,
  passwordHint,
  passwordsOf,
  permissionBits,
  protectedName,
  readForm,
} from "./logic";

const FORM: Form = {
  askOpen: true,
  open: "correct horse 42",
  openAgain: "correct horse 42",
  limit: false,
  lift: "",
  liftAgain: "",
  allowed: { print: false, copy: false, change: false },
};
const error = (part: Partial<Form>) => {
  const read = readForm({ ...FORM, ...part });
  return read.ok ? null : [read.field, read.error];
};

describe("checkPassword", () => {
  it("takes letters of any language, spaces and signs, untrimmed", () => {
    for (const password of [
      "a",
      " space ",
      "p\u00e4ssw\u00f6rd",
      "\u092a\u093e\u0938\u0935\u0930\u094d\u0921",
      "\u20b9500!",
      "x".repeat(127),
    ])
      expect(checkPassword(password), password).toBeNull();
  });

  it("counts bytes, not letters", () => {
    expect(checkPassword("x".repeat(128))).toBe(MESSAGES.tooLong);
    expect(checkPassword("\u0905".repeat(42))).toBeNull();
    expect(checkPassword("\u0905".repeat(43))).toBe(MESSAGES.tooLong);
  });

  it("refuses what apps read in different ways", () => {
    expect(checkPassword("")).toBe(MESSAGES.noPassword);
    expect(checkPassword("a\tb")).toBe(MESSAGES.control);
    // The ligature "fi", a full-width A and an e with its accent typed apart.
    expect(checkPassword("\ufb01le")).toBe(MESSAGES.unstable("\ufb01"));
    expect(checkPassword("\uff21bc")).toBe(MESSAGES.unstable("\uff21"));
    expect(checkPassword("cafe\u0301")).toBe(MESSAGES.unstable("some accented letters"));
  });

  it("warns about short passwords and other alphabets", () => {
    expect(passwordHint("short")).toContain("12 characters");
    expect(passwordHint("a long enough password")).toBeNull();
    expect(passwordHint("\u092a\u093e\u0938\u0935\u0930\u094d\u0921 long enough")).toContain(
      "English letters",
    );
    expect(passwordHint("")).toBeNull();
  });
});

describe("readForm", () => {
  it("reads a password to open, limits, and both", () => {
    expect(readForm(FORM)).toEqual({
      ok: true,
      lock: { open: FORM.open, lift: "", allowed: { print: true, copy: true, change: true } },
    });
    const limits = { limit: true, lift: "other", liftAgain: "other" };
    expect(readForm({ ...FORM, ...limits, askOpen: false })).toMatchObject({
      ok: true,
      lock: { open: "", lift: "other", allowed: { print: false, copy: false, change: false } },
    });
    expect(readForm({ ...FORM, ...limits })).toMatchObject({
      lock: { open: FORM.open, lift: "other" },
    });
  });

  it("names the box that is wrong", () => {
    expect(error({ askOpen: false })).toEqual(["form", MESSAGES.nothing]);
    expect(error({ open: "" })).toEqual(["open", MESSAGES.noPassword]);
    expect(error({ openAgain: "Correct horse 42" })).toEqual(["openAgain", MESSAGES.noRepeat]);
    expect(error({ limit: true })).toEqual(["lift", MESSAGES.noPassword]);
    expect(error({ limit: true, lift: "b", liftAgain: "c" })).toEqual([
      "liftAgain",
      MESSAGES.noRepeat,
    ]);
    expect(error({ limit: true, lift: FORM.open, liftAgain: FORM.open })).toEqual([
      "lift",
      MESSAGES.same,
    ]);
    expect(error({ limit: true, allowed: { print: true, copy: true, change: true } })).toEqual([
      "form",
      MESSAGES.noLimits,
    ]);
  });
});

describe("the lock", () => {
  it("clears the bits of the PDF standard and leaves reading aloud allowed", () => {
    const all = { print: true, copy: true, change: true };
    expect(permissionBits(all)).toBe(-4);
    expect(permissionBits({ ...all, print: false })).toBe(-4 - 4 - 2048);
    expect(permissionBits({ ...all, copy: false })).toBe(-4 - 16);
    expect(permissionBits({ ...all, change: false })).toBe(-4 - 8 - 32 - 256 - 1024);
    expect(permissionBits({ print: false, copy: false, change: false }) & 512).toBe(512);
  });

  it("uses one password when there are no limits", () => {
    const allowed = { print: true, copy: true, change: true };
    expect(passwordsOf({ open: "a", lift: "", allowed })).toEqual({ user: "a", owner: "a" });
    expect(passwordsOf({ open: "", lift: "b", allowed })).toEqual({ user: "", owner: "b" });
  });

  it("says what is stopped", () => {
    expect(limitsText({ print: true, copy: true, change: true })).toBe("");
    expect(limitsText({ print: false, copy: true, change: true })).toBe("no printing");
    expect(limitsText({ print: false, copy: false, change: false })).toBe(
      "no printing, copying or changes",
    );
  });
});

describe("files", () => {
  it("takes PDFs up to 100 MB", () => {
    const file = { name: "a.pdf", type: "application/pdf", size: LIMITS.maxInputBytes };
    expect(checkFile(file)).toBeNull();
    expect(checkFile({ ...file, size: file.size + 1 })).toBe("This file is larger than 100 MB.");
    expect(checkFile({ ...file, name: "a.docx", type: "" })).toBe(MESSAGES.notAPdf);
    expect(protectedName("report.PDF")).toBe("report-protected.pdf");
  });
});
