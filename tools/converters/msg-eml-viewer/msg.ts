// An Outlook .msg file as an email ([MS-OXMSG], [MS-OXPROPS]): a compound file whose streams are the
// properties of the message, its recipients and its attachments. Pure.

import { type CfbEntry, openCfb } from "./cfb";
import {
  type Attachment,
  charsetOfCodePage,
  decodeText,
  type Email,
  EmailProblem,
  emptyEmail,
  type Person,
} from "./email";
import { parsePeople, readMime } from "./mime";
import { readRtf, unpackRtf } from "./rtf";

const MAX_DEPTH = 10;
/** The parent's header in a properties stream: longer at the top than in an attached email. */
const HEADER = { top: 32, inner: 24, part: 8 } as const;

/** The properties of a message, a recipient or an attachment, by their number. */
interface Properties {
  text(...ids: number[]): string;
  bytes(id: number): Uint8Array<ArrayBuffer> | null;
  number(id: number): number | null;
  time(...ids: number[]): string | null;
}

function readProperties(entry: CfbEntry, header: number, charset: string | null): Properties {
  const streams = new Map<string, CfbEntry>();
  let fixed: Uint8Array<ArrayBuffer> = new Uint8Array(0);
  for (const child of entry.children()) {
    const name = child.name.toUpperCase();
    const match = /^__SUBSTG1\.0_([0-9A-F]{4})([0-9A-F]{4})$/.exec(name);
    if (match && !child.isStorage) streams.set(`${match[1]}${match[2]}`, child);
    else if (name === "__PROPERTIES_VERSION1.0") fixed = child.bytes();
  }
  const key = (id: number) => id.toString(16).toUpperCase().padStart(4, "0");
  const view = new DataView(fixed.buffer, fixed.byteOffset, fixed.byteLength);
  /** Where the value of a property kept in the table itself is, and its type. */
  const values = new Map<number, { type: number; at: number }>();
  for (let at = header; at + 16 <= fixed.length; at += 16)
    values.set(view.getUint16(at + 2, true), { type: view.getUint16(at, true), at: at + 8 });
  const number = (id: number) => {
    const found = values.get(id);
    if (!found) return null;
    if (found.type === 0x0002) return view.getInt16(found.at, true);
    return found.type === 0x0003 || found.type === 0x000b ? view.getInt32(found.at, true) : null;
  };
  // Text kept one byte a letter is in the character set of the message, not of this device.
  const page = number(0x3ffd) ?? number(0x3fde);
  const eight =
    page === null || page === 1200 ? (charset ?? "windows-1252") : charsetOfCodePage(page);
  /** Some programs name UTF-8 and write Windows-1252. */
  const read = (bytes: Uint8Array) => {
    if (eight !== "utf-8") return decodeText(bytes, eight);
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      return decodeText(bytes, "windows-1252");
    }
  };
  const clean = (text: string) => text.replace(/\0+$/, "");
  return {
    text(...ids) {
      for (const id of ids) {
        const wide = streams.get(`${key(id)}001F`);
        if (wide) {
          const text = clean(new TextDecoder("utf-16le").decode(wide.bytes()));
          if (text !== "") return text;
        }
        const narrow = streams.get(`${key(id)}001E`);
        if (narrow) {
          const text = clean(read(narrow.bytes()));
          if (text !== "") return text;
        }
      }
      return "";
    },
    bytes(id) {
      return (streams.get(`${key(id)}0102`) ?? streams.get(`${key(id)}001E`))?.bytes() ?? null;
    },
    number,
    time(...ids) {
      for (const id of ids) {
        const found = values.get(id);
        if (found?.type !== 0x0040) continue;
        // Tenths of a microsecond since 1601.
        const ticks = view.getBigUint64(found.at, true);
        const ms = Number(ticks / 10_000n) - 11_644_473_600_000;
        if (ticks > 0n && ms > -11_644_473_600_000 && ms < 8.64e15)
          return new Date(ms).toISOString();
      }
      return null;
    },
  };
}

