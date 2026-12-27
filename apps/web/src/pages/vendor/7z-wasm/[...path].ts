// 7-Zip's WebAssembly for RAR and 7Z Extractor (ADR 0101), copied from the installed 7z-wasm at build
// time and served from our own origin, unmodified and as a separate file: 7-Zip is LGPL-2.1-or-later
// with the unRAR restriction, and keeping it a file of its own lets anyone replace it. Both licences are
// served with it, word for word. The version is in the path, so a new build never reads an old file.

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { APIRoute, GetStaticPaths } from "astro";
import { SEVEN_FILES, SEVEN_VERSION } from "../../../config/seven";

type Props = { file: string };

/** `tools/` depends on 7z-wasm; the build runs from `apps/web`. */
const packageRoot = () => resolve(process.cwd(), "../../tools/node_modules/7z-wasm");

export const getStaticPaths = (() =>
  Object.entries(SEVEN_FILES).map(([from, to]) => ({
    params: { path: `${SEVEN_VERSION}/${to}` },
    props: { file: resolve(packageRoot(), from) },
  }))) satisfies GetStaticPaths;

export const GET: APIRoute<Props> = ({ props }) =>
  new Response(readFileSync(props.file), {
    headers: {
      "Content-Type": props.file.endsWith(".wasm")
        ? "application/wasm"
        : "text/plain; charset=utf-8",
    },
  });
