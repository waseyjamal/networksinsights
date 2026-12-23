import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Every advisory that pnpm audit ignores, with the last day the ignore may stay.
// A new ignore needs an owner-approved ADR and a date here.
const recheckBy: Record<string, string> = {
  // css-what 7.0.0 through astro > svgo 4.1.0; the fix is only in css-what 8.1.0 (ADR 0078).
  "GHSA-2xp8-p559-r942": "2027-01-08",
  "GHSA-4x64-245j-54h4": "2027-01-08",
  "GHSA-9j36-46c5-8qff": "2027-01-08",
  // domutils 3.2.2 through astro > svgo > css-select; the fix is only in domutils 4.1.0 (ADR 0089).
  "GHSA-42h4-gpjh-8xhf": "2027-01-08",
  "GHSA-67qx-9g9r-35qr": "2027-01-08",
  "GHSA-qx47-vpjg-465w": "2027-01-08",
  "GHSA-f3vc-4w2g-4762": "2027-01-08",
  "GHSA-5pwf-qwq7-cwxj": "2027-01-08",
  "GHSA-pvqx-4ghw-x6gp": "2027-01-08",
};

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
