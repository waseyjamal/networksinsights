import { firstChoice } from "@networksinsights/tool-sdk/label-sheets";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { LabelSheetFields } from "./LabelSheetFields";

const markup = (id: string) =>
  renderToStaticMarkup(
    createElement(LabelSheetFields, {
      id: "labels",
      value: { ...firstChoice(), id },
      onChange: () => {},
    }),
  );

it("offers every sheet, and boxes to type in only for another one", () => {
  const listed = markup("a4-21");
  expect(listed.match(/<option /g)).toHaveLength(16);
  expect(listed).not.toContain('id="labels-columns"');
  const custom = markup("custom");
  for (const field of ["paper", "columns", "rows", "width", "height", "left", "top", "pitchx"])
    expect(custom).toContain(`id="labels-${field}"`);
});
