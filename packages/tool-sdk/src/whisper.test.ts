import { describe, expect, it } from "vitest";
import {
  isTimestamp,
  pickTimestampedToken,
  splitTimestamped,
  TOKENS,
  timestampSeconds,
} from "./whisper";

// The timestamp side of the shared Whisper module. The rest of it (windows, features, tokens) is
// tested through Speech to Text, which re-exports it unchanged (tools/video-audio/speech-to-text).

const VOCABULARY = 51_865;
const T = (seconds: number) => TOKENS.timestampBegin + Math.round(seconds / 0.02);
const WORD_A = 100;
const WORD_B = 200;

/** One row of logits, every token at -10 except the ones given. */
function row(values: Record<number, number>): Float32Array {
  const logits = new Float32Array(VOCABULARY).fill(-10);
  for (const [token, value] of Object.entries(values)) logits[Number(token)] = value;
  return logits;
}

describe("timestamps", () => {
  it("are 0.02 s apart, from 0 to 30 s, exactly", () => {
    expect(timestampSeconds(TOKENS.timestampBegin)).toBe(0);
    expect(timestampSeconds(TOKENS.timestampBegin + 1)).toBe(0.02);
    expect(timestampSeconds(TOKENS.timestampBegin + 123)).toBe(2.46);
    expect(timestampSeconds(TOKENS.timestampBegin + 1500)).toBe(30);
    expect(isTimestamp(TOKENS.timestampBegin)).toBe(true);
    expect(isTimestamp(TOKENS.noTimestamps)).toBe(false);
    expect(isTimestamp(TOKENS.endOfText)).toBe(false);
  });
});

describe("the next token with timestamps", () => {
  it("starts with a timestamp of at most 1 s, even when a word or the end is likelier", () => {
    const logits = row({ [WORD_A]: 9, [TOKENS.endOfText]: 9, [T(0.4)]: 2, [T(5)]: 8 });
    expect(pickTimestampedToken(logits, 0, VOCABULARY, [])).toBe(T(0.4));
  });

  it("follows the first timestamp with text or the end, never another timestamp", () => {
    const logits = row({ [WORD_A]: 1, [T(0.4)]: 9, [T(2)]: 9 });
    expect(pickTimestampedToken(logits, 0, VOCABULARY, [T(0)])).toBe(WORD_A);
  });

  it("follows a closing timestamp with another timestamp or the end, never a word", () => {
    const sampled = [T(0), WORD_A, T(2)];
    expect(pickTimestampedToken(row({ [WORD_B]: 9, [T(2)]: 3 }), 0, VOCABULARY, sampled)).toBe(
      T(2),
    );
    expect(
      pickTimestampedToken(row({ [WORD_B]: 9, [TOKENS.endOfText]: 5 }), 0, VOCABULARY, sampled),
    ).toBe(TOKENS.endOfText);
  });

  it("never goes back in time, and never closes a segment at its own start", () => {
    // After <|1.00|> and a word, the closing timestamp must be later than 1.00.
    const logits = row({ [T(0.5)]: 9, [T(1)]: 9, [T(1.5)]: 4, [WORD_A]: 1 });
    expect(pickTimestampedToken(logits, 0, VOCABULARY, [T(1), WORD_A])).toBe(T(1.5));
  });

  it("takes a timestamp when the timestamps together are likelier than the likeliest word", () => {
    // Each timestamp alone is less likely than the word; together they are far likelier.
    const values: Record<number, number> = { [WORD_A]: 3 };
    for (let s = 1; s <= 3; s += 0.02) values[T(s)] = 0;
    const together = pickTimestampedToken(row(values), 0, VOCABULARY, [T(0), WORD_B]);
    expect(isTimestamp(together)).toBe(true);
    // One timestamp alone, less likely than the word: the word wins.
    const alone = pickTimestampedToken(row({ [WORD_A]: 3, [T(2)]: 0 }), 0, VOCABULARY, [
      T(0),
      WORD_B,
    ]);
    expect(alone).toBe(WORD_A);
  });

  it("never picks a language, task or other special token, nor no-timestamps", () => {
    const logits = row({
      [TOKENS.startOfTranscript]: 50,
      [TOKENS.english]: 50,
      [TOKENS.transcribe]: 50,
      [TOKENS.noTimestamps]: 50,
      [WORD_A]: 1,
    });
    expect(pickTimestampedToken(logits, 0, VOCABULARY, [T(0)])).toBe(WORD_A);
  });

  it("reads the row at its offset", () => {
    const logits = new Float32Array(VOCABULARY * 2).fill(-10);
    logits[WORD_A] = 9; // first row: ignored
    logits[VOCABULARY + WORD_B] = 9;
    expect(pickTimestampedToken(logits, VOCABULARY, VOCABULARY, [T(0)])).toBe(WORD_B);
  });
});

describe("segments of a window", () => {
  it("cuts at each pair, and moves on by the whole window when the speech ended inside it", () => {
    const tokens = [T(0), WORD_A, WORD_B, T(2), T(2), WORD_A, T(4.5)];
    expect(splitTimestamped(tokens, 30)).toEqual({
      segments: [
        { start: 0, end: 2, tokens: [WORD_A, WORD_B] },
        { start: 2, end: 4.5, tokens: [WORD_A] },
      ],
      advance: 30,
    });
  });

  it("moves on only to the end of the last whole segment when a sentence runs past the window", () => {
    const tokens = [T(0), WORD_A, T(26), T(26.5), WORD_B];
    expect(splitTimestamped(tokens, 30)).toEqual({
      segments: [{ start: 0, end: 26, tokens: [WORD_A] }],
      advance: 26,
    });
  });

  it("makes one segment of a window with no pair, ending at its last timestamp or the window", () => {
    expect(splitTimestamped([T(0.5), WORD_A, T(3)], 30)).toEqual({
      segments: [{ start: 0.5, end: 3, tokens: [WORD_A] }],
      advance: 30,
    });
    expect(splitTimestamped([T(0.5), WORD_A, WORD_B], 12)).toEqual({
      segments: [{ start: 0.5, end: 12, tokens: [WORD_A, WORD_B] }],
      advance: 12,
    });
  });

  it("keeps times inside a short last window, and leaves out empty and special tokens", () => {
    const tokens = [T(0), TOKENS.english, WORD_A, T(14), T(14), T(16)];
    expect(splitTimestamped(tokens, 10)).toEqual({
      segments: [{ start: 0, end: 10, tokens: [WORD_A] }],
      advance: 10,
    });
  });

  it("returns no segment for a window with no words", () => {
    expect(splitTimestamped([T(0), T(3)], 30)).toEqual({ segments: [], advance: 30 });
    expect(splitTimestamped([], 30)).toEqual({ segments: [], advance: 30 });
  });
});
