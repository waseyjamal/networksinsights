import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { repoRoot } from "./lib/tools";

// Dependabot never updates a tool library pinned by an ADR (ADR 0076). These are the only
// dependencies of tools/package.json that it may update: they are shared with the rest of the
// repository and carry no ADR pin. Any other ignore entry names the versions it skips, never the
// whole package (ADR 0077).
const SHARED = ["@networksinsights/tool-sdk", "react", "zod"];

interface Entry {
  name: string;
  /** Undefined when the whole package is ignored. */
  versions?: string[];
}

const config = readFileSync(join(repoRoot, ".github", "dependabot.yml"), "utf8");
const entries: Entry[] = [];
for (const line of config.split(/\r?\n/)) {
  const name = /^\s+-\s+dependency-name:\s+"([^"]+)"\s*$/.exec(line)?.[1];
  if (name !== undefined) {
    entries.push({ name });
    continue;
  }
  const versions = /^\s+versions:\s+\[(.*)\]\s*$/.exec(line)?.[1];
  const last = entries.at(-1);
  if (versions !== undefined && last && last.versions === undefined)
    last.versions = [...versions.matchAll(/"([^"]*)"/g)].map((match) => match[1] ?? "");
}
// Whole packages: no `versions`, so Dependabot never offers them.
const ignored = entries.filter((entry) => entry.versions === undefined).map((entry) => entry.name);
const versioned = entries.filter((entry) => entry.versions !== undefined);
const tools = JSON.parse(readFileSync(join(repoRoot, "tools", "package.json"), "utf8"));
const libraries = Object.keys(tools.dependencies).filter((name) => !SHARED.includes(name));

describe("Dependabot skips the ADR-pinned tool libraries", () => {
  it("reads a non-empty ignore list", () => {
    expect(ignored.length).toBeGreaterThan(0);
    const names = entries.map((entry) => entry.name);
    expect(new Set(names).size, "an entry is listed twice").toBe(names.length);
    // Every entry and every versions line was read: none is missed by the patterns above.
    expect(entries).toHaveLength([...config.matchAll(/dependency-name:/g)].length);
    expect(versioned).toHaveLength([...config.matchAll(/^\s+versions:/gm)].length);
  });

  it("ignores every tool library", () => {
    for (const name of libraries)
      expect(ignored, `${name} is in tools/package.json but Dependabot may update it`).toContain(
        name,
      );
  });

  it("ignores no other package as a whole", () => {
    for (const name of ignored)
      expect(libraries, `${name} is ignored but is not a tool library`).toContain(name);
  });

  it("skips only named releases of any other package, so a later one is still offered", () => {
    for (const { name, versions = [] } of versioned) {
      expect(libraries, `${name} is a tool library: ignore it as a whole`).not.toContain(name);
      expect(versions.length, `${name} names no versions`).toBeGreaterThan(0);
      // One minor ("1.65.x") or one exact version: never a range open at the top.
      for (const version of versions)
        expect(version, `${name}: "${version}" is not one minor or one version`).toMatch(
          /^\d+\.\d+\.(x|\d+)$/,
        );
    }
  });

  it("still updates the shared dependencies", () => {
    for (const name of SHARED) expect(entries.map((entry) => entry.name)).not.toContain(name);
  });
});
