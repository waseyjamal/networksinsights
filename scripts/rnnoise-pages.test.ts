import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { checkRnnoisePages, formatRnnoiseReport } from "./lib/rnnoise-pages";

// The RNNoise check (ADR 0083) on small fake builds: the engine may be reached only from Audio
// Noise Remover's page, that page must reach it, and the build must hold it once.

const made: string[] = [];
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function dist(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "ni-rnnoise-"));
  made.push(dir);
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
  return dir;
}

const island = (component: string) =>
  `<astro-island component-url="${component}" renderer-url="/_astro/client.js"></astro-island>`;
const engine = 'const exports = ["rnnoise_create", "rnnoise_process_frame"]; export { exports };';

const good = {
  "_astro/client.js": "export {};",
  "_astro/ui-anr.js":
    'new Worker(new URL("/_astro/worker-anr.js", "" + import.meta.url), { type: "module" });',
  "_astro/worker-anr.js": 'const load = () => import("./rnnoise-abc.js"); export { load };',
  "_astro/rnnoise-abc.js": engine,
  "audio-noise-remover/index.html": island("/_astro/ui-anr.js"),
  "word-counter/index.html": island("/_astro/client.js"),
  "index.html": '<script type="module" src="/_astro/client.js"></script>',
};

describe("checkRnnoisePages", () => {
  it("passes when only the noise remover's page reaches the engine, held in one file", () => {
    const report = checkRnnoisePages(dist(good));
    expect(report).toEqual({
      strayPages: [],
      missing: [],
      copies: ["_astro/rnnoise-abc.js"],
      ok: true,
    });
    expect(formatRnnoiseReport(report)).toBe(
      "RNNoise: only /audio-noise-remover/ can load it, from one file, _astro/rnnoise-abc.js (ADR 0083).",
    );
  });

  it("fails when another page can load the engine, even on demand", () => {
    const report = checkRnnoisePages(
      dist({ ...good, "word-counter/index.html": island("/_astro/ui-anr.js") }),
    );
    expect(report.ok).toBe(false);
    expect(report.strayPages).toEqual(["word-counter/index.html (_astro/rnnoise-abc.js)"]);
    expect(formatRnnoiseReport(report)).toContain("only Audio Noise Remover may");
  });

  it("fails when the page no longer reaches the engine, so the check would be blind", () => {
    const report = checkRnnoisePages(dist({ ...good, "_astro/worker-anr.js": "export {};" }));
    expect(report.ok).toBe(false);
    expect(report.missing).toEqual(["audio-noise-remover/index.html"]);
  });

  it("fails when the engine is bundled twice or is missing", () => {
    const twice = checkRnnoisePages(dist({ ...good, "_astro/worker-anr.js": engine }));
    expect(twice.ok).toBe(false);
    expect(twice.copies).toEqual(["_astro/rnnoise-abc.js", "_astro/worker-anr.js"]);
    const { "_astro/rnnoise-abc.js": _, ...without } = good;
    const none = checkRnnoisePages(dist(without));
    expect(none.ok).toBe(false);
    expect(formatRnnoiseReport(none)).toContain("found: none");
  });
});
