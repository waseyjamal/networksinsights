// An .eml file as an email: the MIME format every mail program writes (RFC 5322, 2045 to 2049, 2231).
// Bodies nested in each other and the number of parts are bounded. Pure.

import {
  type Attachment,
  bytesOfLatin1,
  decodeBase64,
  decodeText,
  type Email,
  EmailProblem,
  emptyEmail,
  latin1,
  type Person,
} from "./email";

const MAX_DEPTH = 20;
const MAX_PARTS = 2000;

type Headers = Map<string, string[]>;

/** The lines of the headers and where the body starts. */
function splitHeaders(text: string): { headers: Headers; raw: string; body: number } {
  const headers: Headers = new Map();
  let at = 0;
  let name = "";
  let value = "";
  const keep = () => {
    if (name === "") return;
    const list = headers.get(name);
    if (list) list.push(value.trim());
    else headers.set(name, [value.trim()]);
  };
  while (at < text.length) {
    const end = text.indexOf("\n", at);
    const stop = end === -1 ? text.length : end;
    const line = text.slice(at, stop).replace(/\r$/, "");
    const next = end === -1 ? text.length : end + 1;
    if (line === "") {
      at = next;
      break;
    }
    if (/^[ \t]/.test(line)) value += ` ${line.trim()}`;
    else {
      const colon = line.indexOf(":");
      // A line that is no header, before any header: the body starts here.
      if (colon < 1 || /\s/.test(line.slice(0, colon).trimEnd())) {
        if (name === "" || !/^>?From /.test(line)) break;
      } else {
        keep();
        name = line.slice(0, colon).trim().toLowerCase();
        value = line.slice(colon + 1);
      }
    }
    at = next;
  }
  keep();
  return { headers, raw: text.slice(0, at).trim(), body: at };
}

/** Quoted-printable text as bytes; "_" is a space in a header word. */
function decodeQuoted(text: string, inHeader = false): Uint8Array<ArrayBuffer> {
  const joined = text.replace(/[ \t]+(\r?\n)/g, "$1").replace(/=\r?\n/g, "");
  return bytesOfLatin1(
    (inHeader ? joined.replace(/_/g, " ") : joined).replace(
      /=([0-9a-fA-F]{2})/g,
      (_, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)),
    ),
  );
}

/** Raw 8-bit text in a header: UTF-8 when it is that, else Windows-1252. */
function decodeRaw(text: string): string {
  if (!/[\x80-\xff]/.test(text)) return text;
  const bytes = bytesOfLatin1(text);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return decodeText(bytes, "windows-1252");
  }
}

/** A header's words, with "=?UTF-8?B?…?=" read. Words cut in two halves are joined as bytes. */
export function decodeWords(text: string): string {
  const pattern = /=\?([^?\s]+)\?([bBqQ])\?([^?]*)\?=(?:\s+(?==\?))?/g;
  let out = "";
  let last = 0;
  let held: { charset: string; bytes: number[] } | null = null;
  const flush = () => {
    if (held) out += decodeText(Uint8Array.from(held.bytes), held.charset);
    held = null;
  };
  for (const match of text.matchAll(pattern)) {
    const [whole, charset = "", kind = "", data = ""] = match;
    if (match.index > last) {
      flush();
      out += decodeRaw(text.slice(last, match.index));
    }
    const name = charset.replace(/\*.*$/, "").toLowerCase();
    if (held && (held as { charset: string }).charset !== name) flush();
    held ??= { charset: name, bytes: [] };
    const bytes = /b/i.test(kind) ? decodeBase64(bytesOfLatin1(data)) : decodeQuoted(data, true);
    for (const byte of bytes) held.bytes.push(byte);
    last = match.index + whole.length;
  }
  flush();
  return out + decodeRaw(text.slice(last));
}

