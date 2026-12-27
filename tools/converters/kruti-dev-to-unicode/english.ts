// English words inside pasted Kruti Dev text. Copied text loses its fonts, so "PDF Q+kby" is an
// English word followed by a Hindi one, and nothing marks the difference. These rules keep a word only
// when it can hardly be Hindi typed in Kruti Dev. Pure.

/** Addresses and file names. */
const ADDRESS =
  /^(?:https?:\/\/\S+|www\.\S+|[\w.+-]+@[\w-]+(?:\.[\w-]+)+|[\w-]+\.(?:com|in|org|net|gov|edu|co|pdf|docx?|xlsx?|pptx?|txt|zip|jpe?g|png|mp[34]|csv|html?))$/i;

/** Capitals only, digits and hyphens allowed: PDF, GST, COVID-19. "AA" is ॥. */
const CAPITALS = /^(?!AA$)[A-Z]{2,}(?:-?\d+)?$/;

/** A Hindi word never starts with a vowel sign, and these keys are vowel signs: "Word", "help". */
const STARTS_WITH_SIGN = /^[WwaqhksSZz][a-zA-Z]{2,}$/;

/**
 * Common English words whose Kruti Dev reading is no Hindi word. Short words such as "us" (ने), "is",
 * "do" or "dye" (कलम) are missing on purpose: they are kept only between English words.
 */
const WORDS = new Set(
  (
    "account address amount android app application apply april are area august bank based batch been before best big bill " +
    "book branch business button call can card care case center centre chapter check chrome city class click code college " +
    "com company complete computer contact copy cost could country course court customer daily data date day december " +
    "department design details digital director district document does download each edit education email employee english " +
    "error excel exam example facebook february file final find fine first font form format free friday from full general " +
    "get give good google government grade great group guide home hospital hour house idea image important india indian " +
    "information instagram international internet invoice january job july june keyboard language laptop last law letter " +
    "level library life like limited line link list live loan login look mail main make management manager march market may " +
    "medical meeting member message microsoft mobile monday month more name national net network new news next not note notice " +
    "november number october office officer online only open order other our output page paper part password pay payment " +
    "people percent phone photo place plan please point police post power price print printer private problem process product " +
    "project public railway rate read receipt record registration report request result road rule salary saturday scan " +
    "science screen search secretary see send september server service shop sign site size software some start state station " +
    "story student sunday support system table tax team test text than thank that the their them then there these they thing " +
    "this thursday time title today total town train transfer tuesday type under university update upload urgent use user " +
    "users video view village visit was water web website wednesday week welcome well were what when where which who will " +
    "windows with word work world would write year yes you your youtube"
  ).split(" "),
);

/** Words kept only next to an English word: alone they may be Hindi in Kruti Dev. */
const BETWEEN = new Set(
  "a am an and any as at be but by do for go had has have he her his i if in is it its me my no of off on or she so to up us we".split(
    " ",
  ),
);

export interface Piece {
  text: string;
  /** Kept as it is; the rest is Kruti Dev. */
  english: boolean;
}

/** Pasted text cut into Kruti Dev and English, in order; joined together it is the text again. */
export function splitEnglish(text: string): Piece[] {
  const parts = text.split(/(\s+)/);
  const words = parts.map((part) => {
    // Most punctuation keys are letters in Kruti Dev ("'kgj" is शहर), so only brackets and quotes may
    // stand before an English word, and only stops, brackets and quotes after it.
    const match = /^([^A-Za-z0-9]*)(.*?)([^A-Za-z0-9]*)$/s.exec(part);
    const core = match?.[2] ?? "";
    const lower = core.toLowerCase();
    const [before = "", after = ""] = [match?.[1], match?.[3]];
    const edges = /^[("'¼]*$/.test(before) && /^[.,;:!?)"'½&\]-]*$/.test(after);
    const word =
      ADDRESS.test(core) ||
      CAPITALS.test(core) ||
      WORDS.has(lower) ||
      (/^[(¼]*$/.test(before) && STARTS_WITH_SIGN.test(core));
    return { before, core, after, sure: edges && word, maybe: edges && BETWEEN.has(lower) };
  });
  // Every second part is white space, so the neighbours of a word are two steps away.
  const english = words.map((word) => word.sure);
  for (const order of [1, -1]) {
    const from = order === 1 ? 0 : words.length - 1;
    for (let at = from; at >= 0 && at < words.length; at += order)
      if (words[at]?.maybe && english[at - 2 * order]) english[at] = true;
  }
  const pieces: Piece[] = [];
  const add = (piece: string, isEnglish: boolean) => {
    if (piece === "") return;
    const last = pieces.at(-1);
    if (last?.english === isEnglish) last.text += piece;
    else pieces.push({ text: piece, english: isEnglish });
  };
  const plain = (edge: string) => /^[\s.,;:!?()"']*$/.test(edge);
  words.forEach((word, at) => {
    if (!english[at]) {
      add(parts[at] ?? "", false);
      return;
    }
    add(word.before, plain(word.before));
    add(word.core, true);
    add(word.after, plain(word.after));
  });
  return pieces;
}
