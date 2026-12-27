// Showing a number the way its Excel number format says (ADR 0090): sections, conditions, colours,
// digit places, thousands (1,234,567 or 12,34,567), percent, scientific, fractions, dates, times and
// text. Written from ECMA-376 part 1, 18.8.31. Month and day names are English. Excel shows a few
// formats by the computer's own region (the short date, and commas on a computer set to India); the
// file does not say which, so the caller passes a region. Pure.

/** The regional style for the formats Excel leaves to the computer. */
export type Region = "us" | "in" | "other";

export interface FormatOptions {
  region: Region;
  /** The workbook counts its dates from 1904, as old Mac files do. */
  date1904: boolean;
}

export interface Formatted {
  text: string;
  /** A colour the format names, such as [Red], as RRGGBB. */
  color?: string;
}

/** Excel's built-in formats by number; the ones not here are General. */
const BUILT_IN: Readonly<Record<number, string>> = {
  1: "0",
  2: "0.00",
  3: "#,##0",
  4: "#,##0.00",
  5: '"$"#,##0_);("$"#,##0)',
  6: '"$"#,##0_);[Red]("$"#,##0)',
  7: '"$"#,##0.00_);("$"#,##0.00)',
  8: '"$"#,##0.00_);[Red]("$"#,##0.00)',
  9: "0%",
  10: "0.00%",
  11: "0.00E+00",
  12: "# ?/?",
  13: "# ??/??",
  14: "SHORTDATE",
  15: "d-mmm-yy",
  16: "d-mmm",
  17: "mmm-yy",
  18: "h:mm AM/PM",
  19: "h:mm:ss AM/PM",
  20: "h:mm",
  21: "h:mm:ss",
  22: "SHORTDATE h:mm",
  37: "#,##0_);(#,##0)",
  38: "#,##0_);[Red](#,##0)",
  39: "#,##0.00_);(#,##0.00)",
  40: "#,##0.00_);[Red](#,##0.00)",
  41: '_(* #,##0_);_(* (#,##0);_(* "-"_);_(@_)',
  42: '_("$"* #,##0_);_("$"* (#,##0);_("$"* "-"_);_(@_)',
  43: '_(* #,##0.00_);_(* (#,##0.00);_(* "-"??_);_(@_)',
  44: '_("$"* #,##0.00_);_("$"* (#,##0.00);_("$"* "-"??_);_(@_)',
  45: "mm:ss",
  46: "[h]:mm:ss",
  47: "mm:ss.0",
  48: "##0.0E+0",
  49: "@",
};

/** The format code of a style: the workbook's own, or the built-in one of that number. */
export function formatCode(id: number, custom: ReadonlyMap<number, string>): string {
  return custom.get(id) ?? BUILT_IN[id] ?? "General";
}

const COLORS: Readonly<Record<string, string>> = {
  black: "000000",
  blue: "0000FF",
  cyan: "00FFFF",
  green: "00FF00",
  magenta: "FF00FF",
  red: "FF0000",
  white: "FFFFFF",
  yellow: "FFFF00",
};

type Token =
  | { t: "lit"; s: string }
  | { t: "digit"; c: "0" | "#" | "?" }
  | { t: "comma" }
  | { t: "dot" }
  | { t: "pct" }
  | { t: "exp"; plus: boolean }
  | { t: "slash" }
  | { t: "text" }
  | { t: "general" }
  | { t: "date"; c: "y" | "m" | "d" | "h" | "s"; n: number }
  | { t: "elapsed"; c: "h" | "m" | "s"; n: number }
  | { t: "ampm"; short: boolean };

interface Section {
  tokens: Token[];
  color?: string;
  condition?: { op: string; value: number };
  isDate: boolean;
  /** A currency or language tag of India: its amounts are grouped 12,34,567. */
  indian: boolean;
}

