import { describe, expect, it } from "vitest";
import { type Email, EmailProblem, emptyEmail } from "./email";
import {
  canRun,
  checkFiles,
  composeEmail,
  emailAt,
  isMisleading,
  linkAddress,
  MESSAGES,
  pdfName,
  readEmail,
  safeName,
  showEmail,
  type ViewElement,
  type ViewNode,
} from "./logic";
import { decodeWords, parseDate, parsePeople, parseValue } from "./mime";
import { readRtf, unpackRtf } from "./rtf";
import { writeMsg } from "./test-msg";
import { viewHtml, viewText } from "./view";

const utf8 = (text: string) => new TextEncoder().encode(text);
const eml = (...lines: string[]) => utf8(lines.join("\r\n"));
const PNG = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  ),
  (char) => char.charCodeAt(0),
);
const base64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));

const words = (nodes: readonly ViewNode[]): string =>
  nodes.map((node) => (typeof node === "string" ? node : words(node.children))).join("");
const elements = (nodes: readonly ViewNode[]): ViewElement[] =>
  nodes.flatMap((node) => (typeof node === "string" ? [] : [node, ...elements(node.children)]));
const seen = (html: string, email: Email = emptyEmail()) => viewHtml(html, email.attachments);

const FULL = eml(
  "From: =?UTF-8?Q?Asha_R=C3=A3o?= <asha@example.com>",
  'To: "Rao, Ravi" <ravi@example.com>, team@example.com',
  "Cc: Friends: mina@example.org, Tom <tom@example.org>;",
  "Subject: =?UTF-8?B?4KSo4KSu4KS4?= =?UTF-8?B?4KWN4KSk4KWH?= and more",
  "Date: Tue, 3 Mar 2026 09:30:00 +0530 (IST)",
  "MIME-Version: 1.0",
  'Content-Type: multipart/mixed; boundary="outer"',
  "",
  "This is a message in several parts.",
  "--outer",
  "Content-Type: multipart/related; boundary=inner",
  "",
  "--inner",
  "Content-Type: multipart/alternative; boundary=alt",
  "",
  "--alt",
  "Content-Type: text/plain; charset=utf-8",
  "Content-Transfer-Encoding: quoted-printable",
  "",
  "Plain caf=C3=A9 =",
  "words",
  "--alt",
  "Content-Type: text/html; charset=iso-8859-1",
  "Content-Transfer-Encoding: quoted-printable",
  "",
  '<p>HTML caf=E9 <img src=3D"cid:logo@x"> <img src=3D"https://track.example.net/a.gif"></p>',
  "--alt--",
  "--inner",
  "Content-Type: image/png; name=logo.png",
  "Content-ID: <logo@x>",
  "Content-Disposition: inline",
  "Content-Transfer-Encoding: base64",
  "",
  base64(PNG),
  "--inner--",
  "--outer",
  "Content-Type: application/pdf",
  "Content-Disposition: attachment; filename*0*=UTF-8''r%C3%A9sum%C3%A9; filename*1=\" 2026.pdf\"",
  "Content-Transfer-Encoding: base64",
  "",
  btoa("%PDF-1.4 hello"),
  "--outer",
  "Content-Type: message/rfc822",
  "",
  "From: inner@example.com",
  "Subject: Inside",
  "",
  "Inner words",
  "--outer--",
  "",
);