/** "text/html; charset=utf-8; name*0*=…" as its value and its parameters. */
export function parseValue(header: string): { value: string; params: Map<string, string> } {
  const parts: string[] = [];
  let quoted = false;
  let part = "";
  for (let at = 0; at < header.length; at++) {
    const char = header[at] ?? "";
    if (char === "\\" && quoted) {
      part += char + (header[++at] ?? "");
      continue;
    }
    if (char === '"') quoted = !quoted;
    if (char === ";" && !quoted) {
      parts.push(part);
      part = "";
    } else part += char;
  }
  parts.push(part);
  const value = (parts.shift() ?? "")
    .replace(/\([^)]*\)/g, "")
    .trim()
    .toLowerCase();
  const params = new Map<string, string>();
  const pieces = new Map<string, { index: number; text: string; coded: boolean }[]>();
  for (const one of parts) {
    const equals = one.indexOf("=");
    if (equals === -1) continue;
    const name = one.slice(0, equals).trim().toLowerCase();
    let text = one.slice(equals + 1).trim();
    if (text.startsWith('"')) text = text.replace(/^"|"$/g, "").replace(/\\(.)/g, "$1");
    // RFC 2231: a long value in numbered pieces, and values with their own character set.
    const long = /^([^*]+)\*(?:(\d+)(\*)?)?$/.exec(name);
    if (long) {
      const list = pieces.get(long[1] ?? "") ?? [];
      list.push({
        index: Number(long[2] ?? 0),
        text,
        coded: long[2] === undefined || long[3] === "*",
      });
      pieces.set(long[1] ?? "", list);
    } else params.set(name, decodeWords(text));
  }
  for (const [name, list] of pieces) {
    list.sort((a, b) => a.index - b.index);
    let charset = "";
    let bytes = "";
    list.forEach((piece, index) => {
      let { text } = piece;
      if (piece.coded && index === 0) {
        const named = /^([^']*)'[^']*'/.exec(text);
        if (named) {
          charset = named[1] ?? "";
          text = text.slice(named[0].length);
        }
      }
      bytes += piece.coded
        ? text.replace(/%([0-9a-fA-F]{2})/g, (_, hex: string) =>
            String.fromCharCode(Number.parseInt(hex, 16)),
          )
        : text;
    });
    params.set(name, charset ? decodeText(bytesOfLatin1(bytes), charset) : decodeRaw(bytes));
  }
  return { value, params };
}

/** "Asha Rao <asha@example.com>, Team: ravi@example.com;" as people. */
export function parsePeople(header: string): Person[] {
  const parts: string[] = [];
  let quoted = false;
  let angle = false;
  let round = 0;
  let part = "";
  for (let at = 0; at < header.length; at++) {
    const char = header[at] ?? "";
    if (char === "\\" && quoted) {
      part += char + (header[++at] ?? "");
      continue;
    }
    if (char === '"' && round === 0) quoted = !quoted;
    else if (!quoted) {
      if (char === "(") round++;
      else if (char === ")") round = Math.max(0, round - 1);
      else if (char === "<") angle = true;
      else if (char === ">") angle = false;
      else if (round === 0 && !angle && (char === "," || char === ";")) {
        parts.push(part);
        part = "";
        continue;
      } else if (round === 0 && !angle && char === ":") {
        // The name of a group of people.
        part = "";
        continue;
      }
    }
    part += char;
  }
  parts.push(part);
  return parts.flatMap((one): Person[] => {
    const text = one.trim();
    if (text === "") return [];
    const plain = (name: string) =>
      decodeWords(
        name
          .trim()
          .replace(/^"([\s\S]*)"$/, "$1")
          .replace(/\\(.)/g, "$1"),
      ).trim();
    const match = /^([\s\S]*)<([^<>]*)>[^<>]*$/.exec(text);
    if (match) return [{ name: plain(match[1] ?? ""), address: (match[2] ?? "").trim() }];
    const comment = /^(\S+)\s*\(([^)]*)\)$/.exec(text);
    if (comment) return [{ name: plain(comment[2] ?? ""), address: comment[1] ?? "" }];
    return [text.includes("@") ? { name: "", address: text } : { name: plain(text), address: "" }];
  });
}

export function parseDate(text: string): string | null {
  const time = Date.parse(
    text
      .replace(/\([^)]*\)/g, " ")
      .replace(/\s+/g, " ")
      .trim(),
  );
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

/** The parts between the boundary lines of a multipart body. */
function splitParts(body: string, boundary: string): string[] {
  const parts: string[] = [];
  const line = `--${boundary}`;
  let start = -1;
  let at = body.startsWith(line) ? 0 : body.indexOf(`\n${line}`);
  while (at !== -1) {
    const from = body[at] === "\n" ? at + 1 : at;
    if (start !== -1) parts.push(body.slice(start, at).replace(/\r$/, ""));
    const end = body.indexOf("\n", from);
    if (body.startsWith("--", from + line.length)) return parts;
    if (end === -1) return parts;
    start = end + 1;
    at = body.indexOf(`\n${line}`, end);
  }
  // A mail cut off in the middle has no closing line: its last part still counts.
  if (start !== -1) parts.push(body.slice(start));
  return parts;
}

const EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/gif": "gif",
  "application/pdf": "pdf",
  "text/calendar": "ics",
  "text/html": "html",
  "text/plain": "txt",
};

/** Text sent as "format=flowed": lines that end in a space go on in the next one. */
function unflow(text: string, dropSpace: boolean): string {
  const out: string[] = [];
  let open = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/^ /, "");
    const flows = line.endsWith(" ") && line !== "-- ";
    const shown = flows && dropSpace ? line.slice(0, -1) : line;
    if (open && !line.startsWith(">")) out[out.length - 1] += shown;
    else out.push(shown);
    open = flows;
  }
  return out.join("\n");
}