/** Splits a format code at the semicolons that are not inside quotes or brackets, or escaped. */
function splitSections(code: string): string[] {
  const parts: string[] = [""];
  let quoted = false;
  let bracket = false;
  for (let i = 0; i < code.length; i++) {
    const char = code[i] ?? "";
    if (!quoted && char === "\\") {
      parts[parts.length - 1] += char + (code[++i] ?? "");
      continue;
    }
    if (char === '"' && !bracket) quoted = !quoted;
    else if (!quoted && char === "[") bracket = true;
    else if (!quoted && char === "]") bracket = false;
    if (char === ";" && !quoted && !bracket) parts.push("");
    else parts[parts.length - 1] += char;
  }
  return parts;
}

function parseSection(code: string): Section {
  const section: Section = { tokens: [], isDate: false, indian: false };
  const { tokens } = section;
  const lit = (s: string) => {
    const last = tokens.at(-1);
    if (last?.t === "lit") last.s += s;
    else tokens.push({ t: "lit", s });
  };
  let i = 0;
  while (i < code.length) {
    const char = code[i] ?? "";
    const rest = code.slice(i);
    if (char === '"') {
      const end = code.indexOf('"', i + 1);
      lit(code.slice(i + 1, end === -1 ? code.length : end));
      i = end === -1 ? code.length : end + 1;
    } else if (char === "\\") {
      lit(code[i + 1] ?? "");
      i += 2;
    } else if (char === "_") {
      // A space as wide as the next character.
      lit(" ");
      i += 2;
    } else if (char === "*") {
      // Fills the cell with the next character; the space it makes is the cell's alignment here.
      i += 2;
    } else if (char === "[") {
      const end = code.indexOf("]", i);
      const body = code.slice(i + 1, end === -1 ? code.length : end);
      i = end === -1 ? code.length : end + 1;
      const elapsed = /^(h+|m+|s+)$/i.exec(body);
      const condition = /^(<=|>=|<>|<|>|=)\s*(-?[\d.]+(?:E[+-]?\d+)?)$/i.exec(body);
      if (elapsed) {
        const c = body[0]?.toLowerCase() as "h" | "m" | "s";
        tokens.push({ t: "elapsed", c, n: body.length });
        section.isDate = true;
      } else if (condition) {
        section.condition = { op: condition[1] ?? "=", value: Number(condition[2]) };
      } else if (body.startsWith("$")) {
        const dash = body.lastIndexOf("-");
        const tag = dash === -1 ? "" : body.slice(dash + 1);
        // The Windows language numbers of Indian English and Hindi, or their language tags.
        if (
          /^(?:[0-9a-f]*(?:4009|0?439)|en-in|hi-in|in)$/i.test(tag) ||
          /-(?:en|hi)-IN$/i.test(body)
        )
          section.indian = true;
        lit(body.slice(1, dash === -1 ? undefined : dash).replace(/-(?:en|hi)$/i, ""));
      } else if (COLORS[body.toLowerCase()]) {
        section.color = COLORS[body.toLowerCase()] ?? "000000";
      }
    } else if (/^general/i.test(rest)) {
      tokens.push({ t: "general" });
      i += 7;
    } else if (/^am\/pm/i.test(rest)) {
      tokens.push({ t: "ampm", short: false });
      section.isDate = true;
      i += 5;
    } else if (/^a\/p/i.test(rest)) {
      tokens.push({ t: "ampm", short: true });
      section.isDate = true;
      i += 3;
    } else if (/^e[+-]/i.test(rest)) {
      tokens.push({ t: "exp", plus: rest[1] === "+" });
      i += 2;
    } else if (/[ymdhs]/i.test(char)) {
      const c = char.toLowerCase() as "y" | "m" | "d" | "h" | "s";
      let n = 1;
      while (code[i + n]?.toLowerCase() === c) n++;
      tokens.push({ t: "date", c, n });
      section.isDate = true;
      i += n;
    } else {
      if (char === "0" || char === "#" || char === "?") tokens.push({ t: "digit", c: char });
      else if (char === ",") tokens.push({ t: "comma" });
      else if (char === ".") tokens.push({ t: "dot" });
      else if (char === "%") tokens.push({ t: "pct" });
      else if (char === "/") tokens.push({ t: "slash" });
      else if (char === "@") tokens.push({ t: "text" });
      else lit(char);
      i++;
    }
  }
  return section;
}

