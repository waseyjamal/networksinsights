import type { Measurer } from "@networksinsights/tool-sdk/pdf-fonts";
import { describe, expect, it } from "vitest";
import {
  between,
  chatFiles,
  chatName,
  checkFile,
  dayName,
  dayOf,
  emojiPath,
  emojiSet,
  fileKind,
  findOrder,
  layOutChat,
  type Message,
  missingScripts,
  outputName,
  peopleOf,
  photoPath,
  readChat,
  readHead,
  scriptList,
  withEmoji,
  zipMessage,
} from "./logic";

const said = (text: string, files?: string[]) =>
  readChat(text, files ? { files: new Set(files) } : {}).messages;

describe("the start of a message", () => {
  it("is read in the forms phones write", () => {
    const time = (line: string) => {
      const head = readHead(line);
      return head && [head.parts.join(" "), head.time, head.rest];
    };
    expect(time("05/03/2026, 21:05 - Asha: Hi")).toEqual(["5 3 2026", "21:05", "Asha: Hi"]);
    expect(time("05/03/26, 9:05\u202fpm - Asha: Hi")).toEqual(["5 3 26", "9:05 pm", "Asha: Hi"]);
    expect(time("\u200e[05/03/26, 9:05:33\u202fPM] Asha: Hi")).toEqual([
      "5 3 26",
      "9:05 PM",
      "Asha: Hi",
    ]);
    expect(time("[2026-03-05, 21:05:33] Asha: Hi")).toEqual(["2026 3 5", "21:05", "Asha: Hi"]);
    expect(time("5.3.26, 21:05 - Asha: Hi")).toEqual(["5 3 26", "21:05", "Asha: Hi"]);
    expect(time("3/5/26, 9:05 a. m. - Asha: Hi")).toEqual(["3 5 26", "9:05 a. m.", "Asha: Hi"]);
    expect(time("०५/०३/२०२६, ९:०५ PM - Asha: Hi")).toEqual(["5 3 2026", "9:05 PM", "Asha: Hi"]);
    expect(time("05.03.26 um 21:05 - Asha: Hi")).toEqual(["5 3 26", "21:05", "Asha: Hi"]);
  });

  it("is not seen in ordinary lines", () => {
    for (const line of [
      "See you on 05/03/2026, 21:05 - ok?",
      "05/03/2026 is the day",
      "12/5 at 9:30 - lunch",
      "[05/03/26, 21:05 - Asha: Hi",
      "- 21:05 Asha",
      "",
    ])
      expect([line, readHead(line)]).toEqual([line, null]);
  });
});

describe("the order of dates", () => {
  it("follows from what only one order allows, then from time running forward", () => {
    expect(
      findOrder([
        [1, 2, 26],
        [13, 2, 26],
      ]),
    ).toEqual({ order: "dmy", certain: true });
    expect(
      findOrder([
        [1, 2, 26],
        [2, 13, 26],
      ]),
    ).toEqual({ order: "mdy", certain: true });
    expect(findOrder([[2026, 3, 5]])).toEqual({ order: "ymd", certain: true });
    // 1 May, 2 May, 3 June if the month is first; day first would jump back from 5 February.
    expect(
      findOrder([
        [5, 1, 26],
        [5, 2, 26],
        [6, 1, 26],
      ]),
    ).toEqual({ order: "mdy", certain: true });
    expect(findOrder([[5, 3, 26]])).toEqual({ order: "dmy", certain: false });
  });

  it("knows which days exist", () => {
    expect(dayOf([29, 2, 24], "dmy")).toBe("2024-02-29");
    expect(dayOf([29, 2, 26], "dmy")).toBe("");
    expect(dayOf([3, 5, 2026], "mdy")).toBe("2026-03-05");
    expect(dayName("2026-03-05")).toBe("5 March 2026");
  });

  it("can be the visitor's choice", () => {
    const chat = readChat("05/03/26, 21:05 - A: x", { order: "mdy" });
    expect([chat.messages[0]?.day, chat.order, chat.certain]).toEqual(["2026-05-03", "mdy", false]);
  });
});