/** The numbers this file gives to properties that Outlook knows by name (its "named properties"). */
function namedProperties(root: CfbEntry): Map<number, number> {
  const found = new Map<number, number>();
  const folder = root.children().find((child) => /^__nameid_version1\.0$/i.test(child.name));
  const stream = folder?.children().find((child) => /^__substg1\.0_00030102$/i.test(child.name));
  if (!stream) return found;
  const bytes = stream.bytes();
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let at = 0; at + 8 <= bytes.length; at += 8) {
    // An even number means the name is itself a number, not a string.
    if (view.getUint16(at + 4, true) & 1) continue;
    found.set(view.getUint32(at, true), 0x8000 + view.getUint16(at + 6, true));
  }
  return found;
}

const isAddress = (text: string) => /^[^\s@]+@[^\s@]+$/.test(text);

/** Exchange writes its own kind of address, which means nothing outside: only a real one is shown. */
function person(name: string, ...addresses: string[]): Person | null {
  const address = addresses.find(isAddress) ?? (isAddress(name) ? name : "");
  const shown = name.replace(/^'(.*)'$/, "$1");
  return shown === "" && address === "" ? null : { name: shown === address ? "" : shown, address };
}

/** An object identifier of a signed or an encrypted message, as its bytes: 1.2.840.113549.1.7.x */
function holdsSealed(bytes: Uint8Array, kind: number): boolean {
  const mark = [0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x07, kind];
  for (let at = 0; at < Math.min(200, bytes.length - mark.length); at++)
    if (mark.every((byte, index) => bytes[at + index] === byte)) return true;
  return false;
}

const kindOf = (messageClass: string): Email["kind"] =>
  /^IPM\.(?:Appointment|Schedule|OLE\.CLASS)/i.test(messageClass)
    ? "appointment"
    : /^IPM\.Contact/i.test(messageClass)
      ? "contact"
      : /^IPM\.(?:Task|Todo)/i.test(messageClass)
        ? "task"
        : /^IPM\.(?:StickyNote|Activity)/i.test(messageClass)
          ? "note"
          : "email";

function readMessage(
  entry: CfbEntry,
  names: ReadonlyMap<number, number>,
  charset: string | null,
  depth: number,
): Email {
  const own = readProperties(entry, depth === 0 ? HEADER.top : HEADER.inner, charset);
  const email = emptyEmail();
  const messageClass = own.text(0x001a);
  email.kind = kindOf(messageClass);
  email.subject = own.text(0x0037, 0x0e1d);
  email.headers = own.text(0x007d).trim();
  email.date = own.time(0x0039, 0x0e06, 0x3007);
  email.from =
    person(
      own.text(0x0042, 0x0c1a),
      own.text(0x5d02),
      own.text(0x5d01),
      own.text(0x0065),
      own.text(0x0c1f),
    ) ?? null;
  // The address may stand only in the headers the message came with.
  if (email.from && email.from.address === "" && email.headers !== "") {
    const line = /^from:\s*((?:.|\r?\n[ \t])*)/im.exec(email.headers)?.[1];
    const [sender] = line ? parsePeople(line.replace(/\r?\n/g, " ")) : [];
    if (sender?.address) email.from = { ...email.from, address: sender.address };
  }

  const page = own.number(0x3ffd) ?? own.number(0x3fde);
  const inner = page === null ? charset : charsetOfCodePage(page);
  for (const child of entry.children()) {
    if (!child.isStorage) continue;
    if (/^__recip_version1\.0/i.test(child.name)) {
      const one = readProperties(child, HEADER.part, inner);
      const who = person(one.text(0x3001, 0x5ff6), one.text(0x39fe), one.text(0x3003));
      if (!who) continue;
      const type = one.number(0x0c15) ?? 1;
      (type === 2 ? email.cc : type === 3 ? email.bcc : email.to).push(who);
    } else if (/^__attach_version1\.0/i.test(child.name)) {
      email.attachments.push(readAttachment(child, names, inner, depth));
    }
  }

  const html = own.bytes(0x1013);
  const htmlText = own.text(0x1013);
  const rtf = own.bytes(0x1009);
  if (html || htmlText) {
    const named =
      html &&
      /<meta[^>]+charset\s*=\s*["']?([\w-]+)/i.exec(
        String.fromCharCode(...html.subarray(0, 4000)),
      )?.[1];
    const cpid = own.number(0x3fde);
    email.html = html
      ? decodeText(html, cpid !== null ? charsetOfCodePage(cpid) : (named ?? "utf-8"))
      : htmlText;
  } else if (rtf) {
    const read = readRtf(unpackRtf(rtf));
    if (read.kind === "html") email.html = read.content;
    else if (read.content.trim() !== "") email.text = read.content;
  }
  email.text = own.text(0x1000) || email.text;

  addDetails(email, own, names);
  return unseal(email, messageClass);
}

