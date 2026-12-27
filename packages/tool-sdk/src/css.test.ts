import { describe, expect, it } from "vitest";
import {
  colorOf,
  createCascade,
  lengthOf,
  parseCss,
  parseDeclarations,
  type StyledNode,
} from "./css";
import { type HtmlElement, parseHtml } from "./html";

/** The styles the element with the id "x" ends up with. */
function styleOf(css: string, html: string): Record<string, string> {
  const cascade = createCascade(parseCss(css));
  let found: Record<string, string> | null = null;
  const visit = (element: HtmlElement, parent: StyledNode | null) => {
    let previous: StyledNode | null = null;
    for (const child of element.children) {
      if (typeof child === "string") continue;
      const node: StyledNode = { element: child, parent, previous };
      if (child.attrs.id === "x") found = Object.fromEntries(cascade(node));
      visit(child, node);
      previous = node;
    }
  };
  visit(parseHtml(html), null);
  if (!found) throw new Error("no element x");
  return found;
}

describe("the cascade", () => {
  it("lets the more exact selector win, then the later one, then the style attribute", () => {
    const css = "p.a{color:red} p{color:blue} .a{color:green} #x{margin-top:1px}";
    expect(styleOf(css, '<p class="b a" id=x>')).toEqual({ color: "red", "margin-top": "1px" });
    expect(styleOf("p{color:red}p{color:blue}", "<p id=x>").color).toBe("blue");
    expect(styleOf("p{color:red}", '<p id=x style="color:blue">').color).toBe("blue");
    expect(styleOf("p{color:red !important}", '<p id=x style="color:blue">').color).toBe("red");
  });

  it("matches the four ways one element stands to another", () => {
    const html = "<div class=d><h1>t</h1><p id=x>a</p></div>";
    for (const selector of [".d p", ".d > p", "h1 + p", "h1 ~ p", "div p[id=x]", "*"])
      expect(styleOf(`${selector}{color:red}`, html).color, selector).toBe("red");
    for (const selector of ["body p", "h1 > p", "p + p", "p:first-child", "p:hover", "p::before"])
      expect(styleOf(`${selector}{color:red}`, html).color, selector).toBeUndefined();
  });

  it("reads plain screen rules and passes over the rest", () => {
    const css =
      '@charset "utf-8"; @import url(x.css); @font-face{font-family:A;src:url(a)} @media screen{p{color:red}} @media (max-width:600px){p{color:blue}} @media print{p{color:green}} p{margin:0}';
    expect(styleOf(css, "<p id=x>").color).toBe("red");
    expect(styleOf(css, "<p id=x>")["margin-left"]).toBe("0");
  });

  it("reads a sheet that is cut off or broken without throwing", () => {
    for (const css of [
      "p{",
      "p{color",
      "}{",
      "@media",
      "p{color:red",
      "{{{{",
      "/*",
      "a[b",
      "p,,{color:red}",
    ])
      expect(() => parseCss(css), css).not.toThrow();
  });
});

describe("parseDeclarations", () => {
  const read = (text: string) =>
    Object.fromEntries(parseDeclarations(text).map(({ name, value }) => [name, value]));

  it("spells out the shorthands", () => {
    expect(read("margin:1px 2px 3px")).toEqual({
      "margin-top": "1px",
      "margin-right": "2px",
      "margin-bottom": "3px",
      "margin-left": "2px",
    });
    expect(read("border-bottom:1px solid #ccc")).toEqual({
      "border-bottom-width": "1px",
      "border-bottom-style": "solid",
      "border-bottom-color": "#ccc",
    });
    expect(read("font:italic bold 12px/1.5 Arial, sans-serif")).toEqual({
      "font-style": "italic",
      "font-weight": "bold",
      "font-size": "12px",
      "line-height": "1.5",
      "font-family": "Arial, sans-serif",
    });
    expect(read("background:#fff url(http://t.example/p.gif) no-repeat")).toEqual({
      "background-color": "#fff",
    });
    expect(read("page-break-before:always")).toEqual({ "break-before": "always" });
  });

  it("drops every address and anything that could run", () => {
    const text =
      "background-image:url('http://t.example/a.png');width:expression(alert(1));color:red;list-style-image:url(x)";
    expect(read(text)).toEqual({ color: "red" });
  });
});

describe("values", () => {
  const base = { font: 10, root: 12, px: 0.75, percent: 200 };
  it("reads lengths in points", () => {
    const read = (value: string) => lengthOf(value, base);
    expect(["16px", "12pt", "2em", "1rem", "50%", "0", "1in"].map(read)).toEqual([
      12, 12, 20, 12, 100, 0, 72,
    ]);
    expect(["auto", "calc(1px + 2px)", "5", "", "1e9px"].map(read)).toEqual([
      null,
      null,
      null,
      null,
      null,
    ]);
    expect(lengthOf("50%", { ...base, percent: null })).toBeNull();
  });
  it("reads colours", () => {
    expect(["#abc", "#A1B2C3", "rgb(255, 0, 10)", "rgb(100%,0%,0%)", "Navy"].map(colorOf)).toEqual([
      "AABBCC",
      "A1B2C3",
      "FF000A",
      "FF0000",
      "000080",
    ]);
    expect(["transparent", "rgba(0,0,0,0)", "#1234567", "inherit", ""].map(colorOf)).toEqual([
      null,
      null,
      null,
      null,
      null,
    ]);
  });
});
