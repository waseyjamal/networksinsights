import { describe, expect, it } from "vitest";
import { decodeEntities, findAll, findFirst, HtmlTooLarge, parseHtml, textOf } from "./html";

/** The tree as short markup, so a test can say what it expects. */
function shape(text: string, xhtml = false): string {
  const write = (node: ReturnType<typeof parseHtml>): string =>
    node.children
      .map((child) =>
        typeof child === "string" ? child : `<${child.tag}>${write(child)}</${child.tag}>`,
      )
      .join("");
  return write(parseHtml(text, { xhtml }));
}

describe("parseHtml", () => {
  it("closes the tags that pages leave open", () => {
    expect(shape("<p>one<p>two<ul><li>a<li>b</ul>")).toBe(
      "<p>one</p><p>two</p><ul><li>a</li><li>b</li></ul>",
    );
    expect(shape("<table><tr><td>a<td>b<tr><td>c</table>after")).toBe(
      "<table><tr><td>a</td><td>b</td></tr><tr><td>c</td></tr></table>after",
    );
  });

  it("keeps a table inside a cell inside that cell", () => {
    const inner = "<table><tr><td><table><tr><td>in</td></tr></table>out</td></tr></table>";
    expect(shape(inner)).toBe(inner);
  });

  it("reads self-closing tags as XHTML does", () => {
    expect(shape('<p/><a id="x"/>word', true)).toBe("<p></p><a></a>word");
    expect(shape("<br/>word<img src=a>")).toBe("<br></br>word<img></img>");
  });

  it("skips a DOCTYPE and never defines what it declares", () => {
    const text = '<!DOCTYPE html [<!ENTITY x SYSTEM "file:///etc/passwd"> ]><p>&x;|&amp;</p>';
    expect(shape(text, true)).toBe("<p>&x;|&</p>");
  });

  it("reads attributes with and without quotes, once each", () => {
    const link = findFirst(parseHtml(`<A HREF='a&amp;b' title=c d href="z">t</A>`), "a");
    expect({ ...link?.attrs }).toEqual({ href: "a&b", title: "c", d: "" });
  });

  it("keeps the words of a script and a style out of the text", () => {
    const root = parseHtml("<style>p{}</style><script>if(a<b){}</script><p>a <b>b</b>\n c</p>");
    expect(textOf(root)).toBe("a b c");
    expect(findAll(root, "p", "b").map((node) => node.tag)).toEqual(["p", "b"]);
  });

  it("stops at a bounded size and flattens past a bounded depth", () => {
    expect(() => parseHtml("<b>x</b>".repeat(20), { maxNodes: 10 })).toThrow(HtmlTooLarge);
    const deep = parseHtml(`${"<div>".repeat(5000)}end`);
    expect(textOf(deep)).toBe("end");
  });

  it("reads what is cut off in the middle", () => {
    for (const text of ["<", "<p", "<p a", '<p a="', "</", "<!--", "<![CDATA[", "<!DOCTYPE [", "&"])
      expect(() => parseHtml(text)).not.toThrow();
  });
});

describe("decodeEntities", () => {
  it("knows names, numbers and the old Windows codes", () => {
    expect(decodeEntities("&eacute;&#233;&#xE9;&nbsp;&rsquo;&#146;&hellip;")).toBe(
      "\u00e9\u00e9\u00e9\u00a0\u2019\u2019\u2026",
    );
    expect(decodeEntities("&unknown; R&D &#0; &#xD800;")).toBe("&unknown; R&D \ufffd \ufffd");
  });
});