describe("an .eml file", () => {
  it("is read with its people, date, both bodies and its attachments", () => {
    const email = readEmail(FULL);
    expect(email.from).toEqual({ name: "Asha R\u00e3o", address: "asha@example.com" });
    expect(email.to).toEqual([
      { name: "Rao, Ravi", address: "ravi@example.com" },
      { name: "", address: "team@example.com" },
    ]);
    expect(email.cc.map((one) => one.address)).toEqual(["mina@example.org", "tom@example.org"]);
    expect(email.subject).toBe("\u0928\u092e\u0938\u094d\u0924\u0947 and more");
    expect(email.date).toBe("2026-03-03T04:00:00.000Z");
    expect(email.text).toBe("Plain caf\u00e9 words");
    expect(email.html).toContain("HTML caf\u00e9");
    expect(email.attachments.map((one) => one.name)).toEqual([
      "logo.png",
      "r\u00e9sum\u00e9 2026.pdf",
      "Inside.eml",
    ]);
    expect(email.attachments[0]?.bytes).toEqual(PNG);
    expect(new TextDecoder().decode(email.attachments[1]?.bytes)).toBe("%PDF-1.4 hello");
    expect(emailAt(email, [2])?.text).toBe("Inner words");
    expect(emailAt(email, [1])).toBeNull();
  });

  it("shows its own picture, counts the one on the internet and lists only real attachments", () => {
    const shown = showEmail(readEmail(FULL));
    expect(shown.view.blocked).toBe(1);
    expect(elements(shown.view.body).filter((one) => one.tag === "img")).toMatchObject([
      { picture: 0 },
    ]);
    expect(shown.files.map((file) => file.inline)).toEqual([true, false, false]);
    expect(shown.files[2]?.message?.subject).toBe("Inside");
  });

  it("lists a picture the message does not show", () => {
    const shown = showEmail({
      ...emptyEmail(),
      text: "See the picture",
      attachments: [
        {
          name: "a.png",
          type: "image/png",
          bytes: PNG,
          contentId: "a",
          inline: true,
          message: null,
        },
      ],
    });
    expect(shown.files[0]?.inline).toBe(false);
  });

  it("joins flowed lines and keeps quoted ones apart", () => {
    const email = readEmail(
      eml(
        "From: a@example.com",
        "Subject: x",
        "Content-Type: text/plain; format=flowed",
        "",
        "One long ",
        "line",
        "> quoted",
        "-- ",
        "Asha",
      ),
    );
    expect(email.text).toBe("One long line\n> quoted\n-- \nAsha");
  });

  it("reads one that is cut short, and refuses what is not an email", () => {
    const cut = FULL.slice(0, new TextDecoder().decode(FULL).indexOf("--alt--") - 30);
    expect(readEmail(cut).text).toBe("Plain caf\u00e9 words");
    for (const text of ["", "hello", "Name: value\r\n\r\nx", "%PDF-1.7\nFrom: a"])
      expect(() => readEmail(utf8(text)), text).toThrow(EmailProblem);
  });

  it("says when a message is encrypted", () => {
    const email = readEmail(
      eml(
        "From: a@example.com",
        "Subject: x",
        "Content-Type: application/pkcs7-mime; smime-type=enveloped-data; name=smime.p7m",
        "Content-Transfer-Encoding: base64",
        "",
        "AAAA",
      ),
    );
    expect(email.sealed).toBe("encrypted");
  });
});

describe("header words", () => {
  it("joins a letter cut across two words and leaves plain text alone", () => {
    expect(decodeWords("=?utf-8?B?4KQ=?= =?utf-8?B?qA==?=")).toBe("\u0928");
    expect(decodeWords("=?ISO-8859-1?Q?a_b=2E?= c")).toBe("a b. c");
    expect(decodeWords("5 =? 6")).toBe("5 =? 6");
  });

  it("reads parameters, quoted and not", () => {
    const { value, params } = parseValue('Text/HTML; charset="utf-8"; name="a;b \\"c\\".txt"');
    expect(value).toBe("text/html");
    expect(params.get("charset")).toBe("utf-8");
    expect(params.get("name")).toBe('a;b "c".txt');
  });

  it("reads people and dates, or says there are none", () => {
    expect(parsePeople("asha@example.com (Asha)")).toEqual([
      { name: "Asha", address: "asha@example.com" },
    ]);
    expect(parsePeople("undisclosed-recipients:;")).toEqual([]);
    expect(parseDate("not a date")).toBeNull();
  });
});

