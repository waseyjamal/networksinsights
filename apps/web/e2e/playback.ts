import { readFileSync } from "node:fs";
import { expect, type Page } from "@playwright/test";

// Looks at and listens to a finished video as a visitor's player would: the file is opened in an
// empty page of the same browser (no code of the site, no CSP), its pictures are drawn at given
// times and its sound is decoded. So a spec can check that subtitles, crops and cuts are really
// there, at the right moment. A browser whose player cannot open the file gives null, and the spec
// then checks only the file's header (playwright's Firefox and WebKit builds differ in codecs).

export interface Picture {
  width: number;
  height: number;
  /** The mean red, green and blue of a part of the picture, given in shares from 0 to 1. */
  mean(x: number, y: number, width: number, height: number): [number, number, number];
  /** The share of pixels in that part for which `test` holds. */
  share(
    x: number,
    y: number,
    width: number,
    height: number,
    test: (red: number, green: number, blue: number) => boolean,
  ): number;
}

function pictureOf(width: number, height: number, base64: string): Picture {
  const bytes = Buffer.from(base64, "base64");
  function* pixels(x: number, y: number, w: number, h: number) {
    const [left, right] = [Math.floor(x * width), Math.ceil((x + w) * width)];
    const [top, bottom] = [Math.floor(y * height), Math.ceil((y + h) * height)];
    for (let row = top; row < Math.min(bottom, height); row++)
      for (let column = left; column < Math.min(right, width); column++) {
        const at = (row * width + column) * 4;
        yield [bytes[at] ?? 0, bytes[at + 1] ?? 0, bytes[at + 2] ?? 0] as const;
      }
  }
  return {
    width,
    height,
    mean(...part) {
      const sum = [0, 0, 0];
      let count = 0;
      for (const pixel of pixels(...part)) {
        pixel.forEach((value, i) => {
          sum[i] = (sum[i] ?? 0) + value;
        });
        count++;
      }
      return sum.map((value) => value / count) as [number, number, number];
    },
    share(x, y, w, h, test) {
      let hit = 0;
      let count = 0;
      for (const [red, green, blue] of pixels(x, y, w, h)) {
        if (test(red, green, blue)) hit++;
        count++;
      }
      return hit / count;
    },
  };
}

/** The pictures of a video at these times, at half its size at most 640 wide, or null. */
export async function picturesAt(
  page: Page,
  file: Buffer,
  mime: string,
  times: number[],
): Promise<Picture[] | null> {
  const blank = await page.context().newPage();
  try {
    const found = await blank.evaluate(
      async ({ base64, mime, times }) => {
        const bytes = Uint8Array.from(atob(base64), (letter) => letter.charCodeAt(0));
        const video = document.createElement("video");
        video.muted = true;
        video.preload = "auto";
        document.body.append(video);
        const until = (name: string) =>
          new Promise<boolean>((resolve) => {
            const timer = setTimeout(() => resolve(false), 20_000);
            const end = (ok: boolean) => () => {
              clearTimeout(timer);
              resolve(ok);
            };
            video.addEventListener(name, end(true), { once: true });
            video.addEventListener("error", end(false), { once: true });
          });
        const opened = until("loadeddata");
        video.src = URL.createObjectURL(new Blob([bytes], { type: mime }));
        if (!(await opened)) return null;
        const scale = Math.min(1, 640 / video.videoWidth);
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(video.videoWidth * scale);
        canvas.height = Math.round(video.videoHeight * scale);
        const context = canvas.getContext("2d", { willReadFrequently: true });
        if (!context) return null;
        const out: { width: number; height: number; data: string }[] = [];
        for (const time of times) {
          const seeked = until("seeked");
          video.currentTime = time;
          if (!(await seeked)) return null;
          // Two frames of the page, so the picture of the new time is the one drawn.
          await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
          context.drawImage(video, 0, 0, canvas.width, canvas.height);
          const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
          let text = "";
          for (let at = 0; at < data.length; at += 32_768)
            text += String.fromCharCode(...data.subarray(at, at + 32_768));
          out.push({ width: canvas.width, height: canvas.height, data: btoa(text) });
        }
        return out;
      },
      { base64: file.toString("base64"), mime, times },
    );
    return found?.map(({ width, height, data }) => pictureOf(width, height, data)) ?? null;
  } finally {
    await blank.close();
  }
}

/** The stretches of a file's sound louder than 0.05, in seconds, or null if it cannot be decoded. */
export async function soundsIn(page: Page, file: Buffer): Promise<[number, number][] | null> {
  const blank = await page.context().newPage();
  try {
    return await blank.evaluate(async (base64) => {
      const bytes = Uint8Array.from(atob(base64), (letter) => letter.charCodeAt(0));
      let sound: AudioBuffer;
      try {
        sound = await new OfflineAudioContext(1, 1, 48_000).decodeAudioData(bytes.buffer);
      } catch {
        return null;
      }
      const samples = sound.getChannelData(0);
      const window = sound.sampleRate / 100;
      const out: [number, number][] = [];
      for (let at = 0; at < samples.length; at += window) {
        const loud = samples.subarray(at, at + window).some((value) => Math.abs(value) > 0.05);
        const last = out.at(-1);
        const time = at / sound.sampleRate;
        if (!loud) continue;
        if (last && time - last[1] < 0.03) last[1] = time + 0.01;
        else out.push([time, time + 0.01]);
      }
      return out;
    }, file.toString("base64"));
  } finally {
    await blank.close();
  }
}

/**
 * The time a picture of the timeline clips shows. Their upper half holds a white bar that grows
 * from the left, over the whole width in 10 seconds, so the time is a position: browsers shift
 * colours by a few percent, and that must not read as lateness. `y` and `height` say where in the
 * picture to look; `left` and `width` which part of the clip's width the picture shows.
 */
export const barTime = (picture: Picture, y: number, height: number, left = 0, width = 1) =>
  10 * (left + width * picture.share(0, y, 1, height, (r, g, b) => r + g + b > 384));

/** What a canvas on the page shows, in full size. */
export async function canvasPicture(page: Page, selector: string): Promise<Picture> {
  const { width, height, data } = await page.locator(selector).evaluate((node) => {
    const canvas = node as HTMLCanvasElement;
    const pixels = canvas.getContext("2d")?.getImageData(0, 0, canvas.width, canvas.height).data;
    let text = "";
    for (let at = 0; at < (pixels?.length ?? 0); at += 32_768)
      text += String.fromCharCode(...(pixels?.subarray(at, at + 32_768) ?? []));
    return { width: canvas.width, height: canvas.height, data: btoa(text) };
  });
  return pictureOf(width, height, data);
}

/** Presses Download and gives the saved file's bytes. */
export async function downloaded(page: Page, name: string, timeout = 200_000): Promise<Buffer> {
  const button = page.getByRole("button", { name: `Download ${name}` });
  await expect(button).toBeVisible({ timeout });
  const [saved] = await Promise.all([page.waitForEvent("download"), button.click()]);
  expect(saved.suggestedFilename()).toBe(name);
  return readFileSync((await saved.path()) ?? "");
}
