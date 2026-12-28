import { expect, type Page, test } from "@playwright/test";
import { edgeURL } from "./edge";
import { openTool } from "./tool-page";

// Chrome on a phone opens a JPEG of more than about 34 megapixels at a fraction of its size and says
// nothing, so a tool gave back a smaller picture and called it the photo's size (ADR 0103). No
// browser here does that, so the test makes this one do it: the page, and the script of its worker,
// open every picture at three quarters of its width and height, as the phone did.

test.use({ baseURL: edgeURL });
test.setTimeout(60_000);

const SMALLER = `{
  const open = globalThis.createImageBitmap.bind(globalThis);
  globalThis.createImageBitmap = async (picture, ...rest) => {
    const whole = await open(picture, ...rest);
    return open(whole, { resizeWidth: whole.width * 0.75, resizeHeight: whole.height * 0.75 });
  };
}`;

/** A photo of 800 by 600 pixels, or as large as asked, made by the browser itself. */
async function photo(page: Page, width = 800, height = 600) {
  const base64 = await page.evaluate(
    ([w, h]) => {
      const canvas = document.createElement("canvas");
      canvas.width = w ?? 1;
      canvas.height = h ?? 1;
      const context = canvas.getContext("2d");
      if (context) {
        context.fillStyle = "#336699";
        context.fillRect(0, 0, canvas.width, canvas.height);
      }
      return canvas.toDataURL("image/jpeg", 0.8).split(",")[1] ?? "";
    },
    [width, height],
  );
  return { name: "photo.jpg", mimeType: "image/jpeg", buffer: Buffer.from(base64, "base64") };
}

const NOTE =
  "This photo is 800 × 600 pixels, but your browser opened it at only 600 × 450, so the result is made from that smaller picture. A computer usually opens it whole.";

async function openSmaller(page: Page, path: string) {
  await page.addInitScript(`${SMALLER}
  for (const [side, whole] of [["naturalWidth", 0.75], ["naturalHeight", 0.75]]) {
    const own = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, side);
    Object.defineProperty(HTMLImageElement.prototype, side, {
      get() { return own.get.call(this) * whole; },
    });
  }`);
  await page.route(/\/_astro\/worker-[^/]+\.js$/, async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, body: `${SMALLER}\n${await response.text()}` });
  });
  await openTool(page, path);
}

// The page, its file input, what shows once the picture is there, and a button to press before that.
for (const [path, input, ready, press] of [
  ["/image-converter/", "#image-converter-files", ".ni-fileresult[data-state=done]", undefined],
  ["/compress-image/", "#compress-image-files", ".ni-fileresult[data-state=done]", undefined],
  ["/crop-image/", "#crop-image-file", "#crop-image-original", undefined],
  [
    "/add-watermark-to-image/",
    "#watermark-file",
    ".ni-fileresult[data-state=done]",
    "Add watermark",
  ],
  ["/image-grid-splitter/", "#image-grid-splitter-file", "#image-grid-splitter-source", undefined],
  ["/screenshot-beautifier/", "#screenshot-file", "canvas", undefined],
] as const) {
  test(`${path} says when the browser opened a photo smaller, and only then`, async ({ page }) => {
    // The tools with a worker need OffscreenCanvas, which Playwright's WebKit on Windows lacks.
    await openSmaller(page, path);
    test.skip(
      ["/image-converter/", "/compress-image/", "/add-watermark-to-image/"].includes(path) &&
        (await page.evaluate(() => typeof OffscreenCanvas === "undefined")),
      "no OffscreenCanvas in this browser",
    );
    await page.locator(input).setInputFiles(await photo(page));
    if (press) await page.getByRole("button", { name: press }).click();
    await expect(page.getByText(NOTE)).toBeVisible({ timeout: 30_000 });

    // The same photo in a browser that opens it whole.
    await page.unroute(/\/_astro\/worker-[^/]+\.js$/);
    const whole = await page.context().newPage();
    await openTool(whole, path);
    await whole.locator(input).setInputFiles(await photo(whole));
    if (press) await whole.getByRole("button", { name: press }).click();
    await expect(whole.locator(ready)).toBeVisible({ timeout: 30_000 });
    await expect(whole.getByText("your browser opened it at only")).toHaveCount(0);
  });
}

test("/blur-censor-image/ names the photo's own size when it was opened smaller", async ({
  page,
}) => {
  await openSmaller(page, "/blur-censor-image/");
  // 20 megapixels in the file, 11 as opened: the tool itself had nothing to scale down.
  await page.locator("#blur-censor-image-file").setInputFiles(await photo(page, 5200, 3900));
  await expect(page.getByText("This picture is 5,200 × 3,900 pixels")).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByText("scaled down to 3,900 × 2,925 pixels")).toBeVisible();
});
