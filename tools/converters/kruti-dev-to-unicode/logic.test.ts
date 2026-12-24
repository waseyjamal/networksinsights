import { parseXml } from "@networksinsights/tool-sdk/xml";
import { describe, expect, it } from "vitest";
import { convertPieces } from "./document";
import {
  checkFile,
  convertDocument,
  isKrutiName,
  LIMITS,
  MESSAGES,
  outputName,
  packageMessage,
  run,
  scanFonts,
  splitEnglish,
  toKrutiDev,
  toUnicode,
} from "./logic";
import { MARKS, SIGNS, VOWELS } from "./table";

describe("Kruti Dev to Unicode", () => {
  it.each([
    ["Hkkjr", "भारत"],
    ["fganh", "हिंदी"],
    ["ueLrs", "नमस्ते"],
    ["dye vkSj fdrkc", "कलम और किताब"],
    ["fLFkfr", "स्थिति"],
    ["dk;Z", "कार्य"],
    ["/keZ", "धर्म"],
    ["djsaxs", "करेंगे"],
    ["fo|ky;", "विद्यालय"],
    ["ç/kkuea=h", "प्रधानमंत्री"],
    ['jk"Vª', "राष्ट्र"],
    ["Kku", "ज्ञान"],
    ["{kek", "क्षमा"],
    ["=qfV", "त्रुटि"],
    ["Je", "श्रम"],
    ['—f"k', "कृषि"],
    ["ân;", "हृदय"],
    ["#i;k", "रुपया"],
    ["t+:jr", "ज़रूरत"],
    ["[k+kst", "ख़ोज"],
    ["bZ'oj", "ईश्वर"],
    ["vkf[kj", "आखिर"],
    ["ifjfLFkfr;k¡", "परिस्थितियाँ"],
    ["nq%[k", "दुःख"],
  ])("%s is %s", (kruti, unicode) => {
    expect(toUnicode(kruti)).toBe(unicode);
  });

  it("puts ि after a joined letter and the reph before its syllable", () => {
    expect(toUnicode("fLFkfr")).toBe("स्थिति");
    expect(toUnicode("vkfFkZd")).toBe("आर्थिक");
    expect(toUnicode('o"kksZa')).toBe("वर्षों");
    expect(toUnicode("deZpkfj;ksa")).toBe("कर्मचारियों");
  });

  it("reads punctuation keys, digits and the line as Hindi has them", () => {
    expect(toUnicode("jke] ';ke vkSj xhrkA")).toBe("राम, श्याम और गीता।");
    expect(toUnicode("fnukad 15&08&2026")).toBe("दिनांक 15-08-2026");
    expect(toUnicode("¼1½ D;k\\")).toBe("(1) क्या?");
    expect(toUnicode("2026", { hindiDigits: true })).toBe("२०२६");
  });

  it("tells a visarga from a colon, a percent sign and a time by what is around it", () => {
    expect(toUnicode("vr%")).toBe("अतः");
    expect(toUnicode("dher% 500")).toBe("कीमत: 500");
    expect(toUnicode("50% NwV")).toBe("50% छूट");
    expect(toUnicode("10%30 cts")).toBe("10:30 बजे");
  });

  it("keeps line breaks, and characters the font has no Hindi for", () => {
    expect(toUnicode("dye\n\ncl €")).toBe("कलम\n\nबस €");
  });

  it("knows every character a longer key begins with", () => {
    for (const key of [...Object.keys(VOWELS), ...Object.keys(SIGNS), ...Object.keys(MARKS), "b±"])
      if (key.length > 1) expect("vbk,A").toContain(key[0]);
  });

  it("does not fail on any order of keys", () => {
    const keys = "fZz~+%kK[Hda;sÆÉÊ±ª'\"qA ";
    let seed = 7;
    for (let round = 0; round < 2000; round++) {
      let text = "";
      for (let at = 0; at < 12; at++) {
        seed = (seed * 1103515245 + 12345) % 2147483648;
        text += keys[seed % keys.length];
      }
      expect(typeof toUnicode(text)).toBe("string");
    }
  });
});

describe("Unicode to Kruti Dev", () => {
  it.each([
    "भारत एक विशाल देश है।",
    "कृपया विद्यालय के प्रधानाचार्य को पत्र लिखें।",
    "राष्ट्रीय, अंतर्राष्ट्रीय और स्थानीय कार्यक्रम",
    "उन्होंने कहा कि वर्षों से यह स्थिति नहीं बदली।",
    "श्रीमती क्षमा त्रिपाठी (अध्यक्ष)",
    "ज़रूरत, फ़ाइल, पढ़ाई, सड़क, ख़बर",
    "कृषि मंत्री, हृदय, दृष्टि, रुपया, रूप",
    "ट्रक, ड्रम, गड्ढा, चिट्ठी, पक्का, अन्न, उत्तर",
    "डॉक्टर, कॉलेज, ऑफिस",
    "दुःख, अतः, पुनः, आँख, माँ",
  ])("goes there and back: %s", (text) => {
    expect(toUnicode(toKrutiDev(text))).toBe(text.normalize("NFC"));
  });

  it("writes what a typist would", () => {
    expect(toKrutiDev("भारत")).toBe("Hkkjr");
    expect(toKrutiDev("हिंदी में कार्य")).toBe("fganh esa dk;Z");
    expect(toKrutiDev('"नमस्ते"')).toBe("ÞueLrsß");
  });
});