describe("an Outlook .msg file", () => {
  const MSG = writeMsg({
    text: {
      26: "IPM.Note",
      55: "Rent for March",
      3098: "Asha Rao",
      23809: "asha@example.com",
      4096: "Hello Ravi",
    },
    bytes: { 4115: utf8('<p>Hello <b>Ravi</b> <img src="cid:pic1"></p>') },
    numbers: { 16350: 65001 },
    times: { 57: "2026-03-03T04:00:00.000Z" },
    recipients: [
      { text: { 12289: "Ravi", 14846: "ravi@example.com" }, numbers: { 3093: 1 } },
      { text: { 12289: "Mina", 14846: "mina@example.com" }, numbers: { 3093: 2 } },
    ],
    attachments: [
      { text: { 14087: "pic.png", 14098: "pic1", 14094: "image/png" }, bytes: { 14081: PNG } },
      { text: { 14087: "big.bin" }, bytes: { 14081: new Uint8Array(9000).fill(7) } },
      {
        text: { 12289: "Inside" },
        message: { text: { 26: "IPM.Note", 55: "Inside", 4096: "Inner words" } },
      },
    ],
  });

  it("is read with its people, date, body, pictures, files and the email inside it", () => {
    const email = readEmail(MSG);
    expect(email.subject).toBe("Rent for March");
    expect(email.from).toEqual({ name: "Asha Rao", address: "asha@example.com" });
    expect(email.to).toEqual([{ name: "Ravi", address: "ravi@example.com" }]);
    expect(email.cc).toEqual([{ name: "Mina", address: "mina@example.com" }]);
    expect(email.date).toBe("2026-03-03T04:00:00.000Z");
    expect(email.html).toContain("<b>Ravi</b>");
    expect(email.attachments[1]?.bytes).toEqual(new Uint8Array(9000).fill(7));
    expect(emailAt(email, [2])).toMatchObject({ subject: "Inside", text: "Inner words" });
    const shown = showEmail(email);
    expect(shown.files.map((file) => [file.name, file.inline])).toEqual([
      ["pic.png", true],
      ["big.bin", false],
      ["Inside", false],
    ]);
  });

  it("reads old one-byte text in the code page the file names, whatever it claims", () => {
    const cyrillic = Uint8Array.of(0xcf, 0xf0, 0xe8, 0xe2, 0xe5, 0xf2);
    const read = (page: number, bytes: Uint8Array) =>
      readEmail(
        writeMsg({ text: { 26: "IPM.Note" }, narrow: { 55: bytes }, numbers: { 16381: page } }),
      ).subject;
    expect(read(1251, cyrillic)).toBe("\u041f\u0440\u0438\u0432\u0435\u0442");
    expect(read(65001, Uint8Array.of(0xf6, 0xe4))).toBe("\u00f6\u00e4");
  });

  it("does not show an Exchange address as an email address", () => {
    const email = readEmail(
      writeMsg({
        text: { 26: "IPM.Note", 3098: "Asha", 3103: "/O=EXAMPLE/CN=RECIPIENTS/CN=ASHA" },
      }),
    );
    expect(email.from).toEqual({ name: "Asha", address: "" });
  });

  it("refuses another compound file, such as an old Word document", () => {
    const word = writeMsg({});
    // Its table of properties under another name.
    const at = new TextDecoder("latin1").decode(word).indexOf("_\0_\0p\0r\0o\0p");
    word[at] = 0x78;
    expect(() => readEmail(word)).toThrow(EmailProblem);
  });

  it("never hangs or crashes on a damaged file", () => {
    for (let step = 0; step < 300; step++) {
      const broken = MSG.slice(0, step % 3 === 0 ? 512 + step * 20 : MSG.length);
      for (let hit = 0; hit < 12; hit++)
        broken[(step * 7919 + hit * 104729) % broken.length] = (step * 31 + hit * 17) & 255;
      try {
        showEmail(readEmail(broken));
      } catch (caught) {
        expect(caught instanceof EmailProblem || caught instanceof RangeError, String(caught)).toBe(
          true,
        );
      }
    }
  });
});

describe("Outlook's rich text", () => {
  const header = (kind: number, size: number, body: Uint8Array) => {
    const out = new Uint8Array(16 + body.length);
    const view = new DataView(out.buffer);
    view.setUint32(4, size, true);
    view.setUint32(8, kind, true);
    out.set(body, 16);
    return out;
  };

  it("unpacks the example of the specification", () => {
    // [MS-OXRTFCP] 3.1.1.
    const packed = Uint8Array.from(
      "2d0000002b0000004c5a4675f1c5c7a703000a007263706731323542320af32068656c090020627705b06c647d0a800fa0".match(
        /../g,
      ) ?? [],
      (pair) => Number.parseInt(pair, 16),
    );
    expect(unpackRtf(packed)).toBe(`${String.raw`{\rtf1\ansi\ansicpg1252\pard hello world}`}\r\n`);
    expect(unpackRtf(header(0x414c454d, 5, utf8("hello!!")))).toBe("hello");
    expect(unpackRtf(utf8("too short"))).toBe("");
    expect(unpackRtf(header(1, 5, utf8("hello")))).toBe("");
  });

  it("takes the HTML out, or the plain words", () => {
    const html = readRtf(
      String.raw`{\rtf1\ansi\ansicpg1252\fromhtml1 {\*\htmltag64 <p>}Caf\'e9 \u8211?{\*\htmltag84 &nbsp;}\htmlrtf\par\htmlrtf0{\*\htmltag72 </p>}}`,
    );
    expect(html).toEqual({ kind: "html", content: "<p>Caf\u00e9 \u2013&nbsp;</p>" });
    const text = readRtf(String.raw`{\rtf1\ansi{\fonttbl{\f0 Arial;}}Hello\par World}`);
    expect(text.kind).toBe("text");
    expect(text.content.trim()).toBe("Hello\r\nWorld");
  });
});

