// Pure logic of "Outlook MSG and EML Viewer": the limits, the words the page says, an email made ready to
// show, and an email as a document for a PDF (ADR 0094). msg.ts, cfb.ts and rtf.ts read Outlook's files,
// mime.ts reads .eml files, view.ts makes the safe view. No DOM, no network, no top-level statements.

import type { Block, PageSetup, WordDocument } from "@networksinsights/tool-sdk/docx";
import { findAll, type HtmlElement, parseHtml } from "@networksinsights/tool-sdk/html";
import { htmlToBlocks } from "@networksinsights/tool-sdk/html-doc";
import { pictureFacts } from "@networksinsights/tool-sdk/picture-facts";
import { isCfb } from "./cfb";
import { type Email, type EmailProblem, type Person, personText } from "./email";
import { readMime } from "./mime";
import { readMsg } from "./msg";
import { isShownPicture, linkAddress, pictureIndex, type View, viewHtml, viewText } from "./view";

export { type Email, EmailProblem, type Person, personText } from "./email";
export {
  isMisleading,
  type Link,
  linkAddress,
  type View,
  type ViewElement,
  type ViewNode,
} from "./view";

export const LIMITS = {
  maxFiles: 20,
  /** All the files together. */
  maxInputBytes: 100 * 1024 * 1024,
  maxPages: 500,
} as const;

export type Paper = "a4" | "letter";
export const PAPERS: Record<Paper, { name: string; width: number; height: number }> = {
  a4: { name: "A4", width: 595.28, height: 841.89 },
  letter: { name: "Letter", width: 612, height: 792 },
};

/** An attachment as the page shows it. */
export interface ShownFile {
  name: string;
  type: string;
  size: number;
  bytes: Uint8Array<ArrayBuffer>;
  inline: boolean;
  message: Shown | null;
}

/** An email as the page shows it. */
export interface Shown {
  kind: Email["kind"];
  subject: string;
  from: Person | null;
  to: Person[];
  cc: Person[];
  bcc: Person[];
  date: string | null;
  details: [string, string][];
  sealed: Email["sealed"];
  headers: string;
  view: View;
  files: ShownFile[];
}

export type Job =
  | { kind: "read"; file: File }
  /** `path` leads to an email inside the email: the places of the attachments to open, in order. */
  | {
      kind: "pdf";
      file: File;
      path: number[];
      paper: Paper;
      when: string;
      details: [string, string][];
    };
export type JobResult =
  | { kind: "read"; email: Shown }
  | { kind: "pdf"; bytes: Uint8Array<ArrayBuffer>; pages: number; notes: string[] };

export const MESSAGES = {
  notEmail: "This file is not an email. Choose a .msg file saved from Outlook or an .eml file.",
  damaged: "This email could not be read. The file may be damaged or cut short.",
  tooMany: "This email holds more parts than this tool can open.",
  tooManyFiles: `Open up to 20 emails at a time.`,
  tooLarge: (limit: string) => `These files are larger than ${limit} together.`,
  encrypted:
    "This message is encrypted. Only the person it was sent to can read it, in the mail program that holds their key.",
  signed:
    "This message is wrapped in a digital signature that this tool cannot open. You can save it below and open it in a mail program.",
  empty: "This email has no text.",
  failed: "This email could not be opened.",
  pdfFailed: "The PDF could not be made.",
} as const;

export const isEmailFile = (name: string) => /\.(?:msg|eml|oft|emltpl)$/i.test(name);

/** Refuses a choice of files before any is read. */
export function checkFiles(files: readonly { name: string; size: number }[]): string | null {
  if (files.length > LIMITS.maxFiles) return MESSAGES.tooManyFiles;
  const total = files.reduce((sum, file) => sum + file.size, 0);
  if (total > LIMITS.maxInputBytes) return MESSAGES.tooLarge(formatSize(LIMITS.maxInputBytes));
  return null;
}

/** Reads a file by what it holds, not by its name. */
export const readEmail = (bytes: Uint8Array): Email =>
  isCfb(bytes) ? readMsg(bytes) : readMime(bytes);

export const problemMessage = (problem: EmailProblem["problem"]): string => MESSAGES[problem];

/** The attachments a message shows as its own pictures: these are not listed as files. */
function picturesIn(nodes: View["body"], found = new Set<number>()): Set<number> {
  for (const node of nodes) {
    if (typeof node === "string") continue;
    if (typeof node.picture === "number") found.add(node.picture);
    picturesIn(node.children, found);
  }
  return found;
}

/** An email ready to show, with the emails inside it. */
export function showEmail(email: Email): Shown {
  const { attachments } = email;
  let view: View = { body: [], links: [], blocked: 0 };
  if (email.html !== null) view = viewHtml(email.html, attachments);
  const holds = (nodes: View["body"]): boolean =>
    nodes.some((node) =>
      typeof node === "string" ? node.trim() !== "" : node.tag === "img" || holds(node.children),
    );
  if (!holds(view.body) && email.text !== null && email.text.trim() !== "")
    view = { ...viewText(email.text), blocked: view.blocked };
  else if (!holds(view.body)) view = { ...view, body: [] };
  const shown = picturesIn(view.body);
  return {
    kind: email.kind,
    subject: email.subject,
    from: email.from,
    to: email.to,
    cc: email.cc,
    bcc: email.bcc,
    date: email.date,
    details: email.details,
    sealed: email.sealed,
    headers: email.headers,
    view,
    files: attachments.map((one, index) => ({
      name: safeName(one.name),
      type: one.type,
      size: one.bytes.length,
      bytes: one.bytes,
      inline: shown.has(index),
      message: one.message && showEmail(one.message),
    })),
  };
}