describe("English inside pasted text", () => {
  const convert = (text: string) => toUnicode(text, { keepEnglish: true });

  it("keeps names, capitals, addresses and common words", () => {
    expect(convert("PDF Q+kby dks Word esa cnysa")).toBe("PDF फ़ाइल को Word में बदलें");
    expect(convert("GST vkSj RTI")).toBe("GST और RTI");
    expect(convert("¼PDF½ Q+kby")).toBe("(PDF) फ़ाइल");
    expect(convert("report.pdf Q+kby [kksysa")).toBe("report.pdf फ़ाइल खोलें");
    expect(convert("This is a big problem for the users")).toBe(
      "This is a big problem for the users",
    );
  });

  it("does not mistake Hindi for English", () => {
    for (const [kruti, hindi] of [
      ["flag us dgk", "सिंह ने कहा"],
      ["dye cl tx", "कलम बस जग"],
      ["'kgj ls /ku ds fy,", "शहर से धन के लिए"],
      [";qok }kjk", "युवा द्वारा"],
    ] as const)
      expect(convert(kruti)).toBe(hindi);
  });

  it("gives back every character it was given", () => {
    const text = "¼PDF½  Q+kby (Word),\n\tdye 'time'- AA";
    expect(
      splitEnglish(text)
        .map((piece) => piece.text)
        .join(""),
    ).toBe(text);
  });

  it("is off when the visitor turns it off", () => {
    const input = { text: "PDF", direction: "toUnicode", hindiDigits: false } as const;
    expect(run({ ...input, keepEnglish: true })).toBe("PDF");
    expect(run({ ...input, keepEnglish: false })).toBe("च्क्थ्");
    expect(run({ ...input, text: "क", keepEnglish: false, direction: "toKrutiDev" })).toBe("d");
  });
});

// ---------------------------------------------------------------------------------------------
// Word files

const NS =
  'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const RELS = "http://schemas.openxmlformats.org/package/2006/relationships";
const KRUTI = '<w:rFonts w:ascii="Kruti Dev 010" w:hAnsi="Kruti Dev 010"/>';

const wordRun = (text: string, properties = "") =>
  `<w:r>${properties ? `<w:rPr>${properties}</w:rPr>` : ""}<w:t xml:space="preserve">${text}</w:t></w:r>`;

function parts(body: string, extra: Record<string, string> = {}) {
  const files: Record<string, string> = {
    "_rels/.rels": `<Relationships xmlns="${RELS}"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="word/document.xml"/></Relationships>`,
    "word/_rels/document.xml.rels": `<Relationships xmlns="${RELS}"><Relationship Id="rId1" Type="${REL}/styles" Target="styles.xml"/><Relationship Id="rId2" Type="${REL}/header" Target="header1.xml"/></Relationships>`,
    "word/styles.xml": `<w:styles ${NS}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/><w:sz w:val="22"/></w:rPr></w:rPrDefault></w:docDefaults><w:style w:type="paragraph" w:styleId="Hindi"><w:name w:val="Hindi"/><w:rPr>${KRUTI}<w:b/><w:sz w:val="32"/></w:rPr></w:style></w:styles>`,
    "word/document.xml": `<?xml version="1.0" encoding="UTF-8"?>\n<w:document ${NS}><w:body>${body}</w:body></w:document>`,
    ...extra,
  };
  return (path: string) => files[path] ?? null;
}

const options = { fonts: new Set(["kruti dev 010"]), font: "Nirmala UI", hindiDigits: false };