/** A number as General shows it: up to 11 characters, then scientific. */
export function generalNumber(value: number): string {
  if (value === 0) return "0";
  const size = Math.abs(value);
  if (size >= 1e11 || size < 1e-9) {
    const [mantissa = "", exponent = "0"] = value.toExponential(5).split("e");
    const power = Number(exponent);
    const short = mantissa.includes(".") ? mantissa.replace(/\.?0+$/, "") : mantissa;
    return `${short}E${power < 0 ? "-" : "+"}${String(Math.abs(power)).padStart(2, "0")}`;
  }
  const whole = Math.trunc(size).toString().length;
  const text = roundTo(size, Math.max(0, Math.min(9, 10 - whole)));
  return (value < 0 ? "-" : "") + (text.includes(".") ? text.replace(/\.?0+$/, "") : text);
}

/** Rounds half away from zero on the number's 15 significant digits, as Excel does: 1.005 → 1.01. */
export function roundTo(value: number, decimals: number): string {
  const clean = Number(value.toPrecision(15));
  const text = String(clean);
  if (text.includes("e")) return clean.toFixed(Math.min(decimals, 100));
  const [whole = "0", fraction = ""] = text.split(".");
  if (fraction.length <= decimals)
    return decimals === 0 ? whole : `${whole}.${fraction.padEnd(decimals, "0")}`;
  const digits = BigInt(whole + fraction.slice(0, decimals));
  const up = (fraction[decimals] ?? "0") >= "5" ? 1n : 0n;
  const out = (digits + up).toString().padStart(decimals + 1, "0");
  return decimals === 0 ? out : `${out.slice(0, -decimals)}.${out.slice(-decimals)}`;
}

/** Whether a separator goes left of the digit that has `right` digits to its right. */
const separates = (right: number, indian: boolean) =>
  right > 0 && (indian ? right === 3 || (right > 3 && (right - 3) % 2 === 0) : right % 3 === 0);

/** Lays the digits of a whole number over the digit places of a format, from the right. */
function placeWhole(tokens: readonly Token[], digits: string, group: boolean, indian: boolean) {
  const first = tokens.findIndex((token) => token.t === "digit");
  let out = "";
  let right = 0;
  const put = (digit: string) => {
    out = digit + (group && separates(right, indian) ? "," : "") + out;
    right++;
  };
  for (let i = tokens.length - 1; i >= 0; i--) {
    const token = tokens[i];
    if (token?.t === "lit") out = token.s + out;
    else if (token?.t === "slash") out = `/${out}`;
    else if (token?.t === "digit") {
      const digit = digits[digits.length - 1 - right];
      if (digit !== undefined) put(digit);
      else if (token.c === "0") put("0");
      else if (token.c === "?") out = ` ${out}`;
      if (i === first) while (right < digits.length) put(digits[digits.length - 1 - right] ?? "0");
    }
  }
  return out;
}

