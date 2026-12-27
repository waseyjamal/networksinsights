import { describe, expect, it } from "vitest";
import {
  easeBand,
  grades,
  gradeWords,
  LONG_SENTENCE,
  notLatin,
  readSentence,
  run,
  segments,
  splitSentences,
  syllables,
} from "./logic";

describe("syllables", () => {
  it.each([
    ["cat", 1],
    ["make", 1],
    ["table", 2],
    ["metre", 2],
    ["walked", 1],
    ["wanted", 2],
    ["boxes", 2],
    ["makes", 1],
    ["movement", 2],
    ["safely", 2],
    ["homework", 2],
    ["period", 3],
    ["million", 2],
    ["nation", 2],
    ["actual", 3],
    ["language", 2],
    ["player", 2],
    ["unique", 2],
    ["being", 2],
    ["rhythm", 2],
    ["didn't", 2],
    ["readability", 5],
    ["responsibility", 6],
    ["communication", 5],
    ["experience", 4],
    ["scientific", 4],
    ["hundred", 2],
    ["people", 2],
    ["every", 2],
    ["the", 1],
  ])("%s has %i", (word, count) => {
    expect(syllables(word)).toBe(count);
  });

  it("counts the parts of a hyphenated word, numbers as one and capitals letter by letter", () => {
    expect(syllables("well-known")).toBe(2);
    expect(syllables("state-of-the-art")).toBe(4);
    expect(syllables("2026")).toBe(1);
    expect(syllables("PDF")).toBe(3);
    expect(syllables("WWW")).toBe(9);
    expect(syllables("café")).toBe(2);
    expect(syllables("package’s")).toBe(3);
    expect(syllables("word's")).toBe(1);
  });
});

describe("splitSentences", () => {
  it("ends a sentence at . ! ? and keeps closing quotes with it", () => {
    expect(splitSentences('She said "Stop!" Then he left. Did he? Yes…')).toEqual([
      'She said "Stop!"',
      "Then he left.",
      "Did he?",
      "Yes…",
    ]);
  });

  it("does not stop at short forms, initials, decimals or a lower-case next word", () => {
    expect(splitSentences("Dr. Rao met Mr. J. K. Shah at 3.30 p.m. on Monday.")).toHaveLength(1);
    expect(splitSentences("Use a tool, e.g. This one. It costs 4.50 today.")).toEqual([
      "Use a tool, e.g. This one.",
      "It costs 4.50 today.",
    ]);
    expect(splitSentences("We sell pens, ink, etc. Call us. So do I. Bye.")).toEqual([
      "We sell pens, ink, etc.",
      "Call us.",
      "So do I.",
      "Bye.",
    ]);
  });

  it("lets headings and list items stand on their own, and joins wrapped lines", () => {
    const text =
      "A heading\n\nOne line that\nwraps here.\n- first item\n- second item\n2. third item";
    expect(splitSentences(text)).toEqual([
      "A heading",
      "One line that wraps here.",
      "first item",
      "second item",
      "third item",
    ]);
  });

  it("drops pieces with no words", () => {
    expect(splitSentences(" *** \n\n -- \n\n")).toEqual([]);
  });
});

