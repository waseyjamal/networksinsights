// Kruti Dev 010 to Unicode Hindi and back (ADR 0093). Kruti Dev stores what the eye sees, left to
// right; Unicode stores what the tongue says. Three things therefore change places: ि is drawn
// before its letters and spoken after them, the reph (र् above a letter) is drawn after the
// syllable and spoken before it, and a half letter followed by an upright is one whole letter. Both
// directions work on whole syllables, so nothing is moved by searching and replacing. Pure.

import { splitEnglish } from "./english";
import { FULL, HALANT, HALF, MARKS, NUKTA, SIGNS, VOWELS, WITH_VOWEL } from "./table";

type Token =
  | { kind: "full"; text: string; vowel?: string }
  | { kind: "half"; text: string }
  | { kind: "vowel"; text: string }
  | { kind: "sign"; text: string }
  | { kind: "mark"; text: string }
  /** ि, drawn before its letters; with the anusvara and the reph some glyphs carry too. */
  | { kind: "i"; anusvara: boolean; reph: boolean }
  /** The reph, drawn after its syllable; ± has an anusvara, Ê the vowel ी. */
  | { kind: "reph"; before: string; after: string }
  /** A letter below or after the one before it: ्र or ्य. */
  | { kind: "joined"; text: string }
  | { kind: "halant" }
  | { kind: "nukta" }
  | { kind: "dots" };

function buildTokens(): Map<string, Token> {
  const map = new Map<string, Token>();
  for (const [key, text] of Object.entries(FULL)) map.set(key, { kind: "full", text });
  for (const [key, [text, vowel]] of Object.entries(WITH_VOWEL))
    map.set(key, { kind: "full", text, vowel });
  for (const [key, text] of Object.entries(HALF)) map.set(key, { kind: "half", text });
  for (const [key, text] of Object.entries(VOWELS)) map.set(key, { kind: "vowel", text });
  for (const [key, text] of Object.entries(SIGNS)) map.set(key, { kind: "sign", text });
  for (const [key, text] of Object.entries(MARKS)) map.set(key, { kind: "mark", text });
  map.set("f", { kind: "i", anusvara: false, reph: false });
  map.set("Ç", { kind: "i", anusvara: true, reph: false });
  map.set("¯", { kind: "i", anusvara: true, reph: false });
  map.set("Æ", { kind: "i", anusvara: false, reph: true });
  map.set("É", { kind: "i", anusvara: true, reph: true });
  map.set("Z", { kind: "reph", before: "", after: "" });
  map.set("±", { kind: "reph", before: "", after: "ं" });
  map.set("Ê", { kind: "reph", before: "ी", after: "" });
  for (const key of ["z", "ª"]) map.set(key, { kind: "joined", text: "र" });
  for (const key of ["î", "Ó"]) map.set(key, { kind: "joined", text: "य" });
  map.set("~", { kind: "halant" });
  map.set("+", { kind: "nukta" });
  map.set("%", { kind: "dots" });
  map.set("b±", { kind: "vowel", text: "ईं" });
  return map;
}

let tokenMap: Map<string, Token> | null = null;
const tokens = () => {
  tokenMap ??= buildTokens();
  return tokenMap;
};
/** The longest key, "vks", and the characters that keys longer than one begin with. */
const LONGEST = 3;
const LONG_STARTS = "vbk,A";

/** A syllable being put together. */
interface Syllable {
  reph: boolean;
  /** Letters joined by halants; ends in one while `open`. */
  letters: string;
  /** Waits for its next letter, or for the upright that makes its last half letter whole. */
  open: false | "half" | "halant";
  i: boolean;
  vowels: string;
  /** ं ँ ः, always written last. */
  tail: string;
}

const TAIL = /[ंँः]/;
const LETTER = /[क-ह]़?$/;

/** Vowel signs drawn as two glyphs, in either order, are one sign. */
function joinVowels(signs: string): string {
  if (signs.length < 2) return signs;
  const has = (sign: string) => signs.includes(sign);
  if (has("ा") && has("े")) return "ो";
  if (has("ा") && has("ै")) return "ौ";
  if (has("ा") && has("ॅ")) return "ॉ";
  return [...new Set(signs)].join("");
}

function writeSyllable(syllable: Syllable): string {
  const vowels = joinVowels(syllable.vowels);
  // ि fills the place of the upright, so an ा typed with it draws nothing new.
  const sign = syllable.i ? `ि${vowels.replace("ा", "")}` : vowels;
  const tail = syllable.tail.length < 2 ? syllable.tail : [...new Set(syllable.tail)].join("");
  return `${syllable.reph ? `र${HALANT}` : ""}${syllable.letters}${sign}${tail}`;
}