function formatDigits(section: Section, value: number, options: FormatOptions): string {
  const tokens = [...section.tokens];
  const slash = tokens.findIndex(
    (token, i) =>
      token.t === "slash" &&
      tokens.slice(0, i).some((t) => t.t === "digit") &&
      tokens.slice(i).some((t) => t.t === "digit" || (t.t === "lit" && /^\d/.test(t.s))),
  );
  if (slash !== -1) return formatFraction(tokens, slash, value);

  let scaled = value;
  for (const token of tokens) if (token.t === "pct") scaled *= 100;
  const exp = tokens.findIndex((token) => token.t === "exp");
  const mantissa = exp === -1 ? tokens : tokens.slice(0, exp);
  const dot = mantissa.findIndex((token) => token.t === "dot");
  const whole = dot === -1 ? mantissa : mantissa.slice(0, dot);
  const fraction = dot === -1 ? [] : mantissa.slice(dot + 1);

  // Commas after the last digit place divide by a thousand each; one between places groups.
  let group = false;
  const isDigit = (token: Token) => token.t === "digit";
  const lastDigit = whole.findLastIndex(isDigit);
  const firstDigit = whole.findIndex(isDigit);
  const commas: number[] = [];
  for (const [i, token] of whole.entries()) {
    if (token.t !== "comma") continue;
    if (i > lastDigit && lastDigit !== -1) scaled /= 1000;
    else if (i > firstDigit && firstDigit !== -1) {
      group = true;
      commas.push(whole.slice(i).filter(isDigit).length);
    }
  }
  const lastFraction = fraction.findLastIndex(isDigit);
  for (const [i, token] of fraction.entries())
    if (token.t === "comma" && i > lastFraction) scaled /= 1000;
  // #,##,##0 asks for 12,34,567 itself; an Indian tag or an Indian computer does so too.
  const indian = section.indian || options.region === "in" || commas.includes(5);

  let power = 0;
  if (exp !== -1 && scaled !== 0) {
    const places = Math.max(1, whole.filter(isDigit).length);
    const decimals = fraction.filter(isDigit).length;
    power = Math.floor(Math.log10(scaled));
    power -= ((power % places) + places) % places;
    if (Number(roundTo(scaled / 10 ** power, decimals)) >= 10 ** places) power += places;
    scaled /= 10 ** power;
  }

  const decimals = fraction.filter(isDigit).length;
  const [wholeDigits = "0", fractionDigits = ""] = roundTo(scaled, decimals).split(".");
  let out = placeWhole(whole, wholeDigits === "0" ? "" : wholeDigits, group, indian);
  if (firstDigit === -1 && wholeDigits !== "0" && dot !== -1) out += wholeDigits;
  if (dot !== -1) {
    out += ".";
    const significant = fractionDigits.replace(/0+$/, "").length;
    let place = 0;
    for (const token of fraction) {
      if (token.t === "lit") out += token.s;
      else if (token.t === "pct") out += "%";
      else if (token.t === "digit") {
        if (token.c === "0" || place < significant) out += fractionDigits[place] ?? "0";
        else if (token.c === "?") out += " ";
        place++;
      }
    }
  }
  if (exp !== -1) {
    const token = tokens[exp];
    const places = tokens.slice(exp + 1);
    const sign = power < 0 ? "-" : token?.t === "exp" && token.plus ? "+" : "";
    out += `E${sign}${placeWhole(places, power === 0 ? "" : String(Math.abs(power)), false, false)}`;
  }
  // A percent sign among the whole part's tokens, put back where it stands.
  if (dot === -1 && whole.some((token) => token.t === "pct")) {
    const at = whole.findIndex((token) => token.t === "pct");
    const before = placeWhole(
      whole.slice(0, at),
      at > firstDigit && wholeDigits !== "0" ? wholeDigits : "",
      group,
      indian,
    );
    const after = placeWhole(
      whole.slice(at + 1),
      at < firstDigit && wholeDigits !== "0" ? wholeDigits : "",
      group,
      indian,
    );
    return `${before}%${after}`;
  }
  return out;
}

function formatFraction(tokens: readonly Token[], slash: number, value: number): string {
  const isDigit = (token: Token) => token.t === "digit";
  // The numerator's places are the run of digit places that touches the slash.
  let start = slash;
  while (start > 0 && tokens[start - 1]?.t === "digit") start--;
  const wholePart = tokens.slice(0, start);
  const hasWhole = wholePart.some(isDigit);
  const after = tokens.slice(slash + 1);
  const fixedText = after.map((token) => (token.t === "lit" ? token.s : "")).join("");
  const fixed = after.some(isDigit) ? 0 : Number.parseInt(fixedText, 10) || 0;
  const places = Math.max(1, after.filter(isDigit).length);
  const whole = hasWhole ? Math.floor(value + 1e-12) : 0;
  const part = value - whole;
  let top = 0;
  let bottom = 1;
  if (fixed > 0) {
    bottom = fixed;
    top = Math.round(part * fixed);
  } else {
    let best = Number.POSITIVE_INFINITY;
    for (let d = 1; d < 10 ** Math.min(places, 4); d++) {
      const n = Math.round(part * d);
      const error = Math.abs(part - n / d);
      if (error < best - 1e-12) {
        best = error;
        top = n;
        bottom = d;
      }
    }
  }
  const carry = hasWhole && top === bottom;
  const shown = carry ? whole + 1 : whole;
  if (carry) top = 0;
  const lead = wholePart.map((token) => (token.t === "lit" ? token.s : "")).join("");
  if (hasWhole && top === 0) return `${shown}`;
  const wholeText = hasWhole && shown > 0 ? `${shown}${lead || " "}` : "";
  return `${wholeText}${top}/${bottom}`;
}

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const DAY_MS = 86_400_000;