describe("messages", () => {
  const ANDROID = [
    "04/03/2026, 20:00 - Messages and calls are end-to-end encrypted. Tap to learn more.",
    '04/03/2026, 20:01 - Asha created group "Goa: the plan"',
    "05/03/2026, 21:05 - Asha Rao: Two lines:",
    "the second one",
    "",
    "05/03/2026, 21:06 - +91 98765 43210: IMG-20260305-WA0001.jpg (file attached)",
    "What a view: sea",
    "13/03/2026, 21:07 - Asha Rao: <Media omitted>",
    "13/03/2026, 21:08 - Asha Rao:",
  ].join("\r\n");

  it("are read from an Android export", () => {
    expect(said(ANDROID)).toEqual([
      {
        day: "2026-03-04",
        time: "20:00",
        author: null,
        file: null,
        text: "Messages and calls are end-to-end encrypted. Tap to learn more.",
      },
      {
        day: "2026-03-04",
        time: "20:01",
        author: null,
        file: null,
        text: 'Asha created group "Goa: the plan"',
      },
      {
        day: "2026-03-05",
        time: "21:05",
        author: "Asha Rao",
        file: null,
        text: "Two lines:\nthe second one",
      },
      {
        day: "2026-03-05",
        time: "21:06",
        author: "+91 98765 43210",
        file: "IMG-20260305-WA0001.jpg",
        text: "What a view: sea",
      },
      { day: "2026-03-13", time: "21:07", author: "Asha Rao", file: null, text: "<Media omitted>" },
      { day: "2026-03-13", time: "21:08", author: "Asha Rao", file: null, text: "" },
    ]);
    expect(peopleOf(said(ANDROID))).toEqual([
      { name: "Asha Rao", messages: 3 },
      { name: "+91 98765 43210", messages: 1 },
    ]);
  });

  it("are read from an iPhone export, its hidden marks gone", () => {
    const text = [
      "[05/03/26, 9:05:33\u202fPM] Goa Trip: \u200eMessages and calls are end-to-end encrypted. No one outside of this chat can read them.",
      "[05/03/26, 9:06:00\u202fPM] \u202aRavi\u202c: Look \u200e<attached: 00000012-PHOTO-2026-03-05-21-06-00.jpg>",
      "\u200e[15/03/26, 9:07:00\u202fPM] Ravi: \u200eimage omitted",
    ].join("\n");
    expect(said(text)).toEqual([
      expect.objectContaining({ author: null, time: "9:05 PM" }),
      expect.objectContaining({
        author: "Ravi",
        text: "Look",
        file: "00000012-PHOTO-2026-03-05-21-06-00.jpg",
      }),
      expect.objectContaining({ author: "Ravi", text: "image omitted", file: null }),
    ]);
  });

  it("have a file only when the export holds it or WhatsApp named it", () => {
    const line = "05/03/2026, 21:05 - Asha: report.pdf (the new version)";
    expect(said(line)[0]).toMatchObject({ file: null, text: "report.pdf (the new version)" });
    expect(said(line, ["report.pdf"])[0]).toMatchObject({ file: "report.pdf", text: "" });
  });

  it("keep a line that only looks like a date", () => {
    expect(said("13/03/2026, 21:05 - Asha: x\n45/45/2026, 10:00 - y")).toEqual([
      expect.objectContaining({ text: "x\n45/45/2026, 10:00 - y" }),
    ]);
  });

  it("are chosen by day, both ends included", () => {
    const all = said(
      "04/03/2026, 20:00 - A: 1\n05/03/2026, 20:00 - A: 2\n16/03/2026, 20:00 - A: 3",
    );
    const texts = (from: string, to: string) => between(all, from, to).map(({ text }) => text);
    expect(texts("2026-03-05", "2026-03-16")).toEqual(["2", "3"]);
    expect(texts("", "2026-03-04")).toEqual(["1"]);
    expect(texts("", "")).toEqual(["1", "2", "3"]);
  });
});

