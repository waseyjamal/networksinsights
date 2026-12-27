import { describe, expect, it } from "vitest";
import { cleanPath, formatSize, uniqueName } from "./archive-names";

describe("names inside an archive", () => {
  it("never lets a path climb out of its folder", () => {
    expect(cleanPath("../../etc/passwd")).toEqual({ path: "etc/passwd", changed: true });
    expect(cleanPath("C:\\Windows\\a.dll").path).toBe("Windows/a.dll");
    expect(cleanPath("/a/./b\u0000.txt").path).toBe("a/b.txt");
    expect(cleanPath("docs/").changed).toBe(false);
  });

  it("numbers a name that is taken, whatever its capitals", () => {
    const taken = new Set<string>();
    expect(
      ["a.txt", "A.txt", "a.txt", ".env", ".env"].map((name) => uniqueName(name, taken)),
    ).toEqual(["a.txt", "A (2).txt", "a (3).txt", ".env", ".env (2)"]);
  });

  it("says sizes as a person reads them", () => {
    expect([1, 512, 1536, 1024 ** 3].map(formatSize)).toEqual([
      "1 byte",
      "512 bytes",
      "1.5 KB",
      "1 GB",
    ]);
  });
});
