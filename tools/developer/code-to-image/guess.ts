// Which language a piece of code is in (ADR 0099). highlight.js has a guess of its own, which is often
// wrong for a short piece: it counts words. So the plain signs of the common languages come first, and
// its guess is asked only when none is there. Pure.

import type { LanguageId } from "./logic";

const SHEBANGS: readonly (readonly [RegExp, LanguageId])[] = [
  [/python/, "python"],
  [/node|deno|bun/, "javascript"],
  [/perl/, "perl"],
  [/ruby/, "ruby"],
  [/php/, "php"],
  [/sh\b/, "bash"],
];

const isJson = (code: string) => {
  if (!/^\s*[[{]/.test(code)) return false;
  try {
    JSON.parse(code);
    return true;
  } catch {
    return false;
  }
};

/** Every line is empty, a comment, a list entry, or a name with a colon. */
const isYaml = (code: string) => {
  const lines = code.split("\n").filter((line) => line.trim() !== "" && !/^\s*#/.test(line));
  return (
    lines.filter((line) => /^\s*(?:- )?["']?[\w./-]+["']?:(?:\s|$)/.test(line)).length >= 2 &&
    lines.every((line) => /^\s*(?:- |---$|["']?[\w./-]+["']?:(?:\s|$))/.test(line))
  );
};

/** From the surest sign to the least; the first that fits decides. */
const SIGNS: readonly (readonly [LanguageId, (code: string) => boolean])[] = [
  ["php", (code) => /<\?php/.test(code)],
  ["diff", (code) => /^(?:diff --git |@@ -\d+)/m.test(code)],
  ["json", isJson],
  ["xml", (code) => /^\s*<(?:!doctype|!--|\?xml|[a-z][\w:-]*(?:\s[^<]*)?\/?>)/i.test(code)],
  [
    "dockerfile",
    (code) => /^FROM \S+/m.test(code) && /^(?:RUN|CMD|COPY|ENTRYPOINT|WORKDIR|ENV) /m.test(code),
  ],
  [
    "sql",
    (code) =>
      /^\s*(?:--[^\n]*\n\s*)*(?:select\s[\s\S]*\bfrom\s|insert\s+into\s|update\s+\S+\s+set\s|delete\s+from\s|(?:create|alter|drop)\s+(?:table|view|index|database)\s|with\s+\w+\s+as\s*\()/i.test(
        code,
      ),
  ],
  [
    "cpp",
    (code) => /\bstd::|#include <(?:iostream|vector|string|map|memory|algorithm)>/.test(code),
  ],
  ["objectivec", (code) => /^\s*(?:@interface|@implementation|#import [<"])/m.test(code)],
  ["c", (code) => /^\s*#include [<"]/m.test(code)],
  ["csharp", (code) => /^\s*using [\w.]+;/m.test(code) || /\bConsole\.Write(?:Line)?\(/.test(code)],
  [
    "java",
    (code) => /^import (?:static )?java|\bpublic static void main\b|\bSystem\.out\./m.test(code),
  ],
  [
    "go",
    (code) => /^package \w+\s*$/m.test(code) || (/^func /m.test(code) && /:=|\berror\b/.test(code)),
  ],
  [
    "rust",
    (code) =>
      /\bfn \w+/.test(code) && /\blet mut\b|\bimpl\b|\bpub\b|\w!\(|&(?:mut|str)\b|->/.test(code),
  ],
  ["kotlin", (code) => /\bfun (?:\w+\.)?\w+\(/.test(code)],
  [
    "swift",
    (code) =>
      /^import (?:SwiftUI|Foundation|UIKit)\b/m.test(code) ||
      /\bfunc \w+\([^)]*\)(?: throws)?(?: -> \S+)? \{/.test(code),
  ],
  ["graphql", (code) => /^\s*(?:query|mutation|subscription|fragment)\b[^=;]*\{/.test(code)],
  ["dart", (code) => /^import 'package:|\bWidget build\(/m.test(code)],
  ["scala", (code) => /^\s*(?:case class|object) \w+|\bdef \w+[^\n]*=\s*(?:\{|$)/m.test(code)],
  [
    "python",
    (code) =>
      /^\s*(?:async )?(?:def|class|if|for|while|with)\b[^\n;{]*:\s*(?:#.*)?$/m.test(code) ||
      /^from [\w.]+ import /m.test(code),
  ],
  [
    "ruby",
    (code) => /^\s*end\s*$/m.test(code) && /^\s*(?:def|class|module) \w|\bdo \|/m.test(code),
  ],
  [
    "typescript",
    (code) =>
      /^\s*(?:export )?(?:interface \w+[^\n]*\{|type \w+[^\n]*=|enum \w+ \{)/m.test(code) ||
      (/\b(?:const|let|function|import|export|class)\b|=>/.test(code) &&
        /[\w)\]?]: ?(?:string|number|boolean|void|unknown|any|never|Promise<|Record<|Array<)/.test(
          code,
        )),
  ],
  [
    "javascript",
    (code) =>
      /\b(?:const|let) [\w[{][^\n]*=|=>|\bfunction\b[^\n]*\{|\bconsole\.log\(|\brequire\(|^import [^\n]* from ["']/m.test(
        code,
      ),
  ],
  ["powershell", (code) => /\b(?:Get|Set|New|Remove|Write|Import)-[A-Z]\w+/.test(code)],
  ["css", (code) => /^[^\n{};]+\{\s*(?:\/\*[^\n]*\n\s*)?[\w-]+:\s*[^\n{};]+;/m.test(code)],
  ["yaml", isYaml],
  [
    "bash",
    (code) =>
      /^\s*(?:\$ )?(?:sudo|apt|apt-get|npm|pnpm|yarn|git|cd|echo|export|curl|docker|pip|mkdir) /m.test(
        code,
      ),
  ],
];

/** The language the signs point at, or null when there is no sure one. */
export function guessLanguage(code: string): LanguageId | null {
  const shebang = /^#!([^\n]*)/.exec(code)?.[1];
  if (shebang) {
    const found = SHEBANGS.find(([name]) => name.test(shebang));
    if (found) return found[1];
  }
  return SIGNS.find(([, fits]) => fits(code))?.[0] ?? null;
}