/** Every letter half as wide as it is high; Latin and Devanagari only. */
const measurer: Measurer = {
  width: (text, _font, size) => [...text].length * size * 0.5,
  has: (code, font) => (font.startsWith("deva") ? code >= 0x900 && code <= 0x97f : code < 0x500),
  metrics: () => ({ ascent: 1, descent: 0.3 }),
};

describe("emoji", () => {
  it("become one character each, with all that belongs to them", () => {
    const set = emojiSet((code) => code === 0xa9);
    const text = set.encode("a👨‍👩‍👧b👍🏽 🇮🇳1️⃣❤️👍🏽©");
    expect(text).toMatch(/^a[\ue000-\uf8ff]b[\ue000-\uf8ff] [\ue000-\uf8ff]{4}©$/);
    expect([...text].map((char) => set.emojiOf(char)).filter(Boolean)).toEqual([
      "👨‍👩‍👧",
      "👍🏽",
      "🇮🇳",
      "1️⃣",
      "❤️",
      "👍🏽",
    ]);
  });

  it("leaves Hindi's joiners, and no private character of the text itself", () => {
    const set = emojiSet(() => true);
    expect(set.encode("क्\u200dष \ue000 a\u200d")).toBe("क्\u200dष \ufffd a");
  });

  it("measures an emoji by its picture", () => {
    const set = emojiSet(() => false);
    expect(withEmoji(measurer).width(set.encode("ab😀"), "sans", 10)).toBe(10 + 12.5);
  });
});

describe("the pages", () => {
  const message = (change: Partial<Message>): Message => ({
    day: "2026-03-05",
    time: "21:05",
    author: "Asha",
    text: "Hello",
    file: null,
    ...change,
  });
  const lay = (messages: Message[], change: Partial<Parameters<typeof layOutChat>[1]> = {}) =>
    layOutChat(
      messages,
      { title: "Chat", paper: "a4", me: "", photos: new Map(), maxPages: 100, ...change },
      measurer,
    );
  const texts = (laid: ReturnType<typeof lay>, page = 0) =>
    (laid.pages[page]?.marks ?? []).flatMap((mark) => (mark.kind === "text" ? [mark.text] : []));

  it("hold a title, the days, each name once in a row, and the time", () => {
    const laid = lay([
      message({}),
      message({ text: "Again" }),
      message({ author: "Ravi", day: "2026-03-06" }),
      message({ author: null, text: "Ravi left", day: "2026-03-06" }),
    ]);
    expect(texts(laid)).toEqual([
      "Chat",
      "3 messages, 5 March 2026 to 6 March 2026",
      "5 March 2026",
      "Asha",
      "Hello",
      "21:05",
      "Again",
      "21:05",
      "6 March 2026",
      "Ravi",
      "Hello",
      "21:05",
      "Ravi left",
      "Page 1 of 1",
    ]);
  });

  it("put one person's messages on the right", () => {
    const boxes = lay([message({}), message({ author: "Ravi" })], {
      me: "Ravi",
    }).pages[0]?.marks.filter((mark) => mark.kind === "rect");
    expect(boxes?.[0]).toMatchObject({ x: 42 });
    const right = boxes?.[1];
    expect(right && "x" in right && "width" in right ? right.x + right.width : 0).toBeCloseTo(
      595.28 - 42,
    );
  });

  it("show photos to scale, and name the files they cannot show", () => {
    const laid = lay(
      [
        message({ file: "IMG-1.jpg", text: "" }),
        message({ file: "IMG-2.heic", text: "" }),
        message({ file: "VID-3.mp4", text: "" }),
      ],
      { photos: new Map([["IMG-1.jpg", { width: 920, height: 460 }]]) },
    );
    expect(laid.pages[0]?.marks).toContainEqual(
      expect.objectContaining({
        kind: "image",
        path: photoPath("IMG-1.jpg"),
        width: 230,
        height: 115,
      }),
    );
    expect(texts(laid)).toEqual(expect.arrayContaining(["File: IMG-2.heic", "Video: VID-3.mp4"]));
  });

  it("place each emoji as a picture that keeps its character for copying", () => {
    const laid = lay([message({ text: "Hi 😀" })]);
    expect(laid.emoji).toEqual(["😀"]);
    expect(laid.pages[0]?.marks).toContainEqual(
      expect.objectContaining({ kind: "image", path: emojiPath("😀"), actualText: "😀" }),
    );
  });

  it("never run over the foot of a page, and part only a message longer than one", () => {
    const long = message({ text: Array(200).fill("A line of words").join("\n") });
    const laid = lay([...Array(60).fill(message({ text: "Two\nlines" })), long]);
    expect(laid.pages.length).toBeGreaterThan(5);
    for (const { marks, height } of laid.pages)
      for (const mark of marks)
        if (mark.kind === "rect")
          expect(mark.y + mark.height).toBeLessThanOrEqual(height - 42 - 24 + 0.01);
    const lines = laid.pages.flatMap((_, index) => texts(laid, index));
    expect(lines.filter((line) => line === "A line of words")).toHaveLength(200);
    expect(lines.filter((line) => line === "lines")).toHaveLength(60);
    expect(lines.at(-1)).toBe(`Page ${laid.pages.length} of ${laid.pages.length}`);
  });

  it("stop at the most pages allowed, and say so", () => {
    const laid = lay(Array(200).fill(message({})), { maxPages: 2 });
    expect([laid.pages.length, laid.cut]).toEqual([2, true]);
  });
});

