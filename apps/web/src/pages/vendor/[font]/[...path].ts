// The Noto fonts of Word to PDF (ADR 0087), copied at build time from the installed
// `@expo-google-fonts/*` packages and served from our own origin, unmodified, each package in a
// folder named after it and its version, with the font licence (OFL-1.1) beside the fonts.
// The folders of other vendored packages are their own routes; this one serves only fonts.

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { APIRoute, GetStaticPaths } from "astro";
import { FONT_PACKAGES, fontFolder } from "../../../config/fonts";

type Props = { file: string };

/** `tools/` depends on the font packages; the build runs from `apps/web`. */
const packageRoot = (name: string) => resolve(process.cwd(), "../../tools/node_modules", name);

export const getStaticPaths = (() =>
  FONT_PACKAGES.flatMap((font) =>
    Object.entries(font.files).map(([from, to]) => ({
      params: { font: fontFolder(font.name), path: `${font.version}/${to}` },
      props: { file: resolve(packageRoot(font.name), from) },
    })),
  )) satisfies GetStaticPaths;

export const GET: APIRoute<Props> = ({ props }) =>
  new Response(readFileSync(props.file), {
    headers: {
      "Content-Type": props.file.endsWith(".ttf") ? "font/ttf" : "text/plain; charset=utf-8",
    },
  });
