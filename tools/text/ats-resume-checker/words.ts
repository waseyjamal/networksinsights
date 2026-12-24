// The words of a job advert, and which of them a resume holds (ADR 0093). Picking them is plain
// counting: no model and no list of "good" words, so the visitor can see why each is there and change
// the list. Pure.

/** Words every advert uses, which say nothing about the job itself. */
const COMMON = new Set(
  `a about above across after all also always am an and any anyone apply applying applicant applicants application
applications are area areas around as ask at attractive available away back based be because been before being below
benefit benefits best better between beyond big both bring build but by can candidate candidates career
careers click come comfortable committed company company's competitive contact could culture current currently daily
date day days deadline description desirable desired details did different do does doing done down due duties duty
during each eager either email employee employees employer employment encourage ensure ensuring environment equal
equivalent essential etc even every everyone exceptional excellent excited exciting expect expected experience
experienced familiar familiarity fast few field find first flexible following for forward friendly from full fully
further gain get give given go good great group grow growing growth had hand hands happy hard has have having he
help helping her here high highly him hire hiring his hours how however i ideal ideally if immediate important in
include includes including individual individuals initiative into is it its itself job jobs join joining just keen
keep key kind know knowledge large lead least level life like location long look looking lot love made main maintain
make making many match may me meet member members mid min minimum month monthly months more most much must my name
need needed needs new next nice no nor not now number of off offer offered offers office on once one ongoing only
open opportunities opportunity or order other others our ours out outstanding over overall own paid part parts
passion passionate pay people per perks permanent person personal place please plenty plus position positions
possess possible preferable preferably preferred previous proactive proficiency proficient profile proud proven
provide provided providing put qualification qualifications qualified quickly range rapidly ready real really
receive related relevant require required requirement requirements requires responsibilities responsibility
responsible right role roles run salary same see seek seeking self send senior set several shall share she
should show similar simple since skill skilled skills small so solid some someone something soon start starter
starting status still strong strongly submit successful such suitable summary support sure take taking team teams
than that the their them themselves then there these they thing things think this those three through throughout
time times to today together too top track tradition two type under understand understanding unique until up upon us
use used using usually various very via visit want was way we week weekly weeks welcome well were what when where
whether which while who whole whom whose why wide will willing willingness with within without won't work worked
worker working works world would write year yearly years yet you you'll you're your yours yourself we're we'll
we've it's don't ability able abilities across-the-board degree bachelor bachelor's master's lakh lpa ctc pm
monday tuesday wednesday thursday friday saturday sunday january february march april june july august september
october november december`.split(/\s+/),
);

export interface Token {
  text: string;
  /** Where it stands: sentences are numbered, so a phrase never crosses one. */
  sentence: number;
  /** The first word of its sentence or line, whose capital means nothing. */
  first: boolean;
  /** Whether only a space parts it from the word before. */
  joined: boolean;
}