function readAttachment(
  entry: CfbEntry,
  names: ReadonlyMap<number, number>,
  charset: string | null,
  depth: number,
): Attachment {
  const one = readProperties(entry, HEADER.part, charset);
  const inside = entry
    .children()
    .find((child) => child.isStorage && /^__substg1\.0_3701000D$/i.test(child.name));
  // An attached email is a folder of properties like the message around it.
  const isMessage =
    inside?.children().some((child) => /^__properties_version1\.0$/i.test(child.name)) ?? false;
  let message: Email | null = null;
  if (inside && isMessage && depth < MAX_DEPTH) {
    try {
      message = readMessage(inside, names, charset, depth + 1);
    } catch {
      message = null;
    }
  }
  const bytes = one.bytes(0x3701) ?? new Uint8Array(0);
  const name = one.text(0x3707, 0x3704, 0x3001);
  const type = one.text(0x370e).toLowerCase();
  if (!message && /\.eml$/i.test(name) && bytes.length > 0) {
    try {
      message = readMime(bytes, 1);
    } catch {
      message = null;
    }
  }
  const contentId = one.text(0x3712).replace(/^<|>$/g, "");
  return {
    name: name || (message ? message.subject || "Attached email" : "attachment"),
    type,
    bytes,
    contentId,
    // Hidden, or marked as drawn in the body.
    inline: (one.number(0x7ffe) ?? 0) !== 0 || ((one.number(0x3714) ?? 0) & 4) !== 0,
    message,
  };
}

function addDetails(email: Email, own: Properties, names: ReadonlyMap<number, number>) {
  const named = (id: number) => names.get(id) ?? -1;
  const add = (label: string, value: string | null) => {
    if (value) email.details.push([label, value]);
  };
  if (email.kind === "appointment") {
    add("Starts", own.time(named(0x820d), 0x0060));
    add("Ends", own.time(named(0x820e), 0x0061));
    add("Place", own.text(named(0x8208)));
  } else if (email.kind === "contact") {
    add("Name", own.text(0x3001));
    add("Company", own.text(0x3a16));
    add("Job title", own.text(0x3a17));
    add("Email", own.text(named(0x8083)));
    add("Business phone", own.text(0x3a08));
    add("Mobile phone", own.text(0x3a1c));
    add("Home phone", own.text(0x3a09));
  }
}

/** A signed message keeps its words in a file of its own; an encrypted one cannot be read here. */
function unseal(email: Email, messageClass: string): Email {
  const restricted = email.attachments.some((one) => /^message(?:_v\d)?\.rpmsg$/i.test(one.name));
  if (restricted) return { ...email, sealed: "encrypted" };
  if (!/^IPM\.Note\.SMIME/i.test(messageClass)) return email;
  const [only] = email.attachments;
  if (!only) return email;
  if (/MultipartSigned/i.test(messageClass) || /^multipart\/signed/.test(only.type)) {
    try {
      const signed = readMime(
        new Uint8Array([...new TextEncoder().encode("From: x\r\nSubject: x\r\n"), ...only.bytes]),
        1,
      );
      if (signed.html !== null || signed.text !== null)
        return {
          ...email,
          html: signed.html,
          text: signed.text,
          attachments: signed.attachments,
          sealed: null,
        };
    } catch (caught) {
      if (!(caught instanceof EmailProblem)) throw caught;
    }
  }
  return { ...email, sealed: holdsSealed(only.bytes, 2) ? "signed" : "encrypted" };
}

/** A .msg file as an email. */
export function readMsg(file: Uint8Array): Email {
  const root = openCfb(file);
  const isMessage = root.children().some((child) => /^__properties_version1\.0$/i.test(child.name));
  // Word and Excel files of old are compound files too.
  if (!isMessage) throw new EmailProblem("notEmail");
  return readMessage(root, namedProperties(root), null, 0);
}