/**
 * Words that end in a visarga. Kruti Dev draws ः and : with one key, "%", so at the end of a word the
 * word itself has to say which: these take ः, and any other word is a label with a colon.
 */
const VISARGA_WORDS = new Set(
  (
    "अत अंत अन्त पुन प्रात प्राय छ नम सुखिन निरामया शान्ति शांति स्वत वस्तुत मूलत मुख्यत पूर्णत संपूर्णत सम्पूर्णत अंशत " +
    "सामान्यत साधारणत विशेषत संभवत सम्भवत स्वभावत फलत परिणामत निष्कर्षत अधिकांशत स्पष्टत प्रथमत तत्वत तत्त्वत " +
    "यथार्थत प्रत्यक्षत परोक्षत आंशिकत सर्वत पूर्वत क्रमश अक्षरश शब्दश शतश कोटिश"
  ).split(" "),
);

export interface ToUnicodeOptions {
  /** Turn 0 to 9 into ० to ९. Kruti Dev draws them as 0 to 9, so they stay by default. */
  hindiDigits?: boolean;
  /** Leave words that can only be English, for text pasted without its fonts. */
  keepEnglish?: boolean;
}

/** Kruti Dev 010 text as Unicode Hindi. Characters the font has no Hindi piece for stay. */
export function toUnicode(input: string, options: ToUnicodeOptions = {}): string {
  if (!options.keepEnglish) return convertRun(input, options);
  return splitEnglish(input)
    .map((piece) => (piece.english ? piece.text : convertRun(piece.text, options)))
    .join("");
}

function convertRun(input: string, options: ToUnicodeOptions): string {
  const map = tokens();
  let out = "";
  let current: Syllable | null = null;
  let waiting: { anusvara: boolean; reph: boolean } | null = null;

  const flush = () => {
    if (current) out += writeSyllable(current);
    current = null;
  };
  /** A lone ि that never met a letter is written where it stands. */
  const drop = () => {
    if (waiting) out += `${waiting.reph ? `र${HALANT}` : ""}ि${waiting.anusvara ? "ं" : ""}`;
    waiting = null;
  };
  const stand = (text: string) => {
    flush();
    drop();
    out += text;
  };
  const start = (letters: string, open: Syllable["open"]): Syllable => {
    flush();
    const made: Syllable = { reph: false, letters, open, i: false, vowels: "", tail: "" };
    current = made;
    return made;
  };
  /** The syllable's letters are whole: a waiting ि belongs to them. */
  const close = (syllable: Syllable) => {
    syllable.open = false;
    if (!waiting) return;
    syllable.i = true;
    if (waiting.reph) syllable.reph = true;
    if (waiting.anusvara) syllable.tail += "ं";
    waiting = null;
  };
  const addLetters = (text: string): Syllable => {
    let syllable = current as Syllable | null;
    if (syllable?.open) syllable.letters += text;
    else syllable = start(text, false);
    return syllable;
  };

  for (let at = 0; at < input.length; ) {
    let token: Token | undefined;
    let size = LONG_STARTS.includes(input[at] ?? "") ? Math.min(LONGEST, input.length - at) : 1;
    for (; size > 0; size--) {
      token = map.get(input.slice(at, at + size));
      if (token) break;
    }
    if (!token) {
      const char = String.fromCodePoint(input.codePointAt(at) ?? 32);
      const digit = options.hindiDigits && /[0-9]/.test(char);
      stand(digit ? String.fromCharCode(0x966 + Number(char)) : char);
      at += char.length;
      continue;
    }
    at += size;
    const syllable = current as Syllable | null;
    switch (token.kind) {
      case "half": {
        const made = addLetters(token.text + HALANT);
        made.open = "half";
        break;
      }
      case "full": {
        const made = addLetters(token.text);
        close(made);
        if (token.vowel) made.vowels += token.vowel;
        break;
      }
      case "vowel": {
        drop();
        const [vowel = "", tail = ""] = token.text.endsWith("ं")
          ? [token.text.slice(0, -1), "ं"]
          : [token.text];
        start(vowel, false).tail = tail;
        break;
      }
      case "sign": {
        if (!syllable) {
          stand(token.text);
          break;
        }
        let signs = token.text;
        if (syllable.open) {
          // The upright of "k" makes a half letter whole: "[k" is ख, and "[kk" is खा.
          syllable.letters = syllable.letters.slice(0, -1);
          if (syllable.open === "half" && /^[ाोौॉ]/.test(signs))
            signs = { "ा": "", "ो": "े", "ौ": "ै", "ॉ": "ॅ" }[signs] ?? signs;
          close(syllable);
        }
        for (const sign of signs) {
          if (TAIL.test(sign)) syllable.tail += sign;
          else syllable.vowels += sign;
        }
        break;
      }
      case "i":
        flush();
        drop();
        waiting = { anusvara: token.anusvara, reph: token.reph };
        break;
      case "reph":
        if (!syllable) {
          stand(`${token.before}र${HALANT}${token.after}`);
          break;
        }
        syllable.vowels += token.before;
        syllable.tail += token.after;
        syllable.reph = true;
        if (syllable.open) {
          syllable.letters = syllable.letters.slice(0, -1);
          close(syllable);
        }
        break;
      case "joined":
        if (!syllable) stand(HALANT + token.text);
        else {
          syllable.letters += (syllable.open ? "" : HALANT) + token.text;
          if (syllable.open) close(syllable);
        }
        break;
      case "halant":
        if (syllable && !syllable.open && syllable.vowels === "" && LETTER.test(syllable.letters)) {
          syllable.letters += HALANT;
          syllable.open = "halant";
        } else if (!syllable?.open) stand(HALANT);
        break;
      case "nukta":
        if (!syllable) stand(NUKTA);
        else if (syllable.open)
          syllable.letters = `${syllable.letters.slice(0, -1)}${NUKTA}${HALANT}`;
        else syllable.letters += NUKTA;
        break;
      case "dots": {
        // Inside a word it is a visarga (दुःख). At its end the word decides.
        const next = map.get(input[at] ?? "");
        const inside = next !== undefined && next.kind !== "mark" && next.kind !== "dots";
        if (syllable && inside) syllable.tail += "ः";
        else {
          stand("");
          // Only the last few characters: looking through all of a long text at every "%" is slow.
          const tail = out.slice(-24);
          const word = /[ऀ-ॿ]+$/.exec(tail)?.[0] ?? "";
          // "50%" is a percentage, "10%30" the time 10:30.
          if (/\d$/.test(tail)) out += /\d/.test(input[at] ?? "") ? ":" : "%";
          else out += VISARGA_WORDS.has(word) ? "ः" : ":";
        }
        break;
      }
      case "mark":
        stand(token.text);
        break;
    }
  }
  flush();
  drop();
  return out.normalize("NFC");
}

