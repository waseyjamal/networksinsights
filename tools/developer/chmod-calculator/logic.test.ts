import { describe, expect, it } from "vitest";
import {
  bit,
  describe as describeMode,
  MAX_CHARS,
  PRESETS,
  parseMode,
  SETGID,
  SETUID,
  STICKY,
  toClauses,
  toOctal,
  toSymbolic,
  warnings,
} from "./logic";

const mode = (text: string, base = 0) => {
  const result = parseMode(text, base);
  if (!result.ok) throw new Error(result.error);
  return result;
};

describe("every form of 755 means the same mode", () => {
  it.each([
    "755",
    "0755",
    "00755",
    "rwxr-xr-x",
    "-rwxr-xr-x",
    "drwxr-xr-x",
    "-rwxr-xr-x.",
    "u=rwx,g=rx,o=rx",
    "a=rx,u+w",
  ])("%s", (text) => {
    expect(mode(text).mode).toBe(0o755);
  });

  it("writes 755 back in every form", () => {
    expect(toOctal(0o755)).toBe("755");
    expect(toSymbolic(0o755)).toBe("rwxr-xr-x");
    expect(toClauses(0o755)).toBe("u=rwx,g=rx,o=rx");
  });

  it("writes 0 and 777", () => {
    expect([toOctal(0), toSymbolic(0), toClauses(0)]).toEqual(["000", "---------", "u=,g=,o="]);
    expect([toOctal(0o777), toSymbolic(0o777)]).toEqual(["777", "rwxrwxrwx"]);
  });
});

describe("special bits", () => {
  it("setuid, setgid and sticky with and without execute", () => {
    expect(toSymbolic(0o4755)).toBe("rwsr-xr-x");
    expect(toSymbolic(0o4655)).toBe("rwSr-xr-x");
    expect(toSymbolic(0o2755)).toBe("rwxr-sr-x");
    expect(toSymbolic(0o2745)).toBe("rwxr-Sr-x");
    expect(toSymbolic(0o1777)).toBe("rwxrwxrwt");
    expect(toSymbolic(0o1776)).toBe("rwxrwxrwT");
    expect(toOctal(0o4755)).toBe("4755");
    expect(toOctal(0o1777)).toBe("1777");
    expect(toClauses(0o7755)).toBe("u=rwxs,g=rxs,o=rxt");
  });

  it("reads them back from every form", () => {
    expect(mode("4755").mode).toBe(0o4755);
    expect(mode("rwsr-xr-x").mode).toBe(0o4755);
    expect(mode("rwSr-xr-x").mode).toBe(0o4655);
    expect(mode("drwxrwxrwt").mode).toBe(0o1777);
    expect(mode("rwxrwxrwT").mode).toBe(0o1776);
    expect(mode("u=rwxs,g=rxs,o=rxt").mode).toBe(0o7755);
    expect(mode("u+s", 0o755).mode).toBe(0o4755);
    expect(mode("+t", 0o777).mode).toBe(0o1777);
    expect(mode("u+t", 0o755).mode).toBe(0o755);
    expect(mode("o+s", 0o755).mode).toBe(0o755);
  });

  it("round-trips every one of the 4,096 modes through each form", () => {
    for (let value = 0; value <= 0o7777; value += 1) {
      expect(mode(toOctal(value)).mode).toBe(value);
      expect(mode(toSymbolic(value)).mode).toBe(value);
      expect(mode(toClauses(value)).mode).toBe(value);
    }
  });
});

