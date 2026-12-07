import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Every advisory that pnpm audit ignores, with the last day the ignore may stay.
// None is ignored now: GHSA-ch52-4w7c-c8xp was withdrawn and its ignore removed (ADR 0075).
// A new ignore needs an owner-approved ADR and a date here.
const recheckBy: Record<string, string> = {};

const workspace = readFileSync(join(import.meta.dirname, "..", "pnpm-workspace.yaml"), "utf8");
const ignored = [...workspace.matchAll(/^\s+-\s+(GHSA-[\w-]+)\s*$/gm)].map(
  (match) => match[1] ?? "",
);

describe("pnpm audit ignores", () => {
  it("lists a re-check date for every ignored advisory", () => {
    for (const ghsa of ignored)
      expect(recheckBy[ghsa], `${ghsa} has no re-check date`).toBeDefined();
  });

  it("fails once an ignore is past its re-check date", () => {
    const today = new Date().toISOString().slice(0, 10);
    for (const ghsa of ignored) {
      expect(
        today <= (recheckBy[ghsa] ?? ""),
        `${ghsa}: re-check passed ${recheckBy[ghsa]}; see the ADR that added the ignore`,
      ).toBe(true);
    }
  });
});