// ---------------------------------------------------------------------------------------------
// Unicode to Kruti Dev

interface Writing {
  full: Map<string, string>;
  half: Map<string, string>;
  vowels: Map<string, string>;
  marks: Map<string, string>;
}

/** Keys that draw a glyph another key draws too, and glyphs typists build from two others. */
const SELDOM = new Set([
  "Ã",
  "Ä",
  "Á",
  "Ì",
  "Í",
  "Î",
  "Ï",
  "Ô",
  "Ò",
  "£",
  "Ö",
  "è",
  "Ë",
  "Ü",
  "Ÿ",
  "é",
  "™",
]);
const CURLY = new Set(["‘", "’", "“", "”"]);
/** The letters whose ्र and ्य are drawn below or beside them with keys of their own. */
const ROUND = new Set(["ट", "ठ", "ड", "ढ", "छ"]);

function buildWriting(): Writing {
  const flip = (table: Readonly<Record<string, string>>) => {
    const map = new Map<string, string>();
    for (const [key, text] of Object.entries(table))
      if (!SELDOM.has(key) && !CURLY.has(key) && !map.has(text)) map.set(text, key);
    return map;
  };
  const half = flip(HALF);
  const full = flip(FULL);
  for (const [text, key] of half) if (!full.has(text)) full.set(text, `${key}k`);
  return { full, half, vowels: flip(VOWELS), marks: flip(MARKS) };
}

let writingMap: Writing | null = null;
const writing = () => {
  writingMap ??= buildWriting();
  return writingMap;
};

const SIGN_KEYS: Readonly<Record<string, string>> = {
  "ा": "k",
  "ी": "h",
  "ु": "q",
  "ू": "w",
  "ृ": "`",
  "े": "s",
  "ै": "S",
  "ो": "ks",
  "ौ": "kS",
  "ॅ": "W",
  "ॉ": "‚",
};
const TAIL_KEYS: Readonly<Record<string, string>> = { "ं": "a", "ँ": "¡", "ः": "%" };
const WITH_VOWEL_KEYS: Readonly<Record<string, string>> = {
  रु: "#",
  रू: ":",
  कृ: "—",
  दृ: "–",
  हृ: "â",
};
/** Signs of other keyboards that Kruti Dev draws with a key of its own. */
const OTHER_KEYS: Readonly<Record<string, string>> = { ":": "%", "–": "&", "—": "&", "…": "---" };