/** Words, with the marks that belong to them: C++, C#, .NET, Node.js, CI/CD, R&D, problem-solving. */
const WORD =
  /(?<![\p{L}\p{N}])\.NET\b|\b[A-Z]{1,3}\/[A-Z]{1,3}\b|[\p{L}\p{N}][\p{L}\p{M}\p{N}]*(?:[+#]+(?![\p{L}\p{N}]))?(?:[.&'’-][\p{L}\p{N}][\p{L}\p{M}\p{N}]*)*/gu;

export function tokensOf(text: string): Token[] {
  const tokens: Token[] = [];
  let sentence = 0;
  let end = 0;
  let first = true;
  for (const match of text.matchAll(WORD)) {
    const gap = text.slice(end, match.index);
    if (end > 0 && /[\n.!?:;•·|]/.test(gap)) {
      sentence++;
      first = true;
    }
    tokens.push({ text: match[0].replace(/’/g, "'"), sentence, first, joined: gap === " " });
    first = false;
    end = match.index + match[0].length;
  }
  return tokens;
}

const isCommon = (word: string) =>
  COMMON.has(word.toLowerCase().replace(/'s$/, "")) || COMMON.has(word.toLowerCase());
/** Written in a way that marks a name: capitals inside, a sign, or a digit with letters. */
const isMarked = (word: string) =>
  /[+#]|\p{L}\d|\d\p{L}|^\./u.test(word) ||
  /^\p{Lu}[\p{Lu}&/]+$/u.test(word) ||
  /\p{Ll}\p{Lu}/u.test(word);
const isCapital = (word: string) => /^\p{Lu}/u.test(word);
const isWord = (word: string) =>
  !/^[\d.,'-]+$/.test(word) && (word.length > 2 || isMarked(word)) && !isCommon(word);

/** The words and short phrases that matter most in an advert: said often, or written as names. */
export function advertWords(advert: string, most: number): string[] {
  const tokens = tokensOf(advert);
  interface Term {
    text: string;
    count: number;
    named: boolean;
    words: number;
    order: number;
  }
  const terms = new Map<string, Term>();
  const note = (words: readonly Token[], order: number) => {
    const text = words.map((word) => word.text).join(" ");
    const key = text.toLowerCase();
    // A phrase of capitals is a name; its first word may only be the start of a sentence.
    const named =
      words.some((word) => isMarked(word.text)) ||
      words.every((word) => isCapital(word.text) && (!word.first || words.length > 2));
    const known = terms.get(key);
    if (known) {
      known.count++;
      known.named ||= named;
      if (named && !isCapital(known.text)) known.text = text;
    } else terms.set(key, { text, count: 1, named, words: words.length, order });
  };
  tokens.forEach((token, index) => {
    if (!isWord(token.text)) return;
    note([token], index);
    const words = [token];
    for (let next = index + 1; next < tokens.length && words.length < 3; next++) {
      const word = tokens[next];
      if (!word?.joined || word.sentence !== token.sentence || !isWord(word.text)) break;
      words.push(word);
      note([...words], index);
    }
  });
  const kept = [...terms.values()].filter(
    ({ words, count, named }) => words === 1 || count > 1 || named,
  );
  // "machine" goes when it is said only inside "machine learning".
  const single = kept.filter(
    (term) =>
      !kept.some(
        (longer) =>
          longer.words > term.words &&
          longer.count >= term.count &&
          ` ${longer.text.toLowerCase()} `.includes(` ${term.text.toLowerCase()} `),
      ),
  );
  const weight = ({ count, named, words }: Term) => count + (named ? 2 : 0) + (words > 1 ? 1 : 0);
  return single
    .sort((a, b) => weight(b) - weight(a) || a.order - b.order)
    .slice(0, most)
    .map(({ text }) => text);
}

/** A word without its ending, so "managed" meets "management". Rough, and shown as "another form". */
export function stemOf(word: string): string {
  let stem = word;
  for (let turn = 0; turn < 3; turn++) {
    const shorter = stem.replace(/(?:'s|ations?|ings?|ements?|ments?|ed|es|s|ly|e)$/, "");
    if (
      shorter === stem ||
      shorter.length < 4 ||
      (stem.endsWith("ss") && shorter.length === stem.length - 1)
    )
      break;
    stem = shorter;
  }
  return stem.replace(/([bdglmnprt])\1$/, "$1").replace(/(?<=\w{3})[iy]$/, "");
}

/** Words as they are compared: small letters, no dots inside, hyphens as spaces. */
const comparable = (text: string): string[] =>
  tokensOf(text)
    .flatMap(({ text: word }) => word.toLowerCase().split(/-/))
    .map((word) => word.replace(/(?!^)\./g, ""))
    .filter(Boolean);

export type Match =
  | { word: string; state: "found" }
  | { word: string; state: "form"; as: string }
  | { word: string; state: "missing" };

/** Which of `wanted` stand in the resume as written, in another form, or not at all. */
export function matchWords(wanted: readonly string[], resume: string): Match[] {
  const have = comparable(resume);
  const stems = have.map(stemOf);
  const at = (words: readonly string[], list: readonly string[]) => {
    const [first] = words;
    if (first === undefined) return -1;
    for (let from = list.indexOf(first); from !== -1; from = list.indexOf(first, from + 1))
      if (words.every((word, offset) => list[from + offset] === word)) return from;
    return -1;
  };
  return wanted.map((word) => {
    const parts = comparable(word);
    if (at(parts, have) !== -1) return { word, state: "found" };
    const from = at(parts.map(stemOf), stems);
    return from === -1
      ? { word, state: "missing" }
      : { word, state: "form", as: have.slice(from, from + parts.length).join(" ") };
  });
}
