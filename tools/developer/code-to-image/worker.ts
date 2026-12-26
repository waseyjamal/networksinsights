import {
  backdropFor,
  layOut,
  paintBackdrop,
  type Rect,
  safeScale,
} from "@networksinsights/tool-sdk/backdrop";
import { FONT_FILES } from "@networksinsights/tool-sdk/pdf-fonts";
import { fontBytes } from "@networksinsights/tool-sdk/print-worker";
import { defineWorker, ToolError } from "@networksinsights/tool-sdk/worker";
import hljs from "highlight.js/lib/core";
import bash from "highlight.js/lib/languages/bash";
import c from "highlight.js/lib/languages/c";
import cpp from "highlight.js/lib/languages/cpp";
import csharp from "highlight.js/lib/languages/csharp";
import css from "highlight.js/lib/languages/css";
import dart from "highlight.js/lib/languages/dart";
import diff from "highlight.js/lib/languages/diff";
import dockerfile from "highlight.js/lib/languages/dockerfile";
import go from "highlight.js/lib/languages/go";
import graphql from "highlight.js/lib/languages/graphql";
import ini from "highlight.js/lib/languages/ini";
import java from "highlight.js/lib/languages/java";
import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import kotlin from "highlight.js/lib/languages/kotlin";
import lua from "highlight.js/lib/languages/lua";
import makefile from "highlight.js/lib/languages/makefile";
import markdown from "highlight.js/lib/languages/markdown";
import objectivec from "highlight.js/lib/languages/objectivec";
import perl from "highlight.js/lib/languages/perl";
import php from "highlight.js/lib/languages/php";
import plaintext from "highlight.js/lib/languages/plaintext";
import powershell from "highlight.js/lib/languages/powershell";
import python from "highlight.js/lib/languages/python";
import r from "highlight.js/lib/languages/r";
import ruby from "highlight.js/lib/languages/ruby";
import rust from "highlight.js/lib/languages/rust";
import scala from "highlight.js/lib/languages/scala";
import sql from "highlight.js/lib/languages/sql";
import swift from "highlight.js/lib/languages/swift";
import typescript from "highlight.js/lib/languages/typescript";
import vbnet from "highlight.js/lib/languages/vbnet";
import xml from "highlight.js/lib/languages/xml";
import yaml from "highlight.js/lib/languages/yaml";
import { guessLanguage } from "./guess";
import {
  checkSettings,
  cleanCode,
  codeBox,
  type Job,
  type JobResult,
  LANGUAGE_IDS,
  type LanguageId,
  MESSAGES,
  markedLines,
  readPieces,
  rowsOf,
  SHARPNESS,
  unitFor,
} from "./logic";
import { THEMES } from "./themes";

// The Web Worker of "Code to Image Converter" (ADR 0099). highlight.js finds what each word of the
// code is; `readPieces` turns that into coloured pieces, and an OffscreenCanvas draws them in Noto Sans
// Mono, so the picture looks the same on every device. The code never leaves the device.

const GRAMMARS: Readonly<Record<LanguageId, Parameters<typeof hljs.registerLanguage>[1]>> = {
  bash,
  c,
  cpp,
  csharp,
  css,
  dart,
  diff,
  dockerfile,
  go,
  graphql,
  ini,
  java,
  javascript,
  json,
  kotlin,
  lua,
  makefile,
  markdown,
  objectivec,
  perl,
  php,
  plaintext,
  powershell,
  python,
  r,
  ruby,
  rust,
  scala,
  sql,
  swift,
  typescript,
  vbnet,
  xml,
  yaml,
};
for (const id of LANGUAGE_IDS) hljs.registerLanguage(id, GRAMMARS[id]);