describe("symbolic changes work on the mode before them, as chmod does", () => {
  it("+ and - change only what they name", () => {
    const first = mode("u+x", 0o644);
    expect(first).toMatchObject({ mode: 0o744, relative: true });
    expect(mode("go-w", 0o666).mode).toBe(0o644);
    expect(mode("a+x", 0o644).mode).toBe(0o755);
    expect(mode("u+rw,g-r,o=", 0o444).mode).toBe(0o600);
  });

  it("= on some classes leaves the others", () => {
    expect(mode("u=rwx", 0o644)).toMatchObject({ mode: 0o744, relative: true });
    expect(mode("u=rwx,go=r", 0o000)).toMatchObject({ mode: 0o744, relative: false });
  });

  it("= clears the class's special bit unless it names it", () => {
    expect(mode("u=rwx", 0o4755).mode).toBe(0o755);
    expect(mode("o=rx", 0o1777).mode).toBe(0o775);
    expect(mode("g=rxs", 0o755).mode).toBe(0o2755);
  });

  it("copies one class to others", () => {
    expect(mode("go=u", 0o700).mode).toBe(0o777);
    expect(mode("o=g", 0o750).mode).toBe(0o755);
  });

  it("with no who letter it changes all three and says chmod also applies the umask", () => {
    const result = mode("+x", 0o644);
    expect(result.mode).toBe(0o755);
    expect(result.note).toContain("umask");
  });
});

describe("a phone's keyboard starts with a capital", () => {
  it("reads U+x and Rwxr-xr-x, and still refuses the capital X", () => {
    expect(parseMode("U+x", 0o644)).toEqual(parseMode("u+x", 0o644));
    expect(parseMode("A=r", 0o755)).toEqual(parseMode("a=r", 0o755));
    expect(parseMode("Rwxr-xr-x", 0)).toEqual(parseMode("rwxr-xr-x", 0));
    expect(parseMode("X", 0o644).ok).toBe(false);
  });
});

describe("short octal and markers", () => {
  it("reads 1 and 2 digits as chmod does, and says so", () => {
    expect(mode("7")).toMatchObject({ mode: 0o007 });
    expect(mode("75").note).toBe("chmod reads 75 as 075: missing digits on the left are zeros.");
  });

  it("notes the ACL marker of ls -l", () => {
    expect(mode("-rw-r--r--+").note).toContain("ACL");
    expect(mode("-rw-r--r--+").mode).toBe(0o644);
  });
});

describe("refusals", () => {
  it.each([
    ["", "Type a mode, such as 755 or rwxr-xr-x."],
    ["758", `"758" is not octal: each digit is 0 to 7.`],
    ["17555", `"17555" has too many digits: a mode is at most 4, such as 4755.`],
    ["rwxr-xr-w", `"rwxr-xr-w": "w" cannot be at place 9 of the nine permission letters.`],
    ["rxwr-xr-x", `"rxwr-xr-x": "x" cannot be at place 2 of the nine permission letters.`],
    ["u=rwz", `"u=rwz" is not a mode chmod reads. Type 755, rwxr-xr-x or u=rwx,g=rx,o=rx.`],
  ])("%s", (text, error) => {
    expect(parseMode(text, 0)).toEqual({ ok: false, error });
  });

  it("refuses X, which depends on the file", () => {
    const result = parseMode("a+X", 0o644);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("depends on the file itself");
  });

  it("refuses text over the limit", () => {
    expect(parseMode("u+x,".repeat(MAX_CHARS), 0).ok).toBe(false);
  });
});

describe("words and warnings", () => {
  it("describes each class", () => {
    expect(describeMode(0o750)).toEqual([
      "Owner: read, write and execute.",
      "Group: read and execute.",
      "Others: no access.",
    ]);
    expect(describeMode(0o1777).at(-1)).toContain("only a file's owner can delete");
  });

  it("warns about world-writable modes and capital S", () => {
    expect(warnings(0o644)).toEqual([]);
    expect(warnings(0o777)[0]).toContain("Others can write");
    expect(warnings(0o4644)).toEqual([
      "A capital S means setuid or setgid is set without execute, so it has no effect on a file.",
    ]);
    expect(warnings(0o4777)).toHaveLength(2);
  });

  it("bit() and the presets", () => {
    expect(bit("u", "r") | bit("g", "x") | bit("o", "w")).toBe(0o412);
    expect(PRESETS.map((preset) => toOctal(preset.mode))).toEqual([
      "644",
      "755",
      "600",
      "700",
      "664",
      "775",
    ]);
    expect(SETUID | SETGID | STICKY).toBe(0o7000);
  });
});
