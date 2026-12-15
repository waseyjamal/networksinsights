import { expect, type Page, test } from "@playwright/test";
import { MESSAGES } from "../../../tools/device-tests/gamepad-tester/logic";
import manifest from "../../../tools/device-tests/gamepad-tester/tool.config";
import { permissionsPolicy } from "../src/config/headers";
import { grantedPolicy } from "./device-capture";
import { edgeURL } from "./edge";
import { collectErrors } from "./helpers";
import {
  expectNoAxeViolations,
  expectQuickFacts,
  expectStructuredData,
  openTool,
  useTheme,
  watchViolations,
} from "./tool-page";

// Gamepad Tester against `wrangler dev` (the real headers, ADR 0085). The policy tests use the
// browser's own navigator.getGamepads(): Chromium refuses it on every page but this one. Playwright
// cannot attach a controller, so the other tests replace getGamepads() with a stand-in controller
// that the test moves; everything after getGamepads(), the page's own code, runs for real.

test.use({ baseURL: edgeURL });

const PATH = "/gamepad-tester/";
const workspace = (page: Page) => page.locator("#gamepad-tester-workspace");
const fact = (page: Page, id: string) =>
  page.locator(`#gamepad-tester-facts [data-stat="${id}"] dd`);
const stickFact = (page: Page, stick: string, id: string) =>
  page.locator(`[data-stick-facts="${stick}"] [data-stat="${id}"] dd`);

interface FakePad {
  id?: string;
  mapping?: string;
  pressed?: number[];
  values?: Record<number, number>;
  axes?: number[];
  rumble?: boolean;
  buttons?: number;
}

/** Puts a stand-in controller behind navigator.getGamepads(); window.setPad changes it. */
function standInController() {
  type State = {
    id: string;
    mapping: string;
    pressed: number[];
    values: Record<number, number>;
    axes: number[];
    rumble: boolean;
    buttons: number;
  };
  const win = window as unknown as {
    padState: State | null;
    rumbles: string[];
    setPad: (next: Partial<State> | null) => void;
  };
  win.padState = null;
  win.rumbles = [];
  let stamp = 0;
  win.setPad = (next) => {
    stamp += 1;
    win.padState =
      next === null
        ? null
        : {
            id: "Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)",
            mapping: "standard",
            pressed: [],
            values: {},
            axes: [0, 0, 0, 0],
            rumble: true,
            buttons: 17,
            ...win.padState,
            ...next,
          };
  };
  Object.defineProperty(Navigator.prototype, "getGamepads", {
    configurable: true,
    writable: true,
    value: () => {
      const state = win.padState;
      if (!state) return [null, null, null, null];
      const pad = {
        index: 0,
        id: state.id,
        mapping: state.mapping,
        connected: true,
        timestamp: stamp,
        axes: [...state.axes],
        buttons: Array.from({ length: state.buttons }, (_, index) => {
          const value = state.values[index] ?? (state.pressed.includes(index) ? 1 : 0);
          return { pressed: state.pressed.includes(index), touched: value > 0, value };
        }),
        vibrationActuator: state.rumble
          ? {
              playEffect: async (type: string) => {
                win.rumbles.push(type);
                return "complete";
              },
            }
          : null,
      };
      return [pad, null, null, null];
    },
  });
}

async function openWithController(page: Page) {
  await page.addInitScript(standInController);
  await openTool(page, PATH);
}

const setPad = (page: Page, pad: FakePad | null) =>
  page.evaluate(
    (next) => (window as unknown as { setPad: (p: unknown) => void }).setPad(next),
    pad,
  );

test("is allowed the gamepad, and only for this site", async ({ page }) => {
  const response = await page.request.get(PATH);
  expect(response.headers()["permissions-policy"]).toBe(grantedPolicy("gamepad"));
  expect(response.headers()["permissions-policy"]).toContain("microphone=()");
  const other = await page.request.get("/word-counter/");
  expect(other.headers()["permissions-policy"]).toBe(permissionsPolicy());
  expect(other.headers()["permissions-policy"]).toContain("gamepad=()");
});

test("Chromium lets this page read controllers and refuses every other page", async ({
  page,
  browserName,
}) => {
  test.skip(
    browserName !== "chromium",
    "Firefox does not read Permissions-Policy; Playwright's WebKit on Windows has no Gamepad API",
  );
  const read = () =>
    page.evaluate(() => {
      try {
        return `read ${Array.from(navigator.getGamepads()).length}`;
      } catch (error) {
        return (error as DOMException).name;
      }
    });
  await openTool(page, "/word-counter/");
  expect(await read()).toBe("SecurityError");
  await openTool(page, PATH);
  expect(await read()).toMatch(/^read \d+$/);
  await expect(workspace(page)).toHaveAttribute("data-state", "waiting");
});

