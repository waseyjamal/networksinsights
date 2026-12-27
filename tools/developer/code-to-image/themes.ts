// The colours of "Code to Image Converter" (ADR 0099): our own themes, each readable on its ground. A
// test checks every one against the contrast WCAG asks for text (4.5 to 1). Pure.

export type Ink =
  | "text"
  | "comment"
  | "keyword"
  | "string"
  | "number"
  | "title"
  | "type"
  | "attr"
  | "builtin"
  | "meta"
  | "added"
  | "removed";

export interface Theme {
  label: string;
  dark: boolean;
  ground: string;
  /** The band behind a marked line. */
  mark: string;
  inks: Readonly<Record<Ink, string>>;
}

export const THEMES = {
  midnight: {
    label: "Midnight",
    dark: true,
    ground: "#0f172a",
    mark: "#27334d",
    inks: {
      text: "#e2e8f0",
      comment: "#94a3b8",
      keyword: "#f9a8d4",
      string: "#86efac",
      number: "#fdba74",
      title: "#93c5fd",
      type: "#67e8f9",
      attr: "#fcd34d",
      builtin: "#c4b5fd",
      meta: "#a5b4fc",
      added: "#86efac",
      removed: "#fda4af",
    },
  },
  graphite: {
    label: "Graphite",
    dark: true,
    ground: "#1c1c1e",
    mark: "#38383c",
    inks: {
      text: "#ececec",
      comment: "#a3a3a8",
      keyword: "#ff9d76",
      string: "#d7e18a",
      number: "#8fd3f4",
      title: "#ffd479",
      type: "#7fdcc4",
      attr: "#e7b7f0",
      builtin: "#8fd3f4",
      meta: "#c5c5cb",
      added: "#a6e3a1",
      removed: "#ffa3a3",
    },
  },
  pine: {
    label: "Pine",
    dark: true,
    ground: "#0b2a26",
    mark: "#1a433d",
    inks: {
      text: "#e4f1ec",
      comment: "#93b5aa",
      keyword: "#f4c06a",
      string: "#a9e5a0",
      number: "#f6a58b",
      title: "#8fdcf0",
      type: "#c9e265",
      attr: "#f0d58a",
      builtin: "#d6b9f5",
      meta: "#a9cfc3",
      added: "#a9e5a0",
      removed: "#ffb0a3",
    },
  },
  paper: {
    label: "Paper",
    dark: false,
    ground: "#ffffff",
    mark: "#fef3c7",
    inks: {
      text: "#1f2937",
      comment: "#5b6472",
      keyword: "#a21caf",
      string: "#166534",
      number: "#9a3412",
      title: "#1d4ed8",
      type: "#0f6674",
      attr: "#854d0e",
      builtin: "#6d28d9",
      meta: "#4b5563",
      added: "#166534",
      removed: "#b91c1c",
    },
  },
  cream: {
    label: "Cream",
    dark: false,
    ground: "#fbf5e6",
    mark: "#f0e2bd",
    inks: {
      text: "#3b2f25",
      comment: "#6b5d4d",
      keyword: "#9d174d",
      string: "#3f6212",
      number: "#9a3412",
      title: "#1e4e8c",
      type: "#115e59",
      attr: "#7c4a03",
      builtin: "#5b21b6",
      meta: "#5c5043",
      added: "#3f6212",
      removed: "#a61b1b",
    },
  },
} as const satisfies Record<string, Theme>;
export type ThemeId = keyof typeof THEMES;
export const THEME_IDS = Object.keys(THEMES) as [ThemeId, ...ThemeId[]];

/** The ink for each kind of token highlight.js names; what is not listed keeps the ink around it. */
const KINDS: Readonly<Record<string, Ink>> = {
  addition: "added",
  attr: "attr",
  attribute: "attr",
  built_in: "builtin",
  bullet: "number",
  code: "string",
  comment: "comment",
  deletion: "removed",
  doctag: "keyword",
  formula: "string",
  keyword: "keyword",
  link: "string",
  literal: "number",
  meta: "meta",
  name: "keyword",
  number: "number",
  operator: "text",
  params: "text",
  property: "attr",
  punctuation: "text",
  quote: "comment",
  regexp: "string",
  section: "title",
  "selector-attr": "attr",
  "selector-class": "type",
  "selector-id": "title",
  "selector-pseudo": "builtin",
  "selector-tag": "keyword",
  string: "string",
  subst: "text",
  symbol: "number",
  tag: "text",
  "template-tag": "keyword",
  "template-variable": "attr",
  title: "title",
  type: "type",
  variable: "attr",
};

export const inkOf = (kind: string): Ink | null => KINDS[kind] ?? null;
