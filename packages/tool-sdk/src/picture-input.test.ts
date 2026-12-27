import { describe, expect, it } from "vitest";
import {
  baseName,
  checkPicture,
  fewEnoughPixels,
  formatBytes,
  MAX_PICTURE_BYTES,
  PICTURE_MESSAGES,
  pictureInputOf,
  shrinkPixels,
} from "./picture-input";

describe("a picture from the visitor", () => {
  it("is known by its media type, or by its name when the browser gave none", () => {
    expect(pictureInputOf({ name: "a.bin", type: "image/png" })).toBe("image/png");
    expect(pictureInputOf({ name: "a.JPEG", type: "" })).toBe("image/jpeg");
    expect(pictureInputOf({ name: "a.webp", type: "" })).toBe("image/webp");
    expect(pictureInputOf({ name: "a.png", type: "text/html" })).toBeNull();
    expect(pictureInputOf({ name: "png", type: "" })).toBeNull();
  });

  it("is refused before it is read when it is no picture or too large", () => {
    const file = { name: "a.png", type: "image/png", size: MAX_PICTURE_BYTES };
    expect(checkPicture(file)).toBeNull();
    expect(checkPicture({ ...file, size: MAX_PICTURE_BYTES + 1 })).toBe(
      "This file is larger than 50 MB.",
    );
    expect(checkPicture({ ...file, type: "image/svg+xml" })).toBe(PICTURE_MESSAGES.notAPicture);
  });

  it("may have 50 million pixels and no more", () => {
    expect(fewEnoughPixels(10_000, 5000)).toBe(true);
    expect(fewEnoughPixels(10_000, 5001)).toBe(false);
    expect(fewEnoughPixels(0, 10)).toBe(false);
  });

  it("has a size and a name to show", () => {
    expect([1, 980, 2048, 626_688, 2_516_582].map(formatBytes)).toEqual([
      "1 byte",
      "980 bytes",
      "2.0 KB",
      "612 KB",
      "2.4 MB",
    ]);
    expect(baseName("My photo.v2.jpg")).toBe("My photo.v2");
    expect(baseName(".jpg")).toBe("picture");
  });
});

describe("making a picture smaller", () => {
  const grey = (...values: number[]) => values.flatMap((value) => [value, value, value, 255]);

  it("gives every pixel the mean of what it covers", () => {
    expect([...shrinkPixels(grey(0, 100, 200, 40), 4, 1, 2, 1)]).toEqual(grey(50, 120));
    // Three pixels in two: each covers one and a half.
    expect([...shrinkPixels(grey(0, 90, 180), 3, 1, 2, 1)]).toEqual(grey(30, 150));
  });

  it("does not let see-through pixels colour the others", () => {
    const pixels = [200, 0, 0, 255, 0, 255, 0, 0];
    expect([...shrinkPixels(pixels, 2, 1, 1, 1)]).toEqual([200, 0, 0, 128]);
  });

  it("can also make one larger, without inventing colours", () => {
    expect([...shrinkPixels(grey(10, 20), 2, 1, 4, 1)]).toEqual(grey(10, 10, 20, 20));
  });
});
