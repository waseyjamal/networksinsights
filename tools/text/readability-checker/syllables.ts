// How many syllables an English word has, worked out from its spelling. English spelling does not say
// for certain, so this is rules plus a short list of words the rules get wrong; the rules were tuned
// against the CMU Pronouncing Dictionary, which is not part of this site. Pure.

/** Common words the rules below miscount. */
const EXCEPTIONS: Readonly<Record<string, number>> = {
  anyone: 3,
  area: 3,
  areas: 3,
  argue: 2,
  argues: 2,
  business: 2,
  businesses: 3,
  cafe: 2,
  carriage: 2,
  cashier: 2,
  colonel: 2,
  create: 2,
  creates: 2,
  crooked: 2,
  element: 3,
  elements: 3,
  evening: 2,
  evenings: 2,
  every: 2,
  everybody: 4,
  everyday: 3,
  everyone: 3,
  everything: 3,
  everywhere: 3,
  forever: 3,
  idea: 3,
  ideas: 3,
  implement: 3,
  implements: 3,
  implemented: 4,
  implementing: 4,
  marriage: 2,
  naked: 2,
  people: 2,
  peoples: 2,
  poem: 2,
  poems: 2,
  poet: 2,
  poetry: 3,
  priest: 1,
  real: 1,
  really: 2,
  reality: 4,
  recipe: 3,
  recipes: 3,
  resume: 3,
  soldier: 2,
  soldiers: 2,
  someone: 2,
  supplement: 3,
  supplements: 3,
  wednesday: 2,
  whenever: 3,
  wherever: 3,
  whoever: 3,
  wicked: 2,
};

const VOWEL_GROUPS = /[aeiouy]+/g;

/** Vowels side by side that are two sounds: "period", "actual", "museum", "player". */
const SPLIT: readonly RegExp[] = [
  /(?:[^cstgxln]|[^l]l)io(?!u?r$)/,
  /tios?$/,
  /[^cstgx]ia(?!ge)/,
  /[^cst]ien[ct]/,
  /[^cst]iu/,
  /iet/,
  /^sci/,
  /[aeiou][^aeiou]+ie(?:r|rs|st)$/,
  /[^qg]ua(?!de|si|lm)/,
  /[^q]uous/,
  /[nt]ui/,
  /(?:^g|[^g])eo(?!u|p)/,
  /[aeiouy]ing/,
  /[aeou]y(?:[aou]|e(?!d$|s$|$))/,
  /eum$/,
  /linea|creat|pean/,
  /^(?:react|reuse|reus|reorder|reorg|reopen|reins|reinf|reint|reiss|coop|coord|coex|coeff|coinc|preem|preoc|deact)/,
];

/** First halves of compounds that end in a silent e: "homework", "sideways", "careful". */
const COMPOUND =
  /^(?:base|care|else|fire|fore(?!st)|frame|gate|here(?!d)|home|hope|life|like|line|more|name|note|page|pipe|place|safe|side|some|space|state|store|there|time|trade|type|use|wave|where|white|wide)(?=[b-df-hj-np-tv-z][a-z])/;

/** The syllables of one word made of letters a to z, in lower case. */
function countPart(word: string): number {
  const known = EXCEPTIONS[word];
  if (known !== undefined) return known;
  if (word.length <= 2) return 1;
  const first = COMPOUND.exec(word)?.[0];
  if (first) return 1 + countPart(word.slice(first.length));

  let count = word.match(VOWEL_GROUPS)?.length ?? 0;
  // A final e is silent, except after a consonant and l or r: "make" has one, "table" and "metre" two.
  if (/[^aeiouy]e$/.test(word)) {
    if (!/[^aeiouylr][lr]e$/.test(word)) count--;
  } else if (/[gq]ues?$/.test(word)) {
    count--;
  } else if (/[^aeiouy]es$/.test(word)) {
    // "-es" and "-ed" add a sound only after some letters: "boxes", "wanted", but "makes", "walked".
    if (!/(?:[sxzcg]|ch|sh|[^aeiouylr][lr])es$/.test(word)) count--;
  } else if (/[^aeiouy]ed$/.test(word)) {
    if (!/(?:[td]|[^aeiouylr][lr])ed$/.test(word)) count--;
  }
  // A silent e before a common ending: "movement", "safely", "useless".
  if (/[aeiouy][^aeiouy]+e(?:ments?|ly|ful|fully|less|ness)$/.test(word)) {
    if (!/[^aeiouylr]le(?:ments?|ness)$/.test(word)) count--;
  }
  if (/ically$/.test(word)) count--;
  for (const pair of SPLIT) if (pair.test(word)) count++;
  // "rhythm", "prism", "didn't": a consonant that carries a sound of its own.
  if (/[sth]ms?$/.test(word)) count++;
  if (/[^aeiou]n't$/.test(word)) count++;
  return Math.max(1, count);
}

/**
 * The syllables of a word as written. Parts joined by a hyphen are counted one by one, accents are
 * dropped first, a number counts as one, and capitals with no vowel are spelled out: PDF has three.
 */
export function syllables(word: string): number {
  const plain = word.normalize("NFD").replace(/\p{M}/gu, "").replace(/’/g, "'");
  let total = 0;
  for (const part of plain.split("-")) {
    if (/^[B-DF-HJ-NP-TV-XZ]{2,6}$/.test(part)) {
      total += part.length + 2 * (part.split("W").length - 1);
      continue;
    }
    const lower = part.toLowerCase();
    const owned = /^(.+)'s$/.exec(lower)?.[1];
    const letters = (owned ?? lower).replace(/[^a-z']/g, "").replace(/^'+|'+$/g, "");
    if (letters === "") {
      total += part === "" ? 0 : 1;
      continue;
    }
    total += countPart(letters.endsWith("n't") ? letters : letters.replace(/'/g, ""));
    // "the page's" has one more than "the page", "the word's" has not.
    if (owned && /(?:[sxz]|ch|sh|[cgsz]e)$/.test(owned)) total++;
  }
  return Math.max(1, total);
}