describe("the formulas", () => {
  // 100 words, 5 sentences, 150 syllables, 450 characters, 12 polysyllables, 10 hard words:
  // each value worked out by hand from the published formula.
  const counts = {
    words: 100,
    sentences: 5,
    syllables: 150,
    characters: 450,
    polysyllables: 12,
    hardWords: 10,
  };

  it("match a calculation by hand", () => {
    expect(grades(counts)).toEqual({
      readingEase: 59.6, // 206.835 - 20.3 - 126.9 = 59.635
      fleschKincaid: 9.9, // 7.8 + 17.7 - 15.59 = 9.91
      gunningFog: 12, // 0.4 * (20 + 10)
      smog: 12, // 1.043 * sqrt(72) + 3.1291 = 11.979
      colemanLiau: 9.2, // 26.46 - 1.48 - 15.8 = 9.18
      ari: 9.8, // 21.195 + 10 - 21.43 = 9.765
    });
  });

  it("score an easy text far below a hard one", () => {
    const easy = run({ text: "The cat sat on the mat. It was warm. The dog ran to the park." });
    const hard = run({
      text: "Notwithstanding the aforementioned considerations, organisational responsibilities necessitate comprehensive documentation of administrative procedures.",
    });
    expect(easy?.readingEase).toBeGreaterThan(100);
    expect(hard?.readingEase).toBeLessThan(0);
    expect((hard?.grade ?? 0) - (easy?.grade ?? 0)).toBeGreaterThan(12);
  });

  it("gives the middle one of the five grades", () => {
    const report = run({ text: "This is a plain text. It has a few short sentences in it." });
    const sorted = Object.values(report?.grades ?? {}).sort((a, b) => a - b);
    expect(report?.grade).toBe(sorted[2]);
  });

  it("has nothing to say about a text with no words", () => {
    expect(run({ text: "" })).toBeNull();
    expect(run({ text: " … !!! " })).toBeNull();
  });
});

describe("the examples on the page", () => {
  it("score what the page says", () => {
    expect(run({ text: "The cat sat on the mat" })?.readingEase).toBe(116.1);
    const hard = run({
      text: "Organisational responsibilities necessitate comprehensive documentation",
    });
    expect(hard?.counts.syllables).toBe(25);
    expect(hard?.readingEase).toBe(-221.2);
  });
});

describe("hard words", () => {
  const hard = (text: string) =>
    readSentence(text)
      .words.filter((word) => word.hard)
      .map((word) => word.text);

  it("leaves out names, easy hyphenated words, and -ed, -es and -ing endings", () => {
    expect(hard("We visited Alexandria and created a ready-made factory.")).toEqual(["factory"]);
    expect(hard("Considerable information")).toEqual(["Considerable", "information"]);
  });

  it("are listed by how often they are used", () => {
    const report = run({
      text: "The committee met. The committee and the government spoke. A committee is slow.",
    });
    expect(report?.hardWords).toEqual([
      { word: "committee", count: 3, syllables: 3 },
      { word: "government", count: 1, syllables: 3 },
    ]);
  });
});

describe("long sentences", () => {
  it("are listed longest first, over the limit only", () => {
    const words = (count: number) => `${Array.from({ length: count }, () => "word").join(" ")}.`;
    const text = `W${words(LONG_SENTENCE).slice(1)} W${words(30).slice(1)} W${words(40).slice(1)}`;
    const report = run({ text });
    expect(report?.longCount).toBe(2);
    expect(report?.longSentences.map((sentence) => sentence.words.length)).toEqual([40, 30]);
  });

  it("are cut at their hard words, with nothing lost", () => {
    const sentence = readSentence("The committee, naturally, wrote a considerable report.");
    const parts = segments(sentence);
    expect(parts.map((part) => part.text).join("")).toBe(sentence.text);
    expect(parts.filter((part) => part.match !== undefined).map((part) => part.text)).toEqual([
      "committee",
      "naturally",
      "considerable",
    ]);
  });
});

describe("words for the scores", () => {
  it("names Flesch's bands and the grades", () => {
    expect([95, 65, 45, 10].map(easeBand)).toEqual([
      "Very easy",
      "Plain English",
      "Difficult",
      "Very difficult",
    ]);
    expect(gradeWords(7.6)).toBe("US grade 8, about age 13 to 14");
    expect(gradeWords(-2)).toBe("US grade 1, about age 6 to 7");
    expect(gradeWords(14)).toMatch(/College/);
    expect(gradeWords(19)).toBe("Graduate level");
  });

  it("sees a text that is not written in Latin letters", () => {
    expect(notLatin("यह हिंदी में है")).toBe(true);
    expect(notLatin("This is English")).toBe(false);
    expect(notLatin("123")).toBe(false);
  });
});
