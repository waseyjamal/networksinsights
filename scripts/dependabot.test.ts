import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { repoRoot } from "./lib/tools";

// Dependabot never updates a tool library pinned by an ADR (ADR 0076). These are the only
// dependencies of tools/package.json that it may update: they are shared with the rest of the
// repository and carry no ADR pin.
const SHARED = ["@networksinsights/tool-sdk", "react", "zod"];

const config = readFileSync(join(repoRoot, ".github", "dependabot.yml"), "utf8");
const ignored = [...config.matchAll(/^\s+-\s+dependency-name:\s+"([^"]+)"\s*$/gm)].map(
  (match) => match[1] ?? "",
);
const tools = JSON.parse(readFileSync(join(repoRoot, "tools", "package.json"), "utf8"));
const libraries = Object.keys(tools.dependencies).filter((name) => !SHARED.includes(name));

describe("Dependabot skips the ADR-pinned tool libraries", () => {
  it("reads a non-empty ignore list", () => {
    expect(ignored.length).toBeGreaterThan(0);
    expect(new Set(ignored).size, "an entry is listed twice").toBe(ignored.length);
  });

  it("ignores every tool library", () => {
    for (const name of libraries)
      expect(ignored, `${name} is in tools/package.json but Dependabot may update it`).toContain(
        name,
      );
  });

  it("ignores nothing else", () => {
    for (const name of ignored)
      expect(libraries, `${name} is ignored but is not a tool library`).toContain(name);
  });

  it("still updates the shared dependencies", () => {
    for (const name of SHARED) expect(ignored).not.toContain(name);
  });
});
