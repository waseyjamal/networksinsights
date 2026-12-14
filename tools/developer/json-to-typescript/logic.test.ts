import { describe, expect, it } from "vitest";
import {
  convert,
  MAX_CHARS,
  MAX_DEPTH,
  type Options,
  propertyKey,
  singular,
  typeName,
} from "./logic";

const OPTIONS: Options = { style: "interface", exported: true, rootName: "Root" };
const code = (json: string, options: Partial<Options> = {}) => {
  const result = convert(json, { ...OPTIONS, ...options });
  if (!result.ok) throw new Error(result.error);
  return result.code;
};

describe("objects and their keys", () => {
  it("writes an interface with each key's type, in order", () => {
    expect(code(`{"id": 1, "name": "Ada", "admin": false, "note": null}`)).toBe(
      [
        "export interface Root {",
        "  id: number;",
        "  name: string;",
        "  admin: boolean;",
        "  note: null;",
        "}",
        "",
      ].join("\n"),
    );
  });

  it("names nested objects after their keys, parents first", () => {
    expect(
      code(`{"user": {"name": "Ada", "address": {"city": "London"}}, "meta": {"page": 1}}`),
    ).toBe(
      [
        "export interface Root {",
        "  user: User;",
        "  meta: Meta;",
        "}",
        "",
        "export interface User {",
        "  name: string;",
        "  address: Address;",
        "}",
        "",
        "export interface Address {",
        "  city: string;",
        "}",
        "",
        "export interface Meta {",
        "  page: number;",
        "}",
        "",
      ].join("\n"),
    );
  });

  it("shares one name between objects of the same shape", () => {
    const out = code(`{"billing": {"city": "Leeds"}, "shipping": {"city": "York"}}`);
    expect(out).toContain("  billing: Billing;\n  shipping: Billing;");
    expect(out.match(/interface/g)).toHaveLength(2);
  });

  it("quotes keys that are not identifiers, and empty objects", () => {
    expect(code(`{"first-name": "A", "2fa": true, "$ok": 1, "empty": {}}`)).toBe(
      [
        "export interface Root {",
        '  "first-name": string;',
        '  "2fa": boolean;',
        "  $ok: number;",
        "  empty: Record<string, never>;",
        "}",
        "",
      ].join("\n"),
    );
  });
});

describe("arrays", () => {
  it("merges every item: a missing key is optional, mixed values a union", () => {
    const json = `{"users": [{"id": 1, "name": "Ada", "email": "a@x.org"}, {"id": 2, "name": null}]}`;
    expect(code(json)).toBe(
      [
        "export interface Root {",
        "  users: User[];",
        "}",
        "",
        "export interface User {",
        "  id: number;",
        "  name: string | null;",
        "  email?: string;",
        "}",
        "",
      ].join("\n"),
    );
    const result = convert(json, OPTIONS);
    expect(result.ok && result.optional).toBe(1);
  });

  it("mixed, empty and nested arrays", () => {
    expect(code(`{"a": [1, "x", null], "b": [], "c": [[1, 2], [3]], "d": [1, [2]]}`)).toBe(
      [
        "export interface Root {",
        "  a: (string | number | null)[];",
        "  b: unknown[];",
        "  c: number[][];",
        "  d: (number | number[])[];",
        "}",
        "",
      ].join("\n"),
    );
  });

  it("a root array gets a type alias and an item interface", () => {
    expect(code(`[{"id": 1}, {"id": 2, "tag": "x"}]`, { rootName: "Products" })).toBe(
      [
        "export type Products = Product[];",
        "",
        "export interface Product {",
        "  id: number;",
        "  tag?: string;",
        "}",
        "",
      ].join("\n"),
    );
  });

  it("a root that is not an object", () => {
    expect(code(`"hello"`)).toBe("export type Root = string;\n");
    expect(code(`[1, 2]`)).toBe("export type Root = number[];\n");
  });
});

describe("options", () => {
  it("type aliases and no export", () => {
    expect(code(`{"a": 1}`, { style: "type", exported: false })).toBe(
      "type Root = {\n  a: number;\n};\n",
    );
  });

  it("the root name becomes a valid type name", () => {
    expect(code(`{"a": 1}`, { rootName: "api response" })).toContain("interface ApiResponse {");
    expect(code(`{"a": 1}`, { rootName: "  " })).toContain("interface Root {");
  });

  it("counts the types", () => {
    const result = convert(`{"a": {"b": {"c": 1}}}`, OPTIONS);
    expect(result.ok && result.types).toBe(3);
  });
});

describe("names", () => {
  it.each([
    ["user_id", "UserId"],
    ["firstName", "FirstName"],
    ["2fa", "T2fa"],
    ["date", "DateType"],
    ["!!!", "Item"],
  ])("typeName(%s)", (key, expected) => {
    expect(typeName(key)).toBe(expected);
  });

  it.each([
    ["Users", "User"],
    ["Categories", "Category"],
    ["Addresses", "Address"],
    ["Boxes", "Box"],
    ["Status", null],
    ["Data", null],
  ])("singular(%s)", (name, expected) => {
    expect(singular(name)).toBe(expected);
  });

  it("propertyKey", () => {
    expect(propertyKey("ok_1")).toBe("ok_1");
    expect(propertyKey('say "hi"')).toBe('"say \\"hi\\""');
  });

  it("an array under a key that is not plural gets Item", () => {
    expect(code(`{"data": [{"x": 1}]}`)).toContain("data: DataItem[];");
  });
});

describe("refusals", () => {
  it("empty input and bad JSON", () => {
    expect(convert("  ", OPTIONS)).toEqual({ ok: false, error: "Paste a JSON sample." });
    const bad = convert(`{"a": 1,}`, OPTIONS);
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error).toMatch(/^This is not valid JSON\./);
  });

  it("too large and too deep", () => {
    const large = convert(" ".repeat(MAX_CHARS + 1), OPTIONS);
    expect(large.ok).toBe(false);
    const deep = `${"[".repeat(MAX_DEPTH + 2)}${"]".repeat(MAX_DEPTH + 2)}`;
    expect(convert(deep, OPTIONS)).toEqual({
      ok: false,
      error: `The sample nests objects and arrays more than ${MAX_DEPTH} levels deep.`,
    });
  });

  it("10,000 items in well under a second", () => {
    const items = Array.from({ length: 10_000 }, (_, index) => ({ id: index, name: `n${index}` }));
    const started = performance.now();
    expect(code(JSON.stringify(items))).toContain("export type Root = RootItem[];");
    expect(performance.now() - started).toBeLessThan(1000);
  });
});