/** The calendar date and time of a serial number, or null when Excel has none (below 0, past 9999). */
export function serialToParts(serial: number, date1904: boolean) {
  const days = date1904 ? serial + 1462 : serial;
  if (!Number.isFinite(days) || days < 0 || days >= 2_958_466) return null;
  // Excel believes 1900 was a leap year: day 60 is its 29 February, and days before it are one off.
  if (Math.floor(days) === 60)
    return { year: 1900, month: 2, day: 29, weekday: 3, ms: Math.round((days % 1) * DAY_MS) };
  const base = days < 60 ? Date.UTC(1899, 11, 31) : Date.UTC(1899, 11, 30);
  const date = new Date(base + Math.round(days * DAY_MS));
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
    weekday: date.getUTCDay(),
    ms: date.getTime() - Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
  };
}

/** The serial number of a calendar date, counted from 1899-12-30 as Excel does after 1 March 1900. */
export function dateToSerial(year: number, month: number, day: number): number {
  return Math.round((Date.UTC(year, month - 1, day) - Date.UTC(1899, 11, 30)) / DAY_MS);
}

function formatDate(section: Section, serial: number, options: FormatOptions): string {
  const { tokens } = section;
  // Rounded to what is shown: a tenth of a second when the format has one, else a second.
  const dotAt = tokens.findIndex(
    (token, i) => token.t === "dot" && tokens[i + 1]?.t === "digit" && i > 0,
  );
  const tenths = dotAt === -1 ? 0 : tokens.slice(dotAt + 1).filter((t) => t.t === "digit").length;
  const unit = DAY_MS / 86_400 / 10 ** Math.min(tenths, 3);
  const rounded = (Math.round((serial * DAY_MS) / unit) * unit) / DAY_MS;
  const parts = serialToParts(rounded, options.date1904);
  if (!parts) return "########";
  const seconds = Math.floor(parts.ms / 1000 + 1e-9);
  const hour = Math.floor(seconds / 3600);
  const minute = Math.floor(seconds / 60) % 60;
  const second = seconds % 60;
  const twelve = tokens.some((token) => token.t === "ampm");
  const pad = (value: number, n: number) => String(value).padStart(n, "0");
  const timed = tokens.filter((token) => token.t === "date" || token.t === "elapsed");
  let out = "";
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i] as Token;
    switch (token.t) {
      case "lit":
        out += token.s;
        break;
      case "slash":
        out += "/";
        break;
      case "comma":
        out += ",";
        break;
      case "dot":
        if (i === dotAt) {
          out += `.${pad(Math.round(parts.ms % 1000), 3).slice(0, tenths)}`;
          while (tokens[i + 1]?.t === "digit") i++;
        } else out += ".";
        break;
      case "ampm":
        out += token.short ? (hour < 12 ? "A" : "P") : hour < 12 ? "AM" : "PM";
        break;
      case "elapsed": {
        const total = Math.round(rounded * 86_400);
        const amount =
          token.c === "h"
            ? Math.floor(total / 3600)
            : token.c === "m"
              ? Math.floor(total / 60)
              : total;
        out += pad(amount, token.n);
        break;
      }
      case "date": {
        const at = timed.indexOf(token);
        const before = timed[at - 1];
        const after = timed[at + 1];
        const minutes =
          token.c === "m" &&
          token.n <= 2 &&
          ((before && before.c === "h") || (after && after.t === "date" && after.c === "s"));
        if (minutes) out += pad(minute, token.n);
        else if (token.c === "y") out += token.n <= 2 ? pad(parts.year % 100, 2) : parts.year;
        else if (token.c === "m") {
          const name = MONTHS[parts.month - 1] ?? "";
          if (token.n <= 2) out += pad(parts.month, token.n);
          else out += token.n === 3 ? name.slice(0, 3) : token.n === 5 ? name.slice(0, 1) : name;
        } else if (token.c === "d") {
          const name = DAYS[parts.weekday] ?? "";
          if (token.n <= 2) out += pad(parts.day, token.n);
          else out += token.n === 3 ? name.slice(0, 3) : name;
        } else if (token.c === "h") {
          out += pad(twelve ? hour % 12 || 12 : hour, Math.min(token.n, 2));
        } else out += pad(second, Math.min(token.n, 2));
        break;
      }
    }
  }
  return out;
}

