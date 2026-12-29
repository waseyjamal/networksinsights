// Pure logic of Chmod Calculator: Unix permission modes read from the forms people type (octal such
// as 755, the `ls -l` string such as rwxr-xr-x, or chmod's symbolic clauses such as u=rwx,g=rx,o=rx)
// and written back in every form. A mode is a number from 0 to 0o7777, as chmod(2) takes it.

/** The longest text the box reads. A real mode is far shorter. */
export const MAX_CHARS = 200;

export const SETUID = 0o4000;
export const SETGID = 0o2000;
export const STICKY = 0o1000;

export type Who = "u" | "g" | "o";
export type Perm = "r" | "w" | "x";

/** The three classes in chmod's order, with the names the page shows. */
export const CLASSES: readonly { who: Who; name: string; shift: number }[] = [
  { who: "u", name: "Owner", shift: 6 },
  { who: "g", name: "Group", shift: 3 },
  { who: "o", name: "Others", shift: 0 },
];

export const PERMS: readonly { perm: Perm; name: string; value: number }[] = [
  { perm: "r", name: "Read", value: 4 },
  { perm: "w", name: "Write", value: 2 },
  { perm: "x", name: "Execute", value: 1 },
];

export const SPECIALS: readonly { bit: number; name: string }[] = [
  { bit: SETUID, name: "Setuid" },
  { bit: SETGID, name: "Setgid" },
  { bit: STICKY, name: "Sticky" },
];

/** Common modes, one click each, with what they are usually for. */
export const PRESETS: readonly { mode: number; use: string }[] = [
  { mode: 0o644, use: "ordinary file" },
  { mode: 0o755, use: "script or folder" },
  { mode: 0o600, use: "private file, such as an SSH key" },
  { mode: 0o700, use: "private folder or script" },
  { mode: 0o664, use: "file shared with the group" },
  { mode: 0o775, use: "folder shared with the group" },
];

export type Parsed =
  | { ok: true; mode: number; relative: boolean; note?: string }
  | { ok: false; error: string };

/** The bit for one permission of one class. */
export function bit(who: Who, perm: Perm): number {
  const shift = CLASSES.find((entry) => entry.who === who)?.shift ?? 0;
  const value = PERMS.find((entry) => entry.perm === perm)?.value ?? 0;
  return value << shift;
}

/** `755`, or `4755` when a special bit is set. */
export function toOctal(mode: number): string {
  const digits = (mode & 0o7777).toString(8);
  return mode & 0o7000 ? digits.padStart(4, "0") : digits.padStart(3, "0");
}

/** The nine characters `ls -l` shows after the file type, such as `rwsr-xr-x`. */
export function toSymbolic(mode: number): string {
  let out = "";
  for (const { who, shift } of CLASSES) {
    const bits = (mode >> shift) & 7;
    out += bits & 4 ? "r" : "-";
    out += bits & 2 ? "w" : "-";
    const special = who === "u" ? SETUID : who === "g" ? SETGID : STICKY;
    const letter = who === "o" ? "t" : "s";
    if (mode & special) out += bits & 1 ? letter : letter.toUpperCase();
    else out += bits & 1 ? "x" : "-";
  }
  return out;
}

/** chmod's absolute symbolic form, such as `u=rwx,g=rx,o=rx` or `u=rwxs,g=rx,o=rxt`. */
export function toClauses(mode: number): string {
  return CLASSES.map(({ who, shift }) => {
    const bits = (mode >> shift) & 7;
    let perms = (bits & 4 ? "r" : "") + (bits & 2 ? "w" : "") + (bits & 1 ? "x" : "");
    if (who === "u" && mode & SETUID) perms += "s";
    if (who === "g" && mode & SETGID) perms += "s";
    if (who === "o" && mode & STICKY) perms += "t";
    return `${who}=${perms}`;
  }).join(",");
}