describe("a Word file", () => {
  it("lists its fonts, by the style each word is really shown in", () => {
    const scan = scanFonts(
      parts(
        `<w:p>${wordRun("Office order")}${wordRun("vkns'k", KRUTI)}</w:p><w:p><w:pPr><w:pStyle w:val="Hindi"/></w:pPr>${wordRun("Hkkjr ljdkj")}</w:p>`,
        { "word/header1.xml": `<w:hdr ${NS}><w:p>${wordRun("fganh", KRUTI)}</w:p></w:hdr>` },
      ),
    );
    if (!scan.ok) throw new Error(scan.problem);
    expect(scan.paths).toEqual(["word/document.xml", "word/header1.xml"]);
    expect(scan.fonts).toEqual([
      { font: "Kruti Dev 010", characters: 21, kruti: true, sample: "vkns'kHkkjr ljdkjfganh" },
      { font: "Calibri", characters: 11, kruti: false, sample: "Office order" },
    ]);
  });

  it("changes only the Kruti Dev words, byte for byte", () => {
    const before = `<w:p><!-- a "note" > --><w:pPr><w:jc w:val='center'/></w:pPr>${wordRun("Order No. 5 &amp; ")}`;
    const after = `<w:r><w:tab/><w:t>dye</w:t></w:r></w:p>`;
    const read = parts(`${before}${wordRun("Hkkjr", `${KRUTI}<w:color w:val="FF0000"/>`)}${after}`);
    const converted = convertDocument(read, options);
    const xml = converted?.parts.get("word/document.xml") ?? "";
    const original = read("word/document.xml") ?? "";
    const at = original.indexOf('<w:r><w:rPr><w:rFonts w:ascii="Kruti');
    expect(xml.slice(0, at)).toBe(original.slice(0, at));
    expect(xml.endsWith(`${after}</w:body></w:document>`)).toBe(true);
    expect(xml).toContain(
      '<w:rPr><w:rFonts w:ascii="Nirmala UI" w:hAnsi="Nirmala UI" w:cs="Nirmala UI"/><w:color w:val="FF0000"/><w:szCs w:val="22"/><w:lang w:bidi="hi-IN"/></w:rPr><w:t xml:space="preserve">भारत</w:t>',
    );
    expect(converted?.characters).toBe(5);
    expect(converted?.parts.size).toBe(1);
  });

  it("carries the size and bold of a style over to the Hindi", () => {
    const read = parts(`<w:p><w:pPr><w:pStyle w:val="Hindi"/></w:pPr>${wordRun("dye")}</w:p>`);
    const xml = convertDocument(read, options)?.parts.get("word/document.xml") ?? "";
    expect(xml).toContain('<w:bCs/><w:szCs w:val="32"/>');
    expect(xml).toContain(">कलम<");
    expect(parseXml(xml).ok).toBe(true);
  });

  it("joins a word cut into several runs, and stops at a tab", () => {
    const read = parts(
      `<w:p>${wordRun("f", KRUTI)}${wordRun("gan", `${KRUTI}<w:b/>`)}${wordRun("h Hkkjr", KRUTI)}<w:r><w:rPr>${KRUTI}</w:rPr><w:t>vk</w:t><w:tab/><w:t>dye</w:t></w:r></w:p>`,
    );
    const xml = convertDocument(read, options)?.parts.get("word/document.xml") ?? "";
    const texts = [...xml.matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g)].map((match) => match[1]);
    expect(texts).toEqual(["हिंदी", "", " भारतआ", "", "कलम"]);
  });

  it("finds text boxes, and leaves deleted text and field codes alone", () => {
    const box = `<w:r><w:pict><w:txbxContent><w:p>${wordRun("dye", KRUTI)}</w:p></w:txbxContent></w:pict></w:r>`;
    const deleted = `<w:del><w:r><w:rPr>${KRUTI}</w:rPr><w:delText>dye</w:delText></w:r></w:del>`;
    const code = `<w:r><w:rPr>${KRUTI}</w:rPr><w:instrText>PAGE</w:instrText></w:r>`;
    const xml =
      convertDocument(parts(`<w:p>${box}${deleted}${code}</w:p>`), options)?.parts.get(
        "word/document.xml",
      ) ?? "";
    expect(xml).toContain(">कलम</w:t>");
    expect(xml).toContain(deleted);
    expect(xml).toContain(code);
  });

  it("reads text a symbol font keeps in the private area", () => {
    const hidden = [..."dye"].map((c) => String.fromCharCode(0xf000 + c.charCodeAt(0))).join("");
    const read = parts(`<w:p>${wordRun(hidden, KRUTI)}</w:p>`);
    expect(convertDocument(read, options)?.parts.get("word/document.xml")).toContain(">कलम<");
  });

  it("gives each word to the run it began in", () => {
    expect(convertPieces(["dy", "e f", "drkc"], false)).toEqual(["कलम", " किताब", ""]);
  });

  it("is refused when it is no Word file or is damaged", () => {
    expect(scanFonts(() => null)).toEqual({ ok: false, problem: "notWord" });
    const broken = { "word/header1.xml": "<w:hdr>" };
    expect(scanFonts(parts("<w:p/>", broken))).toEqual({ ok: false, problem: "damaged" });
  });
});

describe("the file rules", () => {
  const file = (name: string, size = 10, type = "") => ({ name, size, type });

  it("takes .docx up to the limit, and says why another file is refused", () => {
    expect(checkFile(file("letter.docx"))).toBeUndefined();
    expect(checkFile(file("letter.doc"))).toBe(MESSAGES.oldDoc);
    expect(checkFile(file("letter.pdf"))).toBe(MESSAGES.notDocx);
    expect(checkFile(file("letter.docx", LIMITS.maxInputBytes + 1))).toBe(
      "This file is larger than 50 MB.",
    );
    expect(packageMessage("protected")).toBe(MESSAGES.protected);
    expect(packageMessage("bomb")).toBe(MESSAGES.tooBig);
    expect(packageMessage("damaged")).toBe(MESSAGES.damaged);
  });

  it("names fonts and the new file", () => {
    expect(["Kruti Dev 010", "KrutiDev 040 Wide", "kruti dev 011"].every(isKrutiName)).toBe(true);
    expect(isKrutiName("Mangal")).toBe(false);
    expect(outputName("letter.v2.docx")).toBe("letter.v2-unicode.docx");
  });
});
