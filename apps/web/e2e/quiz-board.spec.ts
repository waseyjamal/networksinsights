import { expect, type Page, test } from "@playwright/test";
import manifest from "../../../tools/generators/quiz-board/tool.config";
import { grantedPolicy } from "./device-capture";
import { edgeURL } from "./edge";
import { collectErrors } from "./helpers";
import {
  expectNoAxeViolations,
  expectQuickFacts,
  expectStructuredData,
  openTool,
  useTheme,
  waitForHydration,
  watchViolations,
} from "./tool-page";

// Quiz Board against `wrangler dev` (real CSP and headers): questions are written or loaded, the first
// buzzer wins, points are given, and the second window never holds an answer before it is shown.

test.use({ baseURL: edgeURL });

const PATH = "/quiz-board/";
const KEY = "ni-tool-quiz-board";
const at = (page: Page, part: string) => page.locator(`#quiz-board-${part}`);
const press = (page: Page, name: string | RegExp) =>
  page.getByRole("button", { name, exact: true }).first().click();
const tile = (page: Page, place: number) => page.locator(`[data-place="${place}"]`).first();

async function playExample(page: Page) {
  await openTool(page, PATH);
  await press(page, "Try the example");
  await at(page, "play").click();
}

test("writes questions on the board, keeps them, and deletes them", async ({ page }) => {
  const errors = collectErrors(page);
  const violations = await watchViolations(page);
  await openTool(page, PATH);
  await expect(at(page, "play")).toBeDisabled();
  await tile(page, 6).click();
  await at(page, "category").fill("Rivers");
  await at(page, "clue").fill("Which river flows through Paris?");
  await at(page, "clue-answer").fill("The Seine");
  await at(page, "next").click();
  await expect(at(page, "clue")).toHaveValue("");
  await expect(at(page, "count")).toHaveText("1 of 25 questions written");
  await expect(at(page, "work-status")).toHaveAttribute("data-status", "kept");
  await page.reload();
  await waitForHydration(page);
  await tile(page, 6).click();
  await expect(at(page, "clue")).toHaveValue("Which river flows through Paris?");
  await at(page, "work-delete").click();
  await at(page, "work-delete").click();
  await expect(at(page, "clue")).toHaveValue("");
  expect(await page.evaluate((key) => window.localStorage.getItem(key), KEY)).toBeNull();
  expect(errors).toEqual([]);
  expect(await violations()).toEqual([]);
});

test("the first buzzer wins, a wrong answer lets the others try, a right one pays", async ({
  page,
}) => {
  await playExample(page);
  await tile(page, 1).click();
  await expect(at(page, "question")).toHaveText("What is the capital of Japan?");
  // Closed until the host opens them.
  await page.keyboard.press("a");
  await expect(at(page, "state")).toHaveText("");
  await press(page, "Open the buzzers");
  await page.keyboard.press("l");
  await page.keyboard.press("a");
  await expect(at(page, "state")).toHaveText("Team 2 buzzed first");
  await press(page, "Wrong");
  await page.keyboard.press("l");
  await expect(at(page, "state")).not.toContainText("buzzed");
  await expect(page.locator("main")).not.toContainText("Tokyo");
  // On a touch screen the team's own place is the buzzer.
  await page.locator('[data-buzzer="0"]').click();
  await expect(at(page, "state")).toHaveText("Team 1 buzzed first");
  await press(page, "Right, +200");
  await expect(at(page, "answer")).toHaveText("Tokyo");
  await expect(at(page, "score-0")).toHaveText("200");
  await press(page, "Back to the board");
  await expect(at(page, "count")).toHaveText("14 of 15 questions left");
  await expect(tile(page, 1)).toHaveCount(0);
});

test("the time for a question runs out", async ({ page }) => {
  await page.clock.install({ time: new Date("2027-01-05T10:00:00Z") });
  await page.goto(PATH, { waitUntil: "domcontentloaded" });
  await waitForHydration(page);
  // From here on time moves only when the test says so.
  await page.clock.pauseAt(new Date("2027-01-05T10:01:00Z"));
  await press(page, "Try the example");
  await at(page, "play").click();
  await tile(page, 0).click();
  await press(page, "Open the buzzers");
  await page.clock.runFor(5000);
  await expect(at(page, "state")).toHaveText("10");
  await page.clock.runFor(10_100);
  await expect(at(page, "state")).toHaveText("Time is up");
  await page.keyboard.press("a");
  await expect(at(page, "state")).toHaveText("Time is up");
});