describe("the view", () => {
  it("lets no code, form, frame or address through", () => {
    const { body, links, blocked } = seen(
      `<script>alert(1)</script><style>p{color:red}</style><p onclick="x()" id="a">Hi</p>
       <iframe src="https://e.example"></iframe><form action="https://e.example"><input value="q"></form>
       <a href="java\tscript:alert(1)">one</a><a href="data:text/html,x">two</a>
       <svg onload="x()"><script>y()</script></svg><object data="x"></object>
       <div style="background:url(https://e.example/x.png);position:fixed;top:0;z-index:9">Box</div>
       <img src="https://e.example/pixel.gif" alt="Logo">`,
    );
    const tags = new Set(elements(body).map((one) => one.tag));
    for (const tag of ["script", "style", "iframe", "form", "input", "svg", "object", "a", "img"])
      expect(tags.has(tag), tag).toBe(false);
    expect(links).toEqual([]);
    expect(blocked).toBe(1);
    const all = JSON.stringify(body);
    expect(all).not.toMatch(/e\.example|onclick|onload|position|zIndex|alert/);
    expect(all).toContain("[Logo]");
    expect(elements(body).find((one) => one.tag === "p")?.style.color).toBe("#FF0000");
  });

  it("keeps sizes and margins within bounds", () => {
    const { body } = seen(
      '<p style="font-size:900px;margin:-500px 0 9000px;width:99999px">Big</p><div style="width:5000px">x</div>',
    );
    const [p, div] = elements(body);
    expect(p?.style).toMatchObject({ fontSize: 72, marginTop: 0, marginBottom: 200 });
    expect(p?.style.width).toBeUndefined();
    expect(div?.style).toMatchObject({ width: "100%", maxWidth: 1200 });
  });

  it("drops hidden words, which junk mail uses, and marks that turn text around", () => {
    const { body } = seen(
      '<p>Seen<span style="display:none">secret</span><span style="mso-hide:all">two</span> \u202egpj.exe</p>',
    );
    expect(words(body)).toBe("Seen gpj.exe");
  });

  it("puts loose rows and cells where a browser would", () => {
    const { body } = seen("<table> <tr> <td colspan=2>A</td> </tr> text </table><td>loose</td>");
    const [table] = elements(body);
    expect(table?.tag).toBe("table");
    const children = table?.children as ViewElement[];
    expect(children.every((one) => typeof one !== "string" && one.tag === "tbody")).toBe(true);
    expect(elements(body).find((one) => one.tag === "td")?.span).toBe(2);
    expect(words(body)).toContain("loose");
  });

  it("names links that lead somewhere else than they say", () => {
    expect(isMisleading("www.bank.example", "https://evil.example/bank.example")).toBe(true);
    expect(isMisleading("https://bank.example/login", "https://bank.example@evil.test/")).toBe(
      true,
    );
    expect(isMisleading("bank.example", "https://login.bank.example/x")).toBe(false);
    expect(isMisleading("Read more", "https://evil.example")).toBe(false);
    expect(isMisleading("asha@example.com", "mailto:asha@example.com")).toBe(false);
    expect(linkAddress(" https://a.example ")).toBe("https://a.example");
    expect(linkAddress("file:///c:/x")).toBeNull();
  });

  it("makes the addresses in plain text into links", () => {
    const { links, body } = viewText("See https://example.com/a?b=1.\nBye");
    expect(links.map((link) => link.address)).toEqual(["https://example.com/a?b=1"]);
    expect(words(body)).toBe("See https://example.com/a?b=1.\nBye");
  });
});

describe("saving", () => {
  it("makes a document of the head and the message, with its picture", () => {
    const email = readEmail(FULL);
    const { document, pictures, blocked } = composeEmail(email, {
      paper: "a4",
      when: "Tuesday 3 March 2026",
      details: [],
    });
    const all = JSON.stringify(document);
    for (const part of [
      "Asha R\u00e3o <asha@example.com>",
      "Tuesday 3 March 2026",
      "HTML caf\u00e9",
      "Inside.eml",
    ])
      expect(all, part).toContain(part);
    expect(all).not.toContain("logo.png");
    expect([...pictures.values()]).toEqual([0]);
    expect(blocked).toBe(1);
  });

  it("never reads a subject as HTML", () => {
    const { document } = composeEmail(
      { ...emptyEmail(), subject: "<b>Hi</b>", text: "a <i>b</i>" },
      { paper: "letter", when: "", details: [] },
    );
    const all = JSON.stringify(document);
    expect(all).toContain("<b>Hi</b>");
    expect(all).toContain("a <i>b</i>");
  });

  it("gives files safe names", () => {
    expect(safeName("..\\..\\a/b:c?.txt")).toBe("_.._a_b_c_.txt");
    expect(safeName("report\u202efdp.exe")).toBe("reportfdp.exe");
    expect(safeName(" .. ")).toBe("attachment");
    expect(pdfName("")).toBe("email.pdf");
    expect(canRun("a.pdf")).toBe(false);
    expect(canRun("a.pdf.EXE")).toBe(true);
  });

  it("refuses too many files", () => {
    const file = { name: "a.msg", size: 1 };
    expect(checkFiles(Array(20).fill(file))).toBeNull();
    expect(checkFiles(Array(21).fill(file))).toBe(MESSAGES.tooManyFiles);
    expect(checkFiles([{ name: "a", size: 101 * 1024 * 1024 }])).toContain("100 MB");
  });
});
