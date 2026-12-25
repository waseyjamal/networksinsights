// The rich text of an Outlook message. Outlook packs it ([MS-OXRTFCP]) and often hides the message's
// HTML inside it ([MS-OXRTFEX]): this file unpacks it and takes that HTML out again, or the plain
// words when there is none. Pure.

import { bytesOfLatin1, charsetOfCodePage, decodeText, latin1 } from "./email";

const DICTIONARY =
  "{\\rtf1\\ansi\\mac\\deff0\\deftab720{\\fonttbl;}{\\f0\\fnil \\froman \\fswiss \\fmodern \\fscript \\fdecor MS Sans SerifSymbolArialTimes New RomanCourier{\\colortbl\\red0\\green0\\blue0\r\n\\par \\pard\\plain\\f0\\fs20\\b\\i\\u\\tab\\tx";
/** More than this is not a message a person wrote. */
const MOST = 64 * 1024 * 1024;

/** Compressed RTF as RTF, or "" when it is not that. */
export function unpackRtf(packed: Uint8Array): string {
  if (packed.length < 16) return "";
  const view = new DataView(packed.buffer, packed.byteOffset, packed.byteLength);
  const size = Math.min(view.getUint32(4, true), MOST);
  const kind = view.getUint32(8, true);
  if (kind === 0x414c454d) return latin1(packed.subarray(16, 16 + size));
  if (kind !== 0x75465a4c) return "";
  const window = new Uint8Array(4096);
  window.set(bytesOfLatin1(DICTIONARY));
  let write = DICTIONARY.length;
  const out = new Uint8Array(size);
  let length = 0;
  let at = 16;
  const put = (byte: number) => {
    if (length < size) out[length++] = byte;
    window[write] = byte;
    write = (write + 1) & 4095;
  };
  while (at < packed.length && length < size) {
    const flags = packed[at++] ?? 0;
    for (let bit = 0; bit < 8 && at < packed.length; bit++) {
      if ((flags >> bit) & 1) {
        const pair = ((packed[at] ?? 0) << 8) | (packed[at + 1] ?? 0);
        at += 2;
        const from = pair >> 4;
        if (from === write) return latin1(out.subarray(0, length));
        for (let step = 0; step < (pair & 15) + 2; step++) put(window[(from + step) & 4095] ?? 0);
      } else put(packed[at++] ?? 0);
    }
  }
  return latin1(out.subarray(0, length));
}

/** The character sets RTF fonts name by number. */
const FONT_CHARSETS: Record<number, number> = {
  0: 1252,
  77: 10000,
  128: 932,
  129: 949,
  134: 936,
  136: 950,
  161: 1253,
  162: 1254,
  163: 1258,
  177: 1255,
  178: 1256,
  186: 1257,
  204: 1251,
  222: 874,
  238: 1250,
};
const SIGNS: Record<string, string> = {
  par: "\r\n",
  line: "\r\n",
  tab: "\t",
  lquote: "\u2018",
  rquote: "\u2019",
  ldblquote: "\u201c",
  rdblquote: "\u201d",
  bullet: "\u2022",
  endash: "\u2013",
  emdash: "\u2014",
  emspace: "\u2003",
  enspace: "\u2002",
};
/** Groups whose words are not the message's. */
const SILENT = new Set([
  "fonttbl",
  "colortbl",
  "stylesheet",
  "info",
  "pict",
  "object",
  "header",
  "footer",
  "headerl",
  "headerr",
  "footerl",
  "footerr",
  "listtable",
  "listoverridetable",
  "generator",
  "themedata",
  "fldinst",
]);

interface Group {
  /** Its words are kept out. */
  silent: boolean;
  /** Inside `\*\htmltag`: words here are the HTML's own tags. */
  tag: boolean;
  /** Between `\htmlrtf` and `\htmlrtf0`: words written for RTF readers only. */
  rtfOnly: boolean;
  /** How many characters stand in for one `\u`. */
  skip: number;
  charset: string;
}