/** One plain sentence per class, and one per special bit that is set. */
export function describe(mode: number): string[] {
  const lines = CLASSES.map(({ name, shift }) => {
    const bits = (mode >> shift) & 7;
    const can: string[] = [];
    if (bits & 4) can.push("read");
    if (bits & 2) can.push("write");
    if (bits & 1) can.push("execute");
    if (can.length === 0) return `${name}: no access.`;
    return `${name}: ${joinWords(can)}.`;
  });
  if (mode & SETUID) lines.push("Setuid: a program runs with its owner's rights, not the user's.");
  if (mode & SETGID) {
    lines.push(
      "Setgid: a program runs with its group's rights; new files in a folder get the folder's group.",
    );
  }
  if (mode & STICKY) {
    lines.push("Sticky: in a folder, only a file's owner can delete or rename it, as in /tmp.");
  }
  return lines;
}

/** Plain warnings about risky modes. */
export function warnings(mode: number): string[] {
  const out: string[] = [];
  if (mode & 0o002) {
    out.push(
      "Others can write: every user on the system can change or replace this file. That is rarely what you want, except on a shared folder with the sticky bit, such as /tmp (1777).",
    );
  }
  if (mode & SETUID && mode & 0o022) {
    out.push(
      "Setuid together with group or others write lets other users change a program that runs with the owner's rights.",
    );
  }
  if ((mode & SETUID && !(mode & 0o100)) || (mode & SETGID && !(mode & 0o010))) {
    out.push(
      "A capital S means setuid or setgid is set without execute, so it has no effect on a file.",
    );
  }
  if (mode & STICKY && !(mode & 0o001)) {
    out.push("A capital T means the sticky bit is set without execute for others.");
  }
  return out;
}