test("waits for a button press, then shows every button, trigger and stick as it moves", async ({
  page,
}) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  await openWithController(page);
  await expect(workspace(page)).toHaveAttribute("data-state", "waiting");
  await expect(workspace(page)).toContainText("Press any button on your controller");

  await setPad(page, { pressed: [0] });
  await expect(workspace(page)).toHaveAttribute("data-state", "connected");
  await expect(fact(page, "name")).toHaveText("Wireless Controller");
  await expect(fact(page, "usb")).toHaveText("054c:09cc");
  await expect(fact(page, "layout")).toHaveText("Standard layout");
  await expect(fact(page, "buttons")).toHaveText("17");
  await expect(page.locator("#gamepad-tester-pressed")).toHaveText("Pressed now: A / Cross");
  await expect(page.locator('[data-button="0"] circle')).toHaveClass(/fill-brand/);

  // Let go: the button stays marked as tested, and its press was counted once.
  await setPad(page, { pressed: [] });
  await expect(page.locator("#gamepad-tester-pressed")).toHaveText("No button pressed");
  await expect(page.locator('[data-button="0"] circle')).toHaveClass(/fill-success-soft/);
  await expect(page.locator('[data-list-button="0"]')).toHaveText("A / Cross: up, pressed 1 time");
  // The page polls, as the Gamepad API requires: each press is held until it has been seen.
  await setPad(page, { pressed: [0] });
  await expect(page.locator("#gamepad-tester-pressed")).toHaveText("Pressed now: A / Cross");
  await setPad(page, { pressed: [] });
  await expect(page.locator('[data-list-button="0"]')).toHaveText("A / Cross: up, pressed 2 times");

  // A trigger half squeezed, and the left stick half way to the right.
  await setPad(page, { values: { 6: 0.5 }, axes: [0.5, 0, 0, 0] });
  await expect(page.locator('[data-button="6"] text')).toHaveText("LT 50%");
  await expect(stickFact(page, "left", "x")).toHaveText("0.50");
  await expect(stickFact(page, "left", "distance")).toHaveText("50%");
  // After the default 10% dead zone, half way reads (0.5 - 0.1) / 0.9 = 44%.
  await expect(stickFact(page, "left", "after")).toHaveText("44%");
  await page.locator("#gamepad-tester-deadzone").selectOption("0.5");
  await expect(stickFact(page, "left", "after")).toHaveText("0%");
  await expect(page.locator('[data-stick="left"] circle').nth(1)).toHaveAttribute("r", "15");
  await expect(page.locator('[data-stick="left"] circle').nth(2)).toHaveAttribute("cx", "150");

  await setPad(page, null);
  await expect(workspace(page)).toHaveAttribute("data-state", "waiting");
  expect(errors).toEqual([]);
  expect(await violations()).toEqual([]);
});

test("measures stick drift with the sticks let go", async ({ page }) => {
  await openWithController(page);
  await setPad(page, { pressed: [0] });
  await setPad(page, { pressed: [], axes: [0.12, 0, 0.01, -0.01] });
  await page.getByRole("button", { name: "Measure stick drift" }).click();
  await expect(page.locator("#gamepad-tester-measuring")).toBeVisible();
  // The stand-in keeps the same position; the page still reads it on every frame.
  await expect(page.locator('[data-drift="left"]')).toHaveAttribute("data-drifting", "yes", {
    timeout: 10_000,
  });
  await expect(page.locator('[data-drift="left"]')).toHaveText(
    "Left stick: Drift: with nothing touching it, it reached 12% from the centre. A dead zone of at least 12% hides it.",
  );
  await expect(page.locator('[data-drift="right"]')).toHaveAttribute("data-drifting", "no");
  await expect(page.locator('[data-drift="right"]')).toHaveText(
    "Right stick: No sign of drift: it stayed within 1% of the centre.",
  );
});

test("runs the rumble where the browser offers it, and hides it where not", async ({ page }) => {
  await openWithController(page);
  await setPad(page, { pressed: [0] });
  await expect(fact(page, "rumble")).toHaveText("Available");
  await page.getByRole("button", { name: "Test rumble" }).click();
  await expect(page.locator("#gamepad-tester-rumble-result")).toContainText("ran for one second");
  expect(await page.evaluate(() => (window as unknown as { rumbles: string[] }).rumbles)).toEqual([
    "dual-rumble",
  ]);
  await setPad(page, { rumble: false, pressed: [1] });
  await expect(fact(page, "rumble")).toHaveText("Not offered by this browser");
  await expect(page.getByRole("button", { name: "Test rumble" })).toHaveCount(0);
});

test("lists a controller the browser does not map, by number", async ({ page }) => {
  await openWithController(page);
  await setPad(page, {
    id: "054c-0ce6-Odd Pad",
    mapping: "",
    buttons: 20,
    axes: [0.25, -1, 0, 0, 0.5, 0],
    pressed: [18],
  });
  await expect(page.locator("#gamepad-tester-drawing")).toHaveCount(0);
  await expect(workspace(page)).toContainText("Shown as a list");
  await expect(fact(page, "name")).toHaveText("Odd Pad");
  await expect(fact(page, "layout")).toContainText("own layout");
  await expect(page.locator("#gamepad-tester-pressed")).toHaveText("Pressed now: Button 19");
  await expect(page.locator('[data-list-axis="4"]')).toHaveText("Axis 5: 0.50");
  await expect(page.getByRole("button", { name: "Measure stick drift" })).toHaveCount(0);
});

test("says so when the browser cannot read controllers", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, "getGamepads", {
      configurable: true,
      value: undefined,
    });
  });
  await openTool(page, PATH);
  await expect(workspace(page)).toHaveAttribute("data-state", "unsupported");
  await expect(page.locator("#gamepad-tester-problem")).toContainText(MESSAGES.notSupported);
});

for (const theme of ["light", "dark"] as const) {
  test(`axe finds no violations with a controller connected, ${theme} theme`, async ({ page }) => {
    await useTheme(page, theme);
    await openWithController(page);
    await setPad(page, { pressed: [0, 6], axes: [0.3, -0.2, 0, 0] });
    await expect(workspace(page)).toHaveAttribute("data-state", "connected");
    await expectNoAxeViolations(page);
  });
}

test("structured data and Quick facts are the manifest's", async ({ page }) => {
  await openTool(page, PATH);
  await expectStructuredData(page, manifest, PATH);
  await expectQuickFacts(page, manifest);
});
