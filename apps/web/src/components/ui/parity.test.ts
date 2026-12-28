// Every component exists twice (Astro and React) but styles live once, in components.css.
// This test renders both versions with the same input and fails if the markup differs, so the
// two can never drift apart on class names, data attributes, ARIA or structure.

import { experimental_AstroContainer as AstroContainer } from "astro/container";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, describe, expect, it } from "vitest";
import Alert from "./Alert.astro";
import type { DiffRow } from "./attrs";
import Badge from "./Badge.astro";
import Button from "./Button.astro";
import Card from "./Card.astro";
import CellGrid from "./CellGrid.astro";
import ChartView from "./ChartView.astro";
import Checkbox from "./Checkbox.astro";
import ClockFace from "./ClockFace.astro";
import DataTable from "./DataTable.astro";
import DiffView from "./DiffView.astro";
import DrawPad from "./DrawPad.astro";
import Dropzone from "./Dropzone.astro";
import FileResult from "./FileResult.astro";
import FileResultList from "./FileResultList.astro";
import Icon from "./Icon.astro";
import Input from "./Input.astro";
import Kbd from "./Kbd.astro";
import ListInput from "./ListInput.astro";
import MarkedPage from "./MarkedPage.astro";
import MatchText from "./MatchText.astro";
import PageCanvas from "./PageCanvas.astro";
import Progress from "./Progress.astro";
import {
  Alert as ReactAlert,
  Badge as ReactBadge,
  Button as ReactButton,
  ButtonLink as ReactButtonLink,
  Card as ReactCard,
  CardLink as ReactCardLink,
  CellGrid as ReactCellGrid,
  ChartView as ReactChartView,
  Checkbox as ReactCheckbox,
  ClockFace as ReactClockFace,
  DataTable as ReactDataTable,
  DiffView as ReactDiffView,
  DrawPad as ReactDrawPad,
  Dropzone as ReactDropzone,
  FileResult as ReactFileResult,
  FileResultList as ReactFileResultList,
  Icon as ReactIcon,
  Input as ReactInput,
  Kbd as ReactKbd,
  ListInput as ReactListInput,
  MarkedPage as ReactMarkedPage,
  MatchText as ReactMatchText,
  PageCanvas as ReactPageCanvas,
  Progress as ReactProgress,
  Select as ReactSelect,
  Skeleton as ReactSkeleton,
  StatGrid as ReactStatGrid,
  Switch as ReactSwitch,
  Tabs as ReactTabs,
  Textarea as ReactTextarea,
  Tooltip as ReactTooltip,
  ToolWorkspace as ReactToolWorkspace,
} from "./react";
import Select from "./Select.astro";
import Skeleton from "./Skeleton.astro";
import StatGrid from "./StatGrid.astro";
import Switch from "./Switch.astro";
import TabPanel from "./TabPanel.astro";
import Tabs from "./Tabs.astro";
import Textarea from "./Textarea.astro";
import Tooltip from "./Tooltip.astro";
import ToolWorkspace from "./ToolWorkspace.astro";

/**
 * Reduces markup to a comparable form: tag names, sorted attributes, collapsed whitespace.
 * data-ni-* attributes are hooks for the small scripts of the Astro components (Tabs). They carry
 * no style and no meaning, and React does its own wiring, so they are left out of the comparison.
 */
