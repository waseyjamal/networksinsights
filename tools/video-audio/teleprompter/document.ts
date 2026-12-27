// The words of a Word file as the lines of a script (ADR 0101), read with the tool SDK's reader. A
// table gives one line for each cell; headers, footers, pictures and notes are left out. Pure.

import { type Block, type Paragraph, readDocument } from "@networksinsights/tool-sdk/docx";
import type { OfficeProblem } from "@networksinsights/tool-sdk/office";
import { MESSAGES } from "./logic";

function lineOf(paragraph: Paragraph): string {
  let text = "";
  for (const inline of paragraph.inlines) {
    if (inline.kind === "text") text += inline.text;
    else if (inline.kind === "tab") text += " ";
    else if (inline.kind === "break") text += "\n";
  }
  return text;
}

const linesOf = (blocks: readonly Block[]): string[] =>
  blocks.flatMap((block) =>
    block.kind === "paragraph"
      ? [lineOf(block)]
      : block.rows.flatMap((row) => row.cells.flatMap((cell) => linesOf(cell.blocks))),
  );

/** The script in a .docx, given its parts, or the words for why there is none. */
export function scriptOf(
  part: (path: string) => string | null,
): { ok: true; text: string } | { ok: false; message: string } {
  const read = readDocument(part, "");
  if (!read.ok)
    return { ok: false, message: read.problem === "notWord" ? MESSAGES.notText : MESSAGES.damaged };
  const lines = read.document.sections.flatMap((section) => linesOf(section.blocks));
  return {
    ok: true,
    text: lines
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim(),
  };
}

export function packageMessage(problem: OfficeProblem): string {
  switch (problem) {
    case "notZip":
      return MESSAGES.notText;
    case "encrypted":
    case "protected":
      return MESSAGES.protected;
    case "bomb":
    case "tooMany":
    case "tooBig":
    case "zip64":
      return MESSAGES.tooBig;
    default:
      return MESSAGES.damaged;
  }
}
