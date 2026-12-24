// What an email is once it is read, whichever file it came in, and the small readers both formats
// share: text in a named character set, base64, and lists of people. Pure.

export interface Person {
  name: string;
  address: string;
}

export interface Attachment {
  name: string;
  /** The media type the email gives, or "". */
  type: string;
  bytes: Uint8Array<ArrayBuffer>;
  /** The name pictures in the message use for it, without brackets, or "". */
  contentId: string;
  /** Shown inside the message, not offered as a file of its own by the sender. */
  inline: boolean;
  /** An email attached to the email. */
  message: Email | null;
}

/** Why the words of a message cannot be shown. */
export type Sealed = "encrypted" | "signed";

export interface Email {
  /** What Outlook calls the item: an email, or something kept in the same kind of file. */
  kind: "email" | "appointment" | "contact" | "task" | "note";
  subject: string;
  from: Person | null;
  to: Person[];
  cc: Person[];
  bcc: Person[];
  /** When it was sent, as an ISO date and time in UTC, or null when the file does not say. */
  date: string | null;
  html: string | null;
  text: string | null;
  attachments: Attachment[];
  /** Facts of an appointment or a contact, in the order they are shown. */
  details: [label: string, value: string][];
  sealed: Sealed | null;
  /** The headers as they arrived, or "". */
  headers: string;
}

export const emptyEmail = (): Email => ({
  kind: "email",
  subject: "",
  from: null,
  to: [],
  cc: [],
  bcc: [],
  date: null,
  html: null,
  text: null,
  attachments: [],
  details: [],
  sealed: null,
  headers: "",
});

/** Thrown when a file is not an email, or is one this tool cannot read. */
export class EmailProblem extends Error {
  readonly problem: "notEmail" | "damaged" | "tooMany";
  constructor(problem: EmailProblem["problem"]) {
    super(problem);
    this.name = "EmailProblem";
    this.problem = problem;
  }
}

/** Bytes as text in the character set named, or Windows-1252 when that name is not known. */
export function decodeText(bytes: Uint8Array, charset: string): string {
  const label = charset
    .trim()
    .toLowerCase()
    .replace(/^cp-?(?=125\d$)/, "windows-");
  try {
    return new TextDecoder(label === "" || label === "us-ascii" ? "utf-8" : label).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

/** Windows code page numbers as the names `TextDecoder` knows. */
export function charsetOfCodePage(page: number): string {
  const known: Record<number, string> = {
    874: "windows-874",
    932: "shift_jis",
    936: "gbk",
    949: "euc-kr",
    950: "big5",
    1200: "utf-16le",
    1201: "utf-16be",
    10000: "macintosh",
    20127: "windows-1252",
    20866: "koi8-r",
    20932: "euc-jp",
    21866: "koi8-u",
    50220: "iso-2022-jp",
    50221: "iso-2022-jp",
    50222: "iso-2022-jp",
    51932: "euc-jp",
    51936: "gbk",
    51949: "euc-kr",
    52936: "gb18030",
    54936: "gb18030",
    65001: "utf-8",
  };
  if (page >= 1250 && page <= 1258) return `windows-${page}`;
  if (page >= 28591 && page <= 28606) return `iso-8859-${page - 28590}`;
  return known[page] ?? "windows-1252";
}

const SIX = (code: number) =>
  code >= 65 && code <= 90
    ? code - 65
    : code >= 97 && code <= 122
      ? code - 71
      : code >= 48 && code <= 57
        ? code + 4
        : code === 43 || code === 45
          ? 62
          : code === 47 || code === 95
            ? 63
            : -1;

/** Base64 as bytes; anything that is not base64 is passed over, as mail programs do. */
export function decodeBase64(source: Uint8Array): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(Math.floor((source.length * 3) / 4) + 3);
  let length = 0;
  let bits = 0;
  let held = 0;
  for (const code of source) {
    const value = SIX(code);
    if (value < 0) {
      // "=" ends one stretch; another may follow it.
      if (code === 61) held = 0;
      continue;
    }
    bits = ((bits << 6) | value) & 0xffffff;
    held += 6;
    if (held >= 8) {
      held -= 8;
      out[length++] = (bits >> held) & 255;
    }
  }
  return out.slice(0, length);
}

export const latin1 = (bytes: Uint8Array): string => {
  let text = "";
  for (let at = 0; at < bytes.length; at += 8192)
    text += String.fromCharCode(...bytes.subarray(at, at + 8192));
  return text;
};
export const bytesOfLatin1 = (text: string): Uint8Array<ArrayBuffer> => {
  const bytes = new Uint8Array(text.length);
  for (let at = 0; at < text.length; at++) bytes[at] = text.charCodeAt(at) & 255;
  return bytes;
};

/** "Asha Rao <asha@example.com>", or whichever half there is. */
export const personText = ({ name, address }: Person): string =>
  name && address && name !== address ? `${name} <${address}>` : name || address;
