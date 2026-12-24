// Pure logic of "Protect PDF with Password": the file rules, which passwords every reader app can take,
// the permission bits of a PDF and the words the page says, with no DOM, no network and no top-level
// statements. worker.ts locks the PDF with PDFium and reads the copy again with PDF.js (ADR 0094).

export const LIMITS = {
  /** 100 MB, one PDF at a time. */
  maxInputBytes: 100 * 1024 * 1024,
  maxFiles: 1,
  /** AES-256 (ISO 32000-2) reads the first 127 bytes of a password and no more. */
  maxPasswordBytes: 127,
  /** Shorter passwords get a hint, never a refusal. */
  goodPassword: 12,
} as const;

/** What people who are not given the second password may still do. */
export interface Allowed {
  print: boolean;
  copy: boolean;
  change: boolean;
}

export interface Lock {
  /** Asked for when the PDF is opened; "" to open freely. */
  open: string;
  /** Lifts the limits; "" when there are none. */
  lift: string;
  allowed: Allowed;
}

export type Job = { kind: "inspect"; file: Blob } | { kind: "protect"; file: Blob; lock: Lock };

export type Protection = "none" | "open" | "limits";
export type JobResult =
  | { kind: "inspect"; pages: number; signatures: number; protection: Protection }
  | { kind: "protect"; bytes: Uint8Array<ArrayBuffer>; pages: number };

export const MESSAGES = {
  notAPdf: "This file is not a PDF.",
  tooLarge: (limit: string) => `This file is larger than ${limit}.`,
  unreadable: "This PDF could not be read. It may be damaged or not a real PDF.",
  alreadyOpen:
    "This PDF already asks for a password. Remove it first with Unlock PDF, then set the new one here.",
  alreadyLimits:
    "This PDF already has limits set with a password. Remove them first with Unlock PDF, then set new ones here.",
  nothing: "Choose a password to open the PDF, limits, or both.",
  noPassword: "Type a password.",
  noRepeat: "Type the same password in both boxes.",
  tooLong:
    "This password is too long: a PDF keeps the first 127 bytes, about 127 English letters or 42 Hindi letters.",
  control: "This password holds a tab or another character that cannot be typed again.",
  unstable: (characters: string) =>
    `Apps disagree on how to read ${characters} in a password, so it might not open again. Use other characters.`,
  same: "Use two different passwords: anyone who can open the PDF would lift its limits too.",
  noLimits: "Choose at least one thing to stop, or clear the limits.",
  noMemory: "There is not enough memory in this browser tab for a PDF of this size.",
  failed: "The password could not be set on this PDF.",
  notVerified:
    "The locked copy did not pass the final check, so it was not given back. Your PDF may use a feature this tool cannot handle.",
} as const;

export function isPdf(file: { name: string; type: string }): boolean {
  if (file.type === "application/pdf") return true;
  return file.type === "" && /\.pdf$/i.test(file.name);
}

export function checkFile(file: { name: string; type: string; size: number }): string | null {
  if (!isPdf(file)) return MESSAGES.notAPdf;
  if (file.size > LIMITS.maxInputBytes) return MESSAGES.tooLarge(formatSize(LIMITS.maxInputBytes));
  return null;
}

/** Why a password cannot be used, or null. It is never trimmed: a space can be part of it. */
export function checkPassword(password: string): string | null {
  if (password === "") return MESSAGES.noPassword;
  if (new TextEncoder().encode(password).length > LIMITS.maxPasswordBytes) return MESSAGES.tooLong;
  if (/\p{Cc}|\p{Cs}/u.test(password)) return MESSAGES.control;
  // Readers that follow the standard rewrite such characters (SASLprep) before they compare; others do
  // not. A password that both read the same way opens everywhere.
  const odd = [...new Set(password)].filter((char) => char.normalize("NFKC") !== char);
  if (odd.length > 0) return MESSAGES.unstable(odd.join(" "));
  if (password.normalize("NFKC") !== password) return MESSAGES.unstable("some accented letters");
  return null;
}

/** What is worth knowing about a password that can be used, or null. */
export function passwordHint(password: string): string | null {
  if (password === "" || checkPassword(password) !== null) return null;
  if ([...password].length < LIMITS.goodPassword)
    return `Short passwords can be guessed by a program. ${LIMITS.goodPassword} characters or more are much safer.`;
  if (/[^\x20-\x7e]/.test(password))
    return "Some older apps take only English letters, digits and signs in a password.";
  return null;
}

/** What the visitor typed, as the form holds it. */
export interface Form {
  askOpen: boolean;
  open: string;
  openAgain: string;
  limit: boolean;
  lift: string;
  liftAgain: string;
  allowed: Allowed;
}
export type Field = "open" | "openAgain" | "lift" | "liftAgain" | "form";

/** The lock the form describes, or the first thing that is wrong with it. */
export function readForm(
  form: Form,
): { ok: true; lock: Lock } | { ok: false; field: Field; error: string } {
  const no = (field: Field, error: string) => ({ ok: false, field, error }) as const;
  const { askOpen, limit, allowed } = form;
  if (!askOpen && !limit) return no("form", MESSAGES.nothing);
  if (askOpen) {
    const problem = checkPassword(form.open);
    if (problem) return no("open", problem);
    if (form.open !== form.openAgain) return no("openAgain", MESSAGES.noRepeat);
  }
  if (limit) {
    if (allowed.print && allowed.copy && allowed.change) return no("form", MESSAGES.noLimits);
    const problem = checkPassword(form.lift);
    if (problem) return no("lift", problem);
    if (askOpen && form.lift === form.open) return no("lift", MESSAGES.same);
    if (form.lift !== form.liftAgain) return no("liftAgain", MESSAGES.noRepeat);
  }
  return {
    ok: true,
    lock: {
      open: askOpen ? form.open : "",
      lift: limit ? form.lift : "",
      allowed: limit ? allowed : { print: true, copy: true, change: true },
    },
  };
}

/**
 * The permission flags of a PDF (ISO 32000-2, table 22), as the signed number the file holds. Reading
 * the text aloud for people who cannot see it (bit 10) always stays allowed.
 */
export function permissionBits({ print, copy, change }: Allowed): number {
  let bits = -4;
  // Printing, and printing in full quality.
  if (!print) bits &= ~(4 | 2048);
  if (!copy) bits &= ~16;
  // Changing pages, notes, form fields, and the order of pages.
  if (!change) bits &= ~(8 | 32 | 256 | 1024);
  return bits | 0;
}

/** The two passwords PDFium sets. With no limits the owner's password is the same one. */
export const passwordsOf = ({ open, lift }: Lock) => ({ user: open, owner: lift || open });

/** "Printing and copying are blocked." for the line under the result. */
export function limitsText({ print, copy, change }: Allowed): string {
  const stopped = [
    ...(print ? [] : ["printing"]),
    ...(copy ? [] : ["copying"]),
    ...(change ? [] : ["changes"]),
  ];
  if (stopped.length === 0) return "";
  const last = stopped.pop() ?? "";
  return stopped.length === 0 ? `no ${last}` : `no ${stopped.join(", ")} or ${last}`;
}

/** `report.pdf` becomes `report-protected.pdf`. */
export function protectedName(inputName: string): string {
  return `${inputName.replace(/\.pdf$/i, "").trim() || "document"}-protected.pdf`;
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} ${bytes === 1 ? "byte" : "bytes"}`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  const mb = kb / 1024;
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
}