/** The email that a path of attachments leads to, or null. */
export function emailAt(email: Email, path: readonly number[]): Email | null {
  let found: Email | null = email;
  for (const index of path) found = found?.attachments[index]?.message ?? null;
  return found;
}

/** A name a file can be saved under: no folders, no characters that turn the text around. */
export function safeName(name: string): string {
  const clean = name
    .replace(/[\p{Cc}\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu, "")
    .replace(/[\\/:*?"<>|]/g, "_")
    .replace(/^[.\s]+|[.\s]+$/g, "")
    .slice(0, 150);
  return clean || "attachment";
}

/** Files that run when they are opened: worth a word before anyone saves one. */
export const canRun = (name: string) =>
  /\.(?:exe|com|scr|bat|cmd|ps1|vbs|vbe|js|jse|wsf|hta|msi|jar|lnk|reg|iso|img|apk|dmg|app|docm|xlsm|pptm|html?|svg)$/i.test(
    name,
  );

/** The email as a document of its own: who, when and what, then the message. */
export function composeEmail(
  email: Email,
  { paper, when, details }: { paper: Paper; when: string; details: [string, string][] },
) {
  const { width, height } = PAPERS[paper];
  const margin = 50;
  const page: PageSetup = {
    width,
    height,
    margins: { top: margin, right: margin, bottom: margin, left: margin, header: 25, footer: 25 },
  };
  const pictures = new Map<string, number>();
  const options = {
    size: 10.5,
    family: "Arial",
    ownFonts: true,
    lineSpacing: null,
    width: width - margin * 2,
    height: height - margin * 2,
    showLinks: true,
    place: (id: string) => id,
    link: linkAddress,
    picture(source: string) {
      const index = pictureIndex(source, email.attachments);
      const file = email.attachments[index];
      const facts = file && isShownPicture(file) ? pictureFacts(file.bytes) : null;
      if (!facts) return null;
      pictures.set(String(index), index);
      return { target: String(index), width: facts.width, height: facts.height };
    },
  };
  // The head is a tree of our own, so nothing in a name or a subject is ever read as HTML.
  const element = (tag: string, style: string, children: HtmlElement["children"]): HtmlElement => ({
    tag,
    attrs: Object.assign(Object.create(null), style ? { style } : {}),
    children,
  });
  const people = (list: readonly Person[]) => list.map(personText).join(", ");
  const inside =
    email.html === null
      ? new Set<number>()
      : picturesIn(viewHtml(email.html, email.attachments).body);
  const files = email.attachments.filter((_, index) => !inside.has(index));
  const lines: [string, string][] = [
    ["From", email.from ? personText(email.from) : ""],
    ["To", people(email.to)],
    ["Cc", people(email.cc)],
    ["Bcc", people(email.bcc)],
    ["Date", when],
    ...details,
    [
      "Attachments",
      files.map((one) => `${safeName(one.name)} (${formatSize(one.bytes.length)})`).join(", "),
    ],
  ];
  const cell = "padding:2px 8px 2px 0;vertical-align:top";
  const head = element("div", "", [
    element("h2", "margin:0 0 8px", [email.subject || "No subject"]),
    element("table", "", [
      ...lines
        .filter(([, value]) => value !== "")
        .map(([label, value]) =>
          element("tr", "", [
            element("td", `${cell};color:#555555`, [label]),
            element("td", cell, [value]),
          ]),
        ),
    ]),
    element("hr", "", []),
  ]);
  const top = htmlToBlocks(head, [], options);
  const notes = { blocked: 0 };
  let body: Block[] = [];
  if (email.sealed) {
    body = htmlToBlocks(element("p", "", [MESSAGES[email.sealed]]), [], options).blocks;
  } else {
    const root =
      email.html === null ? null : parseHtml(email.html, { maxDepth: 120, maxNodes: 400_000 });
    if (root) {
      const sheets = findAll(root, "style").map((style) =>
        style.children.filter((child): child is string => typeof child === "string").join(""),
      );
      const made = htmlToBlocks(root, sheets, options);
      body = made.blocks;
      notes.blocked = made.skipped.pictures;
    }
    if (body.length === 0 && email.text)
      body = htmlToBlocks(element("div", "white-space:pre-wrap", [email.text]), [], options).blocks;
  }
  const document: WordDocument = {
    sections: [
      {
        page,
        blocks: [...top.blocks, ...body],
        header: null,
        footer: null,
        firstHeader: null,
        firstFooter: null,
        continuous: false,
      },
    ],
    defaultTab: 36,
    title: email.subject || "Email",
    skipped: { shapes: 0, equations: 0, pictures: 0 },
    images: [...pictures.keys()],
  };
  return { document, pictures, blocked: notes.blocked };
}

export function notesFor(result: {
  blocked: number;
  cut: boolean;
  missing: Record<string, number>;
}): string[] {
  const notes: string[] = [];
  if (result.cut) notes.push(`The PDF stops after ${LIMITS.maxPages} pages.`);
  if (result.blocked > 0)
    notes.push(
      `${result.blocked === 1 ? "1 picture that is" : `${result.blocked} pictures that are`} not inside the email ${result.blocked === 1 ? "is" : "are"} left out.`,
    );
  const scripts = Object.entries(result.missing)
    .sort((a, b) => b[1] - a[1])
    .map(([script]) => script);
  if (scripts.length > 0)
    notes.push(`Characters that could not be drawn show as empty boxes: ${scripts.join(", ")}.`);
  return notes;
}

/** `Meeting notes` becomes `Meeting notes.pdf`. */
export const pdfName = (subject: string) => `${safeName(subject || "email").slice(0, 100)}.pdf`;

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} ${bytes === 1 ? "byte" : "bytes"}`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  const mb = kb / 1024;
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
}