/** What an RTF holds: the HTML it was made from, or else its plain words. */
export function readRtf(rtf: string): { kind: "html" | "text"; content: string } {
  const isHtml = /\\fromhtml1/.test(rtf.slice(0, 4000));
  const codePage = Number(/\\ansicpg(\d+)/.exec(rtf.slice(0, 4000))?.[1] ?? 1252);
  const plain = charsetOfCodePage(codePage);
  const fonts = new Map<number, string>();
  for (const match of rtf.matchAll(/\{\\f(\d+)[^{};]*?\\fcharset(\d+)/g)) {
    const page = FONT_CHARSETS[Number(match[2])];
    if (page !== undefined && !fonts.has(Number(match[1])))
      fonts.set(Number(match[1]), page === 1252 ? plain : charsetOfCodePage(page));
  }

  const out: string[] = [];
  let bytes: number[] = [];
  let group: Group = { silent: false, tag: false, rtfOnly: false, skip: 1, charset: plain };
  const stack: Group[] = [];
  let toSkip = 0;
  const flush = () => {
    if (bytes.length > 0) out.push(decodeText(Uint8Array.from(bytes), group.charset));
    bytes = [];
  };
  const speaks = () => !group.silent && (group.tag || !group.rtfOnly);
  const add = (text: string) => {
    if (!speaks()) return;
    flush();
    out.push(text);
  };

  let at = 0;
  let fresh = false;
  while (at < rtf.length) {
    const char = rtf[at] ?? "";
    if (char === "{") {
      flush();
      stack.push(group);
      group = { ...group };
      at++;
      fresh = true;
      toSkip = 0;
      continue;
    }
    if (char === "}") {
      flush();
      group = stack.pop() ?? group;
      at++;
      fresh = false;
      toSkip = 0;
      continue;
    }
    if (char === "\\") {
      const next = rtf[at + 1] ?? "";
      if (/[a-zA-Z]/.test(next)) {
        let end = at + 1;
        while (/[a-zA-Z]/.test(rtf[end] ?? "")) end++;
        const word = rtf.slice(at + 1, end);
        const from = end;
        if (rtf[end] === "-") end++;
        while (/[0-9]/.test(rtf[end] ?? "")) end++;
        const number = end > from ? Number(rtf.slice(from, end)) : null;
        if (rtf[end] === " ") end++;
        at = end;
        if (word === "bin" && number !== null) {
          at += Math.max(0, number);
          continue;
        }
        const first = fresh;
        fresh = false;
        if (toSkip > 0 && word !== "u") {
          toSkip--;
          continue;
        }
        if (word === "htmlrtf") {
          flush();
          group.rtfOnly = number !== 0;
        } else if (word === "htmltag") {
          flush();
          group.tag = true;
          group.silent = !isHtml;
        } else if (word === "f" && number !== null) {
          flush();
          group.charset = fonts.get(number) ?? plain;
        } else if (word === "plain") {
          flush();
          group.charset = plain;
        } else if (word === "uc" && number !== null) group.skip = Math.max(0, number);
        else if (word === "u" && number !== null) {
          add(String.fromCharCode(number < 0 ? number + 65536 : number));
          toSkip = group.skip;
        } else if (first && SILENT.has(word)) group.silent = true;
        else if (word === "cell") add("\t");
        else if (word === "row") add("\r\n");
        else if (SIGNS[word] !== undefined) add(SIGNS[word] ?? "");
        continue;
      }
      if (next === "'") {
        const byte = Number.parseInt(rtf.slice(at + 2, at + 4), 16);
        at += 4;
        fresh = false;
        if (toSkip > 0) toSkip--;
        else if (speaks() && Number.isFinite(byte)) bytes.push(byte);
        continue;
      }
      at += 2;
      if (next === "*") {
        // An optional group: only the HTML's own tags are of use here.
        if (!rtf.startsWith("\\htmltag", at)) group.silent = true;
        continue;
      }
      fresh = false;
      if (toSkip > 0) toSkip--;
      else if (next === "~") add("\u00a0");
      else if (next === "_") add("\u2011");
      else if (next === "\r" || next === "\n") add("\r\n");
      else if (next === "\\" || next === "{" || next === "}") {
        if (speaks()) bytes.push(next.charCodeAt(0));
      }
      continue;
    }
    at++;
    if (char === "\r" || char === "\n") continue;
    fresh = false;
    if (toSkip > 0) toSkip--;
    else if (speaks()) bytes.push(char.charCodeAt(0) & 255);
  }
  flush();
  return { kind: isHtml ? "html" : "text", content: out.join("") };
}