interface Bodies {
  html: string[];
  text: string[];
  attachments: Attachment[];
  parts: number;
  sealed: Email["sealed"];
}

function readPart(source: string, bodies: Bodies, depth: number, relatedTo: string): void {
  if (++bodies.parts > MAX_PARTS) throw new EmailProblem("tooMany");
  const { headers, body: from } = splitHeaders(source);
  const first = (name: string) => headers.get(name)?.[0] ?? "";
  const type = parseValue(first("content-type") || "text/plain");
  const disposition = parseValue(first("content-disposition"));
  const body = source.slice(from);

  const boundary = type.params.get("boundary");
  if (type.value.startsWith("multipart/") && boundary && depth < MAX_DEPTH) {
    if (type.value === "multipart/encrypted") {
      bodies.sealed = "encrypted";
      return;
    }
    const parts = splitParts(body, boundary);
    if (type.value === "multipart/alternative") {
      // The same message in several forms: the words and the HTML are kept, the page shows one.
      const texts = bodies.text.length;
      const htmls = bodies.html.length;
      for (const part of parts) readPart(part, bodies, depth + 1, type.value);
      bodies.text.length = Math.min(bodies.text.length, texts + 1);
      bodies.html.length = Math.min(bodies.html.length, htmls + 1);
      return;
    }
    for (const part of parts) readPart(part, bodies, depth + 1, type.value);
    return;
  }

  const encoding = first("content-transfer-encoding").trim().toLowerCase();
  const bytes =
    encoding === "base64"
      ? decodeBase64(bytesOfLatin1(body))
      : encoding === "quoted-printable"
        ? decodeQuoted(body)
        : bytesOfLatin1(body);
  const name = disposition.params.get("filename") ?? type.params.get("name") ?? "";
  const attached = disposition.value === "attachment" || name !== "";
  if (/pkcs7-mime$/.test(type.value)) {
    bodies.sealed = /signed/.test(type.params.get("smime-type") ?? "") ? "signed" : "encrypted";
  } else if (!attached && (type.value === "text/html" || type.value === "text/plain")) {
    let words = decodeText(bytes, type.params.get("charset") ?? "utf-8");
    if (type.value === "text/html") bodies.html.push(words);
    else {
      if (type.params.get("format")?.toLowerCase() === "flowed")
        words = unflow(words, type.params.get("delsp")?.toLowerCase() === "yes");
      bodies.text.push(words);
    }
    return;
  }

  let message: Email | null = null;
  if (type.value === "message/rfc822" && depth < MAX_DEPTH) {
    try {
      message = readMime(bytes, depth + 1);
    } catch {
      message = null;
    }
  }
  const contentId = first("content-id").trim().replace(/^<|>$/g, "");
  const extension = EXTENSIONS[type.value];
  bodies.attachments.push({
    name:
      name ||
      (message
        ? `${message.subject || "Attached email"}.eml`
        : `attachment${extension ? `.${extension}` : ""}`),
    type: type.value,
    bytes,
    contentId,
    inline:
      disposition.value === "inline" || (relatedTo === "multipart/related" && contentId !== ""),
    message,
  });
}

/** An .eml file as an email. */
export function readMime(file: Uint8Array, depth = 0): Email {
  let text = latin1(file);
  if (text.startsWith("\u00ef\u00bb\u00bf")) text = text.slice(3);
  // A mailbox file starts with a line of its own before the first email.
  text = text.replace(/^(?:\s*\r?\n)*(?:From [^\n]*\n)?/, "");
  const { headers, raw } = splitHeaders(text);
  const known = ["from", "to", "subject", "date", "received", "mime-version", "message-id"];
  if (known.filter((name) => headers.has(name)).length < 2) throw new EmailProblem("notEmail");
  const all = (name: string) => (headers.get(name) ?? []).flatMap(parsePeople);
  const bodies: Bodies = { html: [], text: [], attachments: [], parts: 0, sealed: null };
  readPart(text, bodies, depth, "");
  const first = (name: string) => headers.get(name)?.[0] ?? "";
  return {
    ...emptyEmail(),
    subject: decodeWords(first("subject")),
    from: all("from")[0] ?? all("sender")[0] ?? null,
    to: all("to"),
    cc: all("cc"),
    bcc: all("bcc"),
    date: parseDate(first("date")),
    html: bodies.html.length > 0 ? bodies.html.join("<hr>") : null,
    text: bodies.text.length > 0 ? bodies.text.join("\n\n") : null,
    attachments: bodies.attachments,
    sealed: bodies.html.length + bodies.text.length > 0 ? null : bodies.sealed,
    headers: decodeRaw(raw),
  };
}