function normalize(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<script[\s\S]*?<\/script>/g, "")
    .replace(
      /<(\/?)([a-zA-Z][\w-]*)((?:\s+[^\s=>/]+(?:="[^"]*")?)*)\s*\/?>/g,
      (_m, close, tag, attrs) => {
        if (close) return `</${tag.toLowerCase()}>`;
        const list = [...String(attrs).matchAll(/([^\s=>/]+)(?:="([^"]*)")?/g)].map(
          ([, name, value]) => {
            const key = String(name).toLowerCase();
            if (key.startsWith("data-ni-")) return "";
            let v = value ?? "";
            if (key === "class") v = v.split(/\s+/).filter(Boolean).sort().join(" ");
            if (key === "style")
              v = v
                .replace(/\s*:\s*/g, ":")
                .replace(/;\s*$/, "")
                .trim();
            return `${key}="${v}"`;
          },
        );
        const kept = list.filter(Boolean).sort();
        return `<${tag.toLowerCase()}${kept.length ? ` ${kept.join(" ")}` : ""}>`;
      },
    )
    .replace(/\s+/g, " ")
    .replace(/> </g, "><")
    .trim();
}

let container: Awaited<ReturnType<typeof AstroContainer.create>>;
beforeAll(async () => {
  container = await AstroContainer.create();
});

// biome-ignore lint/suspicious/noExplicitAny: Astro component types are not exported as one type
type AstroComponent = any;

async function astro(
  component: AstroComponent,
  props: Record<string, unknown> = {},
  slots: Record<string, string> = {},
) {
  return normalize(await container.renderToString(component, { props, slots }));
}

const react = (element: ReactElement) => normalize(renderToStaticMarkup(element));

describe("Astro and React components emit the same markup", () => {
  it("Icon", async () => {
    expect(await astro(Icon, { name: "search", size: "sm" })).toBe(
      react(createElement(ReactIcon, { name: "search", size: "sm" })),
    );
  });

  it.each([
    [{ variant: "primary", size: "lg" }],
    [{ variant: "danger" }],
    [{ variant: "ghost", size: "sm", loading: true }],
    [{}],
  ])("Button %j", async (props) => {
    expect(await astro(Button, props, { default: "Go" })).toBe(
      react(createElement(ReactButton, props as never, "Go")),
    );
  });

  it("Button as a link", async () => {
    expect(await astro(Button, { href: "/x", variant: "secondary" }, { default: "Go" })).toBe(
      react(createElement(ReactButtonLink, { href: "/x", variant: "secondary" }, "Go")),
    );
  });

  it.each(["neutral", "brand", "success", "warning", "danger", "info"])(
    "Badge %s",
    async (tone) => {
      expect(await astro(Badge, { tone }, { default: "New" })).toBe(
        react(createElement(ReactBadge, { tone: tone as never }, "New")),
      );
    },
  );

  it("Card and Card as a link", async () => {
    expect(await astro(Card, { padding: "lg" }, { default: "Body" })).toBe(
      react(createElement(ReactCard, { padding: "lg" }, "Body")),
    );
    expect(await astro(Card, { href: "/x" }, { default: "Body" })).toBe(
      react(createElement(ReactCardLink, { href: "/x" }, "Body")),
    );
  });

  it("Kbd", async () => {
    expect(await astro(Kbd, {}, { default: "Ctrl" })).toBe(
      react(createElement(ReactKbd, null, "Ctrl")),
    );
  });

  it.each(["info", "success", "warning", "danger"])("Alert %s", async (tone) => {
    expect(await astro(Alert, { tone, title: "Title" }, { default: "Body" })).toBe(
      react(createElement(ReactAlert, { tone: tone as never, title: "Title" }, "Body")),
    );
  });

  it("Progress, determinate and indeterminate", async () => {
    expect(await astro(Progress, { value: 42, label: "Loading" })).toBe(
      react(createElement(ReactProgress, { value: 42, label: "Loading" })),
    );
    expect(await astro(Progress, { label: "Loading" })).toBe(
      react(createElement(ReactProgress, { label: "Loading" })),
    );
  });

  it("Skeleton", async () => {
    expect(await astro(Skeleton, { shape: "circle" })).toBe(
      react(createElement(ReactSkeleton, { shape: "circle" })),
    );
  });

  it("Input with a label, hint and error", async () => {
    const props = {
      id: "f",
      label: "Name",
      hint: "Your name",
      error: "Required",
      placeholder: "Ada",
    };
    expect(await astro(Input, props)).toBe(react(createElement(ReactInput, props)));
  });

  it("DrawPad", async () => {
    const props = { id: "sig", label: "Draw your signature", hint: "Use a mouse or a finger." };
    expect(await astro(DrawPad, props)).toBe(react(createElement(ReactDrawPad, props)));
    const bare = { id: "pad", label: "Draw", height: 120 };
    expect(await astro(DrawPad, bare)).toBe(react(createElement(ReactDrawPad, bare)));
  });

  it("PageCanvas", async () => {
    const props = { id: "page", label: "Page 1", hint: "Drag items, or use the arrow keys." };
    expect(await astro(PageCanvas, props)).toBe(react(createElement(ReactPageCanvas, props)));
    // No `src` here: React adds a preload link for an image when it renders on the server.
    const picture = { id: "p2", label: "Page 2", aspectRatio: 1.5 };
    expect(await astro(PageCanvas, picture)).toBe(react(createElement(ReactPageCanvas, picture)));
  });

  it("ChartView", async () => {
    const props = { id: "chart", label: "Our team", hint: "Choose a box", width: 800, height: 300 };
    expect(await astro(ChartView, props)).toBe(react(createElement(ReactChartView, props)));
  });

  it("CellGrid", async () => {
    const props = {
      id: "week",
      label: "Class 5A",
      corner: "Period",
      columns: ["Monday", "Tuesday"],
      rows: [
        {
          name: "Break",
          cells: [
            { title: "Break", label: "", fixed: true },
            { title: "Break", label: "", fixed: true },
          ],
        },
        {
          name: "1",
          note: "9:00 to 9:40",
          cells: [
            { title: "Maths", label: "Monday, 1: Maths, clash", lines: ["Ms Rao"], warning: true },
            { title: "", label: "Tuesday, 1: empty" },
          ],
        },
      ],
    };
    expect(await astro(CellGrid, props)).toBe(react(createElement(ReactCellGrid, props)));
  });

  it("ListInput", async () => {
    const props = { id: "l", label: "Names", hint: "One a line", placeholder: "Asha Rao", rows: 4 };
    expect(await astro(ListInput, props)).toBe(react(createElement(ReactListInput, props)));
  });

  it("MarkedPage", async () => {
    const props = {
      id: "marked",
      label: "Page 1 of 3",
      alt: "Page 1 of the older file",
      aspectRatio: 1.5,
      marks: [
        { x: 0.1, y: 0.2, width: 0.3, height: 0.05, tone: "added", active: true },
        { x: 0.1, y: 0.3, width: 1 / 3, height: 0.05, tone: "removed" },
      ] as const,
    };
    expect(await astro(MarkedPage, props)).toBe(react(createElement(ReactMarkedPage, props)));
  });

  it("Textarea", async () => {
    const props = { id: "t", label: "Note", hint: "Optional", rows: 3 };
    expect(await astro(Textarea, props)).toBe(react(createElement(ReactTextarea, props)));
  });

  it("Select", async () => {
    const props = { id: "s", label: "Format" };
    expect(await astro(Select, props, { default: "<option>A</option><option>B</option>" })).toBe(
      react(
        createElement(
          ReactSelect,
          props,
          createElement("option", null, "A"),
          createElement("option", null, "B"),
        ),
      ),
    );
  });

  it("Checkbox and Switch", async () => {
    expect(await astro(Checkbox, { label: "Keep", checked: true })).toBe(
      react(createElement(ReactCheckbox, { label: "Keep", defaultChecked: true })),
    );
    expect(await astro(Switch, { label: "Notify", disabled: true })).toBe(
      react(createElement(ReactSwitch, { label: "Notify", disabled: true })),
    );
  });

  it("Dropzone", async () => {
    expect(await astro(Dropzone, { id: "files" })).toBe(
      react(createElement(ReactDropzone, { id: "files" })),
    );
    const props = {
      id: "files",
      state: "error",
      disabled: true,
      accept: "image/*",
      title: "Drop",
      hint: "Or click",
    };
    expect(await astro(Dropzone, props)).toBe(react(createElement(ReactDropzone, props as never)));
  });

  it("FileResult and FileResultList", async () => {
    const props = {
      name: "photo.jpg",
      meta: "2.4 MB → 612 KB",
      state: "done",
      previewSrc: "blob:https://example.com/1",
      previewAlt: "Compressed photo.jpg",
    };
    expect(
      await astro(FileResult, props, {
        default: "<p>Done</p>",
        actions: '<button type="button">Save</button>',
      }),
    ).toBe(
      react(
        createElement(
          ReactFileResult,
          {
            ...props,
            state: "done" as const,
            actions: createElement("button", { type: "button" }, "Save"),
          },
          createElement("p", null, "Done"),
        ),
      ),
    );
    expect(await astro(FileResult, { name: "a.png", state: "working" })).toBe(
      react(createElement(ReactFileResult, { name: "a.png", state: "working" })),
    );
    expect(await astro(FileResult, { name: "report.pdf", icon: "pdf" })).toBe(
      react(createElement(ReactFileResult, { name: "report.pdf", icon: "pdf" })),
    );
    expect(await astro(FileResultList, { label: "Results" }, { default: "" })).toBe(
      react(createElement(ReactFileResultList, { label: "Results" })),
    );
  });

  it("Tooltip", async () => {
    expect(
      await astro(
        Tooltip,
        { id: "tip", text: "Hi", side: "bottom" },
        { default: '<button type="button">x</button>' },
      ),
    ).toBe(
      react(
        createElement(
          ReactTooltip,
          { id: "tip", text: "Hi", side: "bottom" } as never,
          createElement("button", { type: "button" }, "x"),
        ),
      ),
    );
  });

  it("Tabs", async () => {
    const tabs = [
      { id: "a", label: "Alpha" },
      { id: "b", label: "Beta" },
    ];
    const panelA = await container.renderToString(TabPanel, {
      props: { tabs: "t", id: "a", selected: true },
      slots: { default: "One" },
    });
    const panelB = await container.renderToString(TabPanel, {
      props: { tabs: "t", id: "b" },
      slots: { default: "Two" },
    });
    expect(await astro(Tabs, { id: "t", label: "Demo", tabs }, { default: panelA + panelB })).toBe(
      react(
        createElement(ReactTabs, {
          id: "t",
          label: "Demo",
          tabs: tabs.map((tab, i) => ({ ...tab, panel: i === 0 ? "One" : "Two" })),
        }),
      ),
    );
  });

  it("StatGrid", async () => {
    const items = [
      { id: "words", label: "Words", value: "1,234" },
      { label: "Reading time", value: "5 min 11 sec" },
    ];
    expect(await astro(StatGrid, { items })).toBe(react(createElement(ReactStatGrid, { items })));
  });

  it("MatchText", async () => {
    const props = {
      id: "m",
      label: "Test string",
      segments: [
        { text: "one " },
        { text: "two", match: 0 },
        { text: "three", match: 1 },
        { text: " <b>four</b>" },
      ],
    };
    expect(await astro(MatchText, props)).toBe(react(createElement(ReactMatchText, props)));
  });

  it("DataTable", async () => {
    const props = {
      id: "t",
      label: "Schedule",
      columns: ["Month", "Payment"],
      rows: [
        ["1", "<b>100.00</b>"],
        ["2", "& 99.50"],
      ],
    };
    expect(await astro(DataTable, props)).toBe(react(createElement(ReactDataTable, props)));
    const aligned = {
      ...props,
      columns: ["Row", "Name", "Amount"],
      align: ["start", "start", "end"] as const,
      rows: [["1", "Rent", "100.00"]],
    };
    expect(await astro(DataTable, aligned)).toBe(react(createElement(ReactDataTable, aligned)));
    // On a phone (ADR 0103): a stacked table names its roles and carries its column names.
    for (const phone of ["wrap", "stack"] as const) {
      const html = await astro(DataTable, { ...aligned, phone });
      expect(html).toBe(react(createElement(ReactDataTable, { ...aligned, phone })));
      expect(html).toContain(`data-phone="${phone}"`);
      expect(html.includes('role="columnheader"')).toBe(phone === "stack");
      expect(html.includes('data-column="Amount"')).toBe(phone === "stack");
    }
  });

  it("ClockFace", async () => {
    const props = { id: "c", label: "Tea", time: "4:59", note: "Ends at 16:05" };
    const button = '<button type="button">Pause</button>';
    const child = createElement("button", { type: "button" }, "Pause");
    expect(await astro(ClockFace, props, { default: button })).toBe(
      react(createElement(ReactClockFace, props, child)),
    );
    const ringing = { id: "c", label: "<b>Tea</b>", time: "0:00", tone: "ringing" as const };
    expect(await astro(ClockFace, ringing)).toBe(react(createElement(ReactClockFace, ringing)));
  });

  it("DiffView", async () => {
    const rows: DiffRow[] = [
      { kind: "same", text: "keep  this", oldLine: 1, newLine: 1 },
      { kind: "removed", text: "<b>gone</b>", oldLine: 2 },
      { kind: "added", text: "", newLine: 2 },
      { kind: "added", text: "  new & indented", newLine: 3 },
    ];
    const props = { id: "d", label: "Differences", rows };
    expect(await astro(DiffView, props)).toBe(react(createElement(ReactDiffView, props)));
  });

  it("ToolWorkspace", async () => {
    expect(
      await astro(
        ToolWorkspace,
        { id: "w", title: "Compress", description: "Shrink files" },
        {
          default: "<p>Body</p>",
          badge: "<span>Beta</span>",
          actions: '<button type="button">Go</button>',
          result: "<p>Done</p>",
        },
      ),
    ).toBe(
      react(
        createElement(
          ReactToolWorkspace,
          {
            id: "w",
            title: "Compress",
            description: "Shrink files",
            badge: createElement("span", null, "Beta"),
            actions: createElement("button", { type: "button" }, "Go"),
            result: createElement("p", null, "Done"),
          },
          createElement("p", null, "Body"),
        ),
      ),
    );
  });
});