const FONT = "NI Code";
let font: Promise<void> | undefined;
/** Noto Sans Mono for this worker's canvases; the device's own fonts fill in what it lacks. */
function loadFont(): Promise<void> {
  font ??= fontBytes(FONT_FILES.mono)
    .then(async (bytes) => {
      const face = new FontFace(FONT, bytes as Uint8Array<ArrayBuffer>);
      await face.load();
      (self as unknown as { fonts: FontFaceSet }).fonts.add(face);
    })
    .catch((caught) => {
      font = undefined;
      throw caught;
    });
  return font;
}

/** The guess of highlight.js. The start of a long text says what language it is: trying all of them on all of it is slow. */
const GUESS_FROM = 4000;
function languageOf(code: string): LanguageId {
  const found = hljs.highlightAuto(
    code.slice(0, GUESS_FROM),
    LANGUAGE_IDS.filter((id) => id !== "plaintext"),
  );
  return LANGUAGE_IDS.find((id) => id === found.language) ?? "plaintext";
}

defineWorker<Job, JobResult>(async (job, { signal }) => {
  const [problem] = Object.values(checkSettings(job));
  if (problem) throw new ToolError(problem);
  const code = cleanCode(job.code, job.tab);
  const language =
    job.language === "auto" ? (guessLanguage(code) ?? languageOf(code)) : job.language;
  const lines = readPieces(hljs.highlight(code, { language, ignoreIllegals: true }).value);
  const marked = markedLines(job.marked, lines.length);
  const rows = rowsOf(lines, marked.ok ? marked.lines : new Set(), job.wrap);
  signal.throwIfAborted();

  if (typeof OffscreenCanvas === "undefined") throw new ToolError(MESSAGES.noPicture);
  await loadFont();
  const theme = THEMES[job.theme];
  const measuring = new OffscreenCanvas(1, 1).getContext("2d");
  if (!measuring) throw new ToolError(MESSAGES.noPicture);
  const { letter } = codeBox(rows, 0, job);
  const family = `"${FONT}", monospace`;
  measuring.font = `${letter}px ${family}`;
  const widthOf = (text: string) => measuring.measureText(text).width;
  const widest = Math.max(
    ...rows.map(({ pieces }) => pieces.reduce((sum, { text }) => sum + widthOf(text), 0)),
  );
  const box = codeBox(rows, widest, job);
  const backdrop = backdropFor(job.backdrop);
  const layout = layOut(box, backdrop, unitFor(job.size));
  const scale = safeScale(layout.width, layout.height, SHARPNESS);
  const canvas = new OffscreenCanvas(
    Math.max(1, Math.floor(layout.width * scale)),
    Math.max(1, Math.floor(layout.height * scale)),
  );
  const context = canvas.getContext("2d");
  if (!context) throw new ToolError(MESSAGES.noPicture);
  context.scale(scale, scale);

  const paintCode = (area: Rect) => {
    context.font = `${letter}px ${family}`;
    context.textBaseline = "middle";
    for (const [index, row] of rows.entries()) {
      const top = area.y + box.edge + index * box.line;
      const middle = top + box.line / 2;
      if (row.marked) {
        context.fillStyle = theme.mark;
        context.fillRect(area.x, top, area.width, box.line);
      }
      if (job.numbers && row.number !== null) {
        context.fillStyle = theme.inks.comment;
        context.textAlign = "right";
        context.fillText(String(row.number), area.x + box.edge + box.gutter - letter * 1.2, middle);
      }
      context.textAlign = "left";
      let x = area.x + box.edge + box.gutter;
      for (const { text, ink } of row.pieces) {
        context.fillStyle = theme.inks[ink];
        context.fillText(text, x, middle);
        x += widthOf(text);
      }
    }
  };
  paintBackdrop(context, layout, backdrop, { scale, family, behind: theme.ground }, paintCode);
  signal.throwIfAborted();
  const picture = await canvas.convertToBlob({ type: "image/png" });
  return {
    picture,
    width: canvas.width,
    height: canvas.height,
    language,
    reduced: scale < SHARPNESS * 0.99,
  };
});