const matches = (value: number, op: string, limit: number) =>
  op === "<"
    ? value < limit
    : op === ">"
      ? value > limit
      : op === "<="
        ? value <= limit
        : op === ">="
          ? value >= limit
          : op === "<>"
            ? value !== limit
            : value === limit;

const parsedCodes = new Map<string, Section[]>();

function sectionsOf(code: string, region: Region): Section[] {
  const short = region === "us" ? "m/d/yyyy" : "dd/mm/yyyy";
  const real = code.replace("SHORTDATE", short);
  const known = parsedCodes.get(real);
  if (known) return known;
  const sections = splitSections(real).map(parseSection);
  if (parsedCodes.size > 2000) parsedCodes.clear();
  parsedCodes.set(real, sections);
  return sections;
}

/** True when the format shows a date or a time. */
export function isDateFormat(code: string): boolean {
  return sectionsOf(code, "us")[0]?.isDate ?? false;
}

/** A number shown by an Excel number format. */
export function formatNumber(value: number, code: string, options: FormatOptions): Formatted {
  const all = sectionsOf(code, options.region);
  const numeric = all.slice(0, 3);
  let section = numeric[0] as Section;
  let size = value;
  let minus = false;
  if (numeric.some((entry) => entry.condition)) {
    const found = numeric.find((entry, i) =>
      entry.condition
        ? matches(value, entry.condition.op, entry.condition.value)
        : i > 0 || numeric.length === 1,
    );
    section = found ?? (numeric.at(-1) as Section);
    // A section for negative numbers alone says how a negative number looks.
    const onlyNegative = section.condition?.op.startsWith("<") && section.condition.value <= 0;
    minus = value < 0 && !onlyNegative;
    size = Math.abs(value);
  } else if (value < 0) {
    size = -value;
    if (numeric.length >= 2) section = numeric[1] as Section;
    else minus = true;
  } else if (value === 0 && numeric.length >= 3) {
    section = numeric[2] as Section;
  }
  const color = section.color ? { color: section.color } : {};
  if (section.isDate) return { text: formatDate(section, value, options), ...color };
  if (section.tokens.some((token) => token.t === "general")) {
    const text = section.tokens
      .map((token) =>
        token.t === "general" ? generalNumber(size) : token.t === "lit" ? token.s : "",
      )
      .join("");
    return { text: (minus ? "-" : "") + text, ...color };
  }
  if (section.tokens.some((token) => token.t === "text") && !section.tokens.some(digitPlace))
    return { text: (minus ? "-" : "") + generalNumber(size), ...color };
  if (!section.tokens.some(digitPlace)) {
    const text = section.tokens.map((token) => (token.t === "lit" ? token.s : "")).join("");
    return { text: text.trim() === "" ? "" : (minus ? "-" : "") + text, ...color };
  }
  return { text: (minus ? "-" : "") + formatDigits(section, size, options), ...color };
}

const digitPlace = (token: Token) => token.t === "digit";

/** Text shown by an Excel number format: its text section, or as it is. */
export function formatText(text: string, code: string): Formatted {
  const sections = sectionsOf(code, "us");
  const section =
    sections[3] ??
    (sections.length === 1 && sections[0]?.tokens.some((token) => token.t === "text")
      ? sections[0]
      : null);
  if (!section) return { text };
  const shown = section.tokens
    .map((token) => (token.t === "text" ? text : token.t === "lit" ? token.s : ""))
    .join("");
  return { text: shown, ...(section.color ? { color: section.color } : {}) };
}