function joinWords(words: string[]): string {
  if (words.length === 1) return words[0] ?? "";
  return `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
}

/**
 * Read a mode as chmod would. Octal and the `ls -l` string are absolute; symbolic clauses that
 * use `+` or `-` change `base`, the mode before the change, as chmod changes the file's mode.
 */
export function parseMode(text: string, base: number): Parsed {
  // A phone's keyboard may start with a capital: "U+x" and "Rwxr-xr-x" are never anything else.
  const value = text.trim().replace(/^[UGOARD]/, (first) => first.toLowerCase());
  if (value === "") return { ok: false, error: "Type a mode, such as 755 or rwxr-xr-x." };
  if (value.length > MAX_CHARS) {
    return { ok: false, error: `That is longer than ${MAX_CHARS} characters.` };
  }
  if (/^[0-9]+$/.test(value)) return parseOctal(value);
  if (/^[-dlcbps]?[-rwxsStT]{9}[.+@]?$/.test(value)) return parseString(value);
  return parseClauses(value, base);
}

function parseOctal(value: string): Parsed {
  if (/[89]/.test(value)) {
    return { ok: false, error: `"${value}" is not octal: each digit is 0 to 7.` };
  }
  const digits = value.replace(/^0+(?=[0-7]{4})/, "");
  if (digits.length > 4) {
    return {
      ok: false,
      error: `"${value}" has too many digits: a mode is at most 4, such as 4755.`,
    };
  }
  const mode = Number.parseInt(digits, 8);
  if (value.length < 3) {
    return {
      ok: true,
      mode,
      relative: false,
      note: `chmod reads ${value} as ${toOctal(mode)}: missing digits on the left are zeros.`,
    };
  }
  return { ok: true, mode, relative: false };
}

function parseString(value: string): Parsed {
  const marked = /[.+@]$/.test(value);
  const unmarked = marked ? value.slice(0, -1) : value;
  const chars = unmarked.length === 10 ? unmarked.slice(1) : unmarked;
  let mode = 0;
  for (let index = 0; index < 9; index += 1) {
    const char = chars[index] ?? "-";
    const entry = CLASSES[Math.floor(index / 3)];
    if (char === "-" || !entry) continue;
    const place = index % 3;
    if (place < 2) {
      if (char !== (place === 0 ? "r" : "w")) return badString(value, index, char);
      mode |= (place === 0 ? 4 : 2) << entry.shift;
      continue;
    }
    const special = entry.who === "u" ? SETUID : entry.who === "g" ? SETGID : STICKY;
    const letter = entry.who === "o" ? "t" : "s";
    if (char === "x") mode |= 1 << entry.shift;
    else if (char === letter) mode |= special | (1 << entry.shift);
    else if (char === letter.toUpperCase()) mode |= special;
    else return badString(value, index, char);
  }
  if (!marked) return { ok: true, mode, relative: false };
  return {
    ok: true,
    mode,
    relative: false,
    note: "The last character only marks extra attributes (an ACL or a security label); chmod does not set it.",
  };
}

function badString(value: string, index: number, char: string): Parsed {
  return {
    ok: false,
    error: `"${value}": "${char}" cannot be at place ${index + 1} of the nine permission letters.`,
  };
}

const CLAUSE = /^([ugoa]*)((?:[-+=][rwxXst]*|[-+=][ugo])+)$/;
const ACTION = /([-+=])([ugo]|[rwxXst]*)/g;

function parseClauses(value: string, base: number): Parsed {
  let mode = base & 0o7777;
  let relative = false;
  let noWho = false;
  for (const clause of value.split(",")) {
    const match = CLAUSE.exec(clause.trim());
    if (!match) {
      return {
        ok: false,
        error: `"${clause.trim() || value}" is not a mode chmod reads. Type 755, rwxr-xr-x or u=rwx,g=rx,o=rx.`,
      };
    }
    const whoText = match[1] ?? "";
    if (whoText === "") noWho = true;
    const who: Who[] =
      whoText === "" || whoText.includes("a")
        ? ["u", "g", "o"]
        : (["u", "g", "o"] as const).filter((entry) => whoText.includes(entry));
    for (const action of (match[2] ?? "").matchAll(ACTION)) {
      const op = action[1] ?? "=";
      const perms = action[2] ?? "";
      if (perms.includes("X")) {
        return {
          ok: false,
          error:
            "X (execute only for folders and files already executable) depends on the file itself, so the tool cannot work it out. Use x instead.",
        };
      }
      if (op !== "=") relative = true;
      mode = apply(mode, who, op, perms);
    }
  }
  // A clause such as u=rwx leaves the other classes as they were, so the result depends on the
  // mode before it unless "=" clauses set all three classes.
  const set = new Set<Who>();
  for (const clause of value.split(",")) {
    const head = /^([ugoa]*)=/.exec(clause.trim());
    if (!head) continue;
    const whoText = head[1] ?? "";
    for (const who of ["u", "g", "o"] as const) {
      if (whoText === "" || whoText.includes("a") || whoText.includes(who)) set.add(who);
    }
  }
  if (set.size < 3) relative = true;
  if (!noWho) return { ok: true, mode, relative };
  return {
    ok: true,
    mode,
    relative,
    note: "With no u, g, o or a, the tool changes all three classes. chmod itself then leaves out the bits your umask blocks.",
  };
}

function apply(mode: number, who: Who[], op: string, perms: string): number {
  let bits = 0;
  if (perms === "u" || perms === "g" || perms === "o") {
    const shift = CLASSES.find((entry) => entry.who === perms)?.shift ?? 0;
    const source = (mode >> shift) & 7;
    for (const entry of who) bits |= source << (CLASSES.find((c) => c.who === entry)?.shift ?? 0);
  } else {
    for (const entry of who) {
      const shift = CLASSES.find((c) => c.who === entry)?.shift ?? 0;
      if (perms.includes("r")) bits |= 4 << shift;
      if (perms.includes("w")) bits |= 2 << shift;
      if (perms.includes("x")) bits |= 1 << shift;
      if (perms.includes("s") && entry === "u") bits |= SETUID;
      if (perms.includes("s") && entry === "g") bits |= SETGID;
      if (perms.includes("t") && entry === "o") bits |= STICKY;
    }
  }
  if (op === "+") return mode | bits;
  if (op === "-") return mode & ~bits;
  let clear = 0;
  for (const entry of who) {
    const shift = CLASSES.find((c) => c.who === entry)?.shift ?? 0;
    clear |= 7 << shift;
    if (entry === "u") clear |= SETUID;
    if (entry === "g") clear |= SETGID;
    if (entry === "o") clear |= STICKY;
  }
  return (mode & ~clear) | bits;
}
