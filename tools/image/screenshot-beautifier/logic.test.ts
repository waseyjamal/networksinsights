import { FIRST_CHOICE, MOST_PIXELS } from "@networksinsights/tool-sdk/backdrop";
import { describe, expect, it } from "vitest";
import { outputName, planFor } from "./logic";

describe("the size of the result", () => {
  it("keeps every pixel of the screenshot and adds the edge", () => {
    const plan = planFor({ width: 1000, height: 1000 }, FIRST_CHOICE);
    expect(plan).toMatchObject({ scale: 1, width: 1160, height: 1196 });
  });

  it("is the screenshot itself with nothing around it", () => {
    const plan = planFor(
      { width: 1366, height: 768 },
      { ...FIRST_CHOICE, padding: "none", window: "none" },
    );
    expect(plan).toMatchObject({ scale: 1, width: 1366, height: 768 });
  });

  it("is made smaller only when no browser could save it", () => {
    const plan = planFor({ width: 6000, height: 5000 }, FIRST_CHOICE);
    expect(plan.scale).toBeLessThan(1);
    expect(plan.width * plan.height).toBeLessThanOrEqual(MOST_PIXELS);
    expect(plan.width / plan.height).toBeCloseTo(plan.layout.width / plan.layout.height, 2);
  });
});

it("names the file after the screenshot", () => {
  expect(outputName("Screenshot 12.png", "jpg")).toBe("Screenshot 12-framed.jpg");
  expect(outputName("shot.webp", "png")).toBe("shot-framed.png");
});
