// The RNNoise check (ADR 0083): the noise remover's engine, about 3 MB, reaches only the page of
// Audio Noise Remover. Every other page must load none of it, not even on demand, and the build
// must hold it once: @shiguredo/rnnoise-wasm keeps its WebAssembly inline, so a second import of
// it would ship the whole engine twice. `pnpm check:budgets` runs it on the build output.

import { readFileSync } from "node:fs";
import { findIslands, reach, resolveUrl } from "./budgets";
import { list, rel, walk } from "./onnxruntime-pages";

/** A name the engine's JavaScript keeps in every build: the export it calls for each frame. */
export const RNNOISE_SIGNATURE = "rnnoise_process_frame";

/** The pages whose tools run the engine. */
export const RNNOISE_PAGES = ["audio-noise-remover/index.html"];

export interface RnnoiseReport {
  /** Pages, other than the allowed ones, that can load the engine, with the file that holds it. */
  strayPages: string[];
  /** Allowed pages that do not reach the engine: the check itself would be blind. */
  missing: string[];
  /** Every JavaScript file that holds the engine. */
  copies: string[];
  ok: boolean;
}

export function checkRnnoisePages(distDir: string): RnnoiseReport {
  const copies = [...walk(distDir, /\.m?js$/)]
    .filter((path) => readFileSync(path).toString("latin1").includes(RNNOISE_SIGNATURE))
    .map((path) => rel(distDir, path))
    .sort();
  const holds = new Set(copies);

  const strayPages: string[] = [];
  const reached = new Set<string>();
  for (const path of walk(distDir, /\.html$/)) {
    const page = rel(distDir, path);
    const html = readFileSync(path, "utf8");
    const scripts = [
      ...findIslands(html).map((island) => island.component),
      ...[...html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)].map((match) => match[1] ?? ""),
    ];
    for (const url of scripts) {
      const entry = resolveUrl(url, page);
      if (!entry) continue;
      const found = [...reach(distDir, entry, { dynamic: true, assets: true })].find((file) =>
        holds.has(file),
      );
      if (!found) continue;
      if (RNNOISE_PAGES.includes(page)) reached.add(page);
      else strayPages.push(`${page} (${found})`);
      break;
    }
  }

  const missing = RNNOISE_PAGES.filter((page) => !reached.has(page));
  return {
    strayPages: strayPages.sort(),
    missing,
    copies,
    ok: strayPages.length === 0 && missing.length === 0 && copies.length === 1,
  };
}

export function formatRnnoiseReport(report: RnnoiseReport): string {
  if (report.ok) {
    return `RNNoise: only ${list(RNNOISE_PAGES.map((page) => `/${page.replace(/index\.html$/, "")}`))} can load it, from one file, ${report.copies[0]} (ADR 0083).`;
  }
  const lines = ["RNNoise (ADR 0083):"];
  for (const page of report.strayPages) {
    lines.push(`  ${page} can load RNNoise; only Audio Noise Remover may.`);
  }
  for (const page of report.missing) {
    lines.push(
      `  ${page} does not reach RNNoise, so this check cannot see it: update the signature.`,
    );
  }
  if (report.copies.length !== 1) {
    const found = report.copies.length === 0 ? "none" : report.copies.join(", ");
    lines.push(
      `  expected the engine in one JavaScript file, and found: ${found}. Import "@shiguredo/rnnoise-wasm" only from the tool's worker.ts.`,
    );
  }
  return lines.join("\n");
}