test("the second window shows the quiz, buzzes, and has no answer before its time", async ({
  page,
}) => {
  await playExample(page);
  const [second] = await Promise.all([
    page.waitForEvent("popup"),
    press(page, "Second window for a projector"),
  ]);
  await expect(second.locator("#quiz-board-tiles-big")).toContainText("Capitals");
  // Every message the second window gets from here on.
  await second.evaluate(() => {
    const seen: string[] = [];
    (window as unknown as { __seen: string[] }).__seen = seen;
    const channel = new BroadcastChannel("ni-screen-quiz-board-1");
    channel.onmessage = ({ data }) => seen.push(JSON.stringify(data));
  });
  const seen = () => second.evaluate(() => (window as unknown as { __seen: string[] }).__seen);
  await tile(page, 0).click();
  await expect(second.locator("#quiz-board-question-big")).toHaveText(
    "What is the capital of France?",
  );
  await expect(at(page, "private")).toContainText("Paris");
  await press(page, "Open the buzzers");
  await expect.poll(async () => (await seen()).join()).toContain('"open":true');
  expect((await seen()).join()).not.toContain("Paris");
  await expect(second.locator("#quiz-board-stage")).not.toContainText("Paris");
  await second.keyboard.press("a");
  await expect(second.locator("#quiz-board-state-big")).toHaveText("Team 1 buzzed first");
  await press(page, "Right, +100");
  await expect(second.locator("#quiz-board-answer-big")).toHaveText("Paris");
  await expectNoAxeViolations(second);
});

test("plays the last question with bets and names the winner", async ({ page }) => {
  await playExample(page);
  await press(page, "The last question");
  await expect(at(page, "question")).toHaveText("Place your bets");
  await at(page, "bet-0").fill("300");
  await at(page, "bet-1").fill("900");
  await expect(page.getByText("The most is 500; that counts.")).toBeVisible();
  await press(page, "Show the question");
  await at(page, "final-0").selectOption("false");
  await at(page, "final-1").selectOption("true");
  await press(page, "Show the answer");
  await press(page, "Pay the bets and finish");
  await expect(at(page, "end")).toContainText("Team 2 wins");
  await expect(at(page, "end")).toContainText("2. Team 1: -300");
  await press(page, "Play again from the start");
  await expect(at(page, "score-1")).toHaveText("0");
});

test("loads questions from a CSV file and says what was left out", async ({ page }) => {
  await openTool(page, PATH);
  await at(page, "load").locator("summary").click();
  const rows = [
    "Category,Points,Question,Answer",
    'Rivers,10,"Cairo, which river?",The Nile',
    "Rivers,20,Paris?,The Seine",
    "नदियाँ,10,वाराणसी?,",
  ];
  await at(page, "list-file").setInputFiles({
    name: "quiz.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(rows.join("\n")),
  });
  await expect(at(page, "list-source")).toContainText("3 rows");
  await at(page, "take").click();
  await expect(at(page, "loaded")).toContainText("3 questions are on the board");
  await expect(at(page, "loaded")).toContainText("1 question came without an answer.");
  await expect(at(page, "clue")).toHaveValue("Cairo, which river?");
  await expect(at(page, "tiles")).toContainText("नदियाँ");
});

test("may keep the screen on, and fits a phone on the big screen", async ({ page, request }) => {
  const policy = (await request.get(PATH)).headers()["permissions-policy"];
  expect(policy).toBe(grantedPolicy("screen-wake-lock"));
  await page.setViewportSize({ width: 360, height: 640 });
  await page.addInitScript(() => {
    Object.defineProperty(Element.prototype, "requestFullscreen", { value: undefined });
  });
  await playExample(page);
  await at(page, "stage-toggle").click();
  await tile(page, 9).click();
  await press(page, "Open the buzzers");
  const stage = at(page, "stage");
  await expect(stage).toHaveAttribute("data-filled", "true");
  expect(await stage.evaluate((box) => box.scrollWidth - box.clientWidth)).toBe(0);
  await expect(page.locator('[data-buzzer="1"]')).toBeInViewport();
  await page.keyboard.press("Escape");
  await expect(at(page, "stage-toggle")).toBeFocused();
});

for (const theme of ["light", "dark"] as const) {
  test(`axe finds no violations while writing and playing, ${theme} theme`, async ({ page }) => {
    await useTheme(page, theme);
    await openTool(page, PATH);
    await press(page, "Try the example");
    await at(page, "teams").locator("summary").click();
    await at(page, "setup").locator("summary").click();
    await expectNoAxeViolations(page);
    await at(page, "play").click();
    await tile(page, 0).click();
    await press(page, "Open the buzzers");
    await page.keyboard.press("a");
    await press(page, "Right, +100");
    await expectNoAxeViolations(page);
  });
}

test("structured data and Quick facts are the manifest's", async ({ page }) => {
  await openTool(page, PATH);
  await expectStructuredData(page, manifest, PATH);
  await expectQuickFacts(page, manifest);
});