describe("scripts that cannot be drawn", () => {
  it("are counted before the PDF is made", () => {
    const missing = missingScripts(["Hi नमस्ते 😀", "வணக்கம் হ্যালো"], measurer, true);
    expect(missing).toEqual({ Tamil: 7, Bengali: 6 });
    expect(scriptList(missing)).toBe("Tamil and Bengali");
    expect(missingScripts(["😀😀"], measurer, false)).toEqual({ Emoji: 2 });
    expect(scriptList({})).toBe("");
    expect(scriptList({ A: 1, B: 3, C: 2 })).toBe("B, C and A");
  });
});

describe("files and names", () => {
  it("finds the chat in a ZIP and says who it is with", () => {
    expect(
      chatFiles([
        "notes.txt",
        "IMG.jpg",
        "WhatsApp Chat with Asha.txt",
        "__MACOSX/_chat.txt",
        "_chat.txt",
      ]),
    ).toEqual(["_chat.txt", "WhatsApp Chat with Asha.txt", "notes.txt"]);
    expect(
      [
        "WhatsApp Chat with Asha Rao.txt",
        "WhatsApp Chat - Goa Trip (2).zip",
        "_chat.txt",
        "mine.txt",
      ].map(chatName),
    ).toEqual(["Asha Rao", "Goa Trip", "", "mine"]);
    expect(["a.JPG", "STK-1.webp", "v.mp4", "p.opus", "d.pdf"].map(fileKind)).toEqual([
      "picture",
      "sticker",
      "video",
      "audio",
      "other",
    ]);
  });

  it("checks a file by name and size, and words a ZIP's problems", () => {
    expect(checkFile({ name: "chat.txt", size: 10 })).toBeUndefined();
    expect(checkFile({ name: "chat.zip", size: 4e8 })).toBeUndefined();
    expect(checkFile({ name: "chat.txt", size: 4e8 })).toContain("30 MB");
    expect(checkFile({ name: "chat.pdf", size: 10 })).toContain("not an exported chat");
    expect(zipMessage("encrypted")).toContain("password");
    expect(zipMessage("damaged")).toContain("could not be read");
    expect(outputName('Asha: "Goa" / trip?')).toBe("Asha Goa trip.pdf");
    expect(outputName("  ")).toBe("WhatsApp chat.pdf");
  });
});
