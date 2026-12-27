import { describe, expect, it } from "vitest";
import {
  attribute,
  childElement,
  childElements,
  escapeXml,
  parseXml,
  removeInvalidXmlChars,
  textContent,
  type XmlElement,
} from "./xml";

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";

function root(text: string): XmlElement {
  const result = parseXml(text);
  if (!result.ok) throw new Error(result.error);
  return result.root;
}

describe("parseXml", () => {
  it("reads elements, attributes, text, CDATA and references, resolving namespaces", () => {
    const doc = root(
      `\uFEFF<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<!-- made by hand -->
<w:document xmlns:w="${W}"><w:body><w:p><w:r><w:t xml:space="preserve"> A &amp; B &lt;3 &#x928;&#2350;</w:t></w:r><w:r><w:t><![CDATA[<raw>]]></w:t></w:r></w:p><x:p xmlns:x="${W}" x:val='1 &gt; 0'/></w:body></w:document>`,
    );
    expect(doc.local).toBe("document");
    expect(doc.ns).toBe(W);
    const body = childElement(doc, W, "body");
    if (!body) throw new Error("no body");
    const paragraphs = childElements(body, W, "p");
    expect(paragraphs).toHaveLength(2);
    expect(textContent(paragraphs[0] as XmlElement)).toBe(" A & B <3 नम<raw>");
    // Another prefix for the same namespace is the same element.
    expect(paragraphs[1]?.name).toBe("x:p");
    expect(attribute(paragraphs[1] as XmlElement, W, "val")).toBe("1 > 0");
    const t = childElement(childElement(paragraphs[0] as XmlElement, W, "r") as XmlElement, W, "t");
    expect(attribute(t as XmlElement, "http://www.w3.org/XML/1998/namespace", "space")).toBe(
      "preserve",
    );
  });

  it("refuses a DOCTYPE, so no entity can be declared or expanded", () => {
    const laughs = `<?xml version="1.0"?><!DOCTYPE lolz [<!ENTITY lol "lol"><!ENTITY lol2 "&lol;&lol;&lol;">]><lolz>&lol2;</lolz>`;
    expect(parseXml(laughs)).toEqual({
      ok: false,
      error: "a DOCTYPE, which this tool never reads",
    });
    const external = `<!DOCTYPE x SYSTEM "file:///etc/passwd"><x/>`;
    expect(parseXml(external).ok).toBe(false);
    expect(parseXml("<x>&lol;</x>")).toEqual({ ok: false, error: "an undeclared entity &lol;" });
  });

  it("refuses broken documents with a reason", () => {
    for (const [text, error] of [
      ["<a><b></a>", "</a> does not close the open element"],
      ["<a>", "<a> is never closed"],
      ["<a/><b/>", "a second root element"],
      ["text<a/>", "text outside the root element"],
      ["<w:p/>", "the prefix w is not declared"],
      ['<a x="1" x="2"/>', "the attribute x twice"],
      ["<a>&#0;</a>", "a bad character reference &#0;"],
      ["<a>AT&T</a>", "an & that does not start a reference"],
      ["", "no root element"],
    ] as const) {
      expect(parseXml(text), text).toEqual({ ok: false, error });
    }
  });

  it("stops at its depth and node limits", () => {
    const deep = `${"<a>".repeat(20)}${"</a>".repeat(20)}`;
    expect(parseXml(deep, { maxDepth: 10, maxNodes: 1000 })).toEqual({
      ok: false,
      error: "elements nested too deeply",
    });
    const wide = `<a>${"<b/>".repeat(50)}</a>`;
    expect(parseXml(wide, { maxDepth: 10, maxNodes: 20 }).ok).toBe(false);
  });

  it("reads a large document quickly", { tags: ["slow"] }, () => {
    const big = `<w:body xmlns:w="${W}">${`<w:p><w:r><w:t>Some words &amp; more.</w:t></w:r></w:p>`.repeat(50_000)}</w:body>`;
    const started = performance.now();
    expect(childElements(root(big)).length).toBe(50_000);
    expect(performance.now() - started).toBeLessThan(2000);
  });
});

describe("writing XML", () => {
  it("escapes text and drops what XML cannot hold", () => {
    expect(escapeXml(`a < b & "c" > d\u0001\uFFFF`)).toBe("a &lt; b &amp; &quot;c&quot; &gt; d");
    expect(removeInvalidXmlChars("ok\uD800 \uDC00👍")).toBe("ok 👍");
    const written = `<t>${escapeXml('1 < 2 & "x"')}</t>`;
    expect(textContent(root(written))).toBe('1 < 2 & "x"');
  });
});