/** The letters of one syllable ("क्षत्र"), as keys. `cut` leaves the last letter half. */
function letterKeys(letters: readonly string[], cut: boolean): string {
  const { full, half } = writing();
  let keys = "";
  for (let at = 0; at < letters.length; ) {
    // The longest joined glyph first: three letters, then two, then one.
    for (let size = Math.min(3, letters.length - at); size > 0; size--) {
      const group = letters.slice(at, at + size);
      const text = group.join(HALANT);
      const last = at + size === letters.length && !cut;
      const bare = text.replace(NUKTA, "");
      const nukta = text === bare ? "" : "+";
      let key = last ? full.get(text) : half.get(text);
      if (key === undefined && size === 1) {
        if (last) {
          const plain = full.get(bare);
          // The dot goes under a half letter before its upright: "[+k" is ख़.
          key =
            plain?.endsWith("k") && plain.length > 1
              ? `${plain.slice(0, -1)}${nukta}k`
              : plain && plain + nukta;
        } else {
          const plain = half.get(bare);
          key = plain ? plain + nukta : full.has(bare) ? `${full.get(bare)}${nukta}~` : undefined;
        }
      }
      if (key === undefined && size === 2 && last) {
        const [first = "", second = ""] = group;
        const plain = full.get(first);
        if (second === "र" && first === "ह") key = "ºz";
        else if (second === "र" && plain) key = plain + (ROUND.has(first) ? "ª" : "z");
        else if (second === "य" && plain && ROUND.has(first)) key = `${plain}î`;
      }
      if (key === undefined) {
        if (size === 1) {
          keys += text;
          at++;
        }
        continue;
      }
      keys += key;
      at += size;
      break;
    }
  }
  return keys;
}

const SYLLABLE = /([क-ह]़?(?:्[क-ह]़?)*)(्?)([ािीुूृेैोौॅॉ]*)([ंँः]*)|([अ-औॠऍऑ])([ंँः]*)/gu;

/** Unicode Hindi as Kruti Dev 010 text: it reads as Hindi only when that font is set. */
export function toKrutiDev(input: string): string {
  const { vowels, marks } = writing();
  const text = input.normalize("NFD").replace(/[\u200B-\u200D\uFEFF]/g, "");
  const tailKeys = (tail: string) => [...tail].map((sign) => TAIL_KEYS[sign] ?? sign).join("");
  let out = "";
  const others = (part: string) => {
    let open = true;
    for (const [index, char] of [...part].entries()) {
      if (char === '"' || char === "'") {
        // Straight quotes are letters in the font: write the curly ones it has, open or closed.
        open = index > 0 ? /[\s([{]/.test(part[index - 1] ?? " ") : out === "" || /\s$/.test(out);
        out += char === '"' ? (open ? "Þ" : "ß") : open ? "^" : "*";
      } else out += OTHER_KEYS[char] ?? marks.get(char) ?? char;
    }
  };
  let done = 0;
  for (const match of text.matchAll(SYLLABLE)) {
    others(text.slice(done, match.index));
    done = match.index + match[0].length;
    const [, cluster, halant, signs = "", tail = "", vowel, vowelTail = ""] = match;
    if (vowel) {
      out += (vowels.get(vowel) ?? vowel) + tailKeys(vowelTail);
      continue;
    }
    const letters = (cluster ?? "").split(HALANT);
    // र् before another letter is the reph, drawn after the syllable's vowel signs.
    const reph = letters.length > 1 && letters[0] === "र";
    if (reph) letters.shift();
    const lastLetter = letters.at(-1) ?? "";
    const whole = halant ? "" : (WITH_VOWEL_KEYS[lastLetter + signs] ?? "");
    const joinedBelow = letters.length > 1 && lastLetter === "र";
    let keys: string;
    if (whole && !joinedBelow) keys = letterKeys(letters.slice(0, -1), true) + whole;
    else if (halant && letters.length > 0) keys = letterKeys(letters, true);
    else {
      keys = letterKeys(letters, false);
      for (const sign of signs) keys += SIGN_KEYS[sign] ?? "";
    }
    // A half letter alone at the end of a word is written with the halant below it: "जगत्".
    if (halant && !keys.endsWith("~")) keys = `${letterKeys(letters, false)}~`;
    out += (signs.includes("ि") ? "f" : "") + keys + (reph ? "Z" : "") + tailKeys(tail);
  }
  others(text.slice(done));
  return out;
}
