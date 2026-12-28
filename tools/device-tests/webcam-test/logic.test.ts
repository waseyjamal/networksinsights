import { describe, expect, it } from "vitest";
import {
  addSample,
  aspectRatio,
  bestMode,
  cameraName,
  constraintsFor,
  FPS_WINDOW_MS,
  facingText,
  fpsText,
  framesPerSecond,
  MESSAGES,
  megapixels,
  mirrorsAtFirst,
  problemOf,
  resolutionName,
  resolutionText,
  snapshotName,
  statedFps,
} from "./logic";

describe("what went wrong", () => {
  it("names the cause from the browser's error", () => {
    expect(problemOf("NotAllowedError")).toBe("denied");
    expect(problemOf("SecurityError")).toBe("denied");
    expect(problemOf("NotFoundError")).toBe("notFound");
    expect(problemOf("OverconstrainedError")).toBe("notFound");
    expect(problemOf("NotReadableError")).toBe("busy");
    expect(problemOf("AbortError")).toBe("busy");
    expect(problemOf("TypeError")).toBe("failed");
    expect(problemOf("")).toBe("failed");
  });

  it("tells the visitor what to do about each one", () => {
    expect(MESSAGES.denied).toContain("address bar");
    expect(MESSAGES.busy).toContain("video call");
    expect(MESSAGES.notFound).toContain("connected");
  });
});

describe("asking for the camera", () => {
  it("asks for a size, no sound, and the chosen camera only when one is chosen", () => {
    expect(constraintsFor("best", "")).toEqual({
      audio: false,
      video: {
        width: { ideal: 3840 },
        height: { ideal: 2160 },
        facingMode: { ideal: "user" },
      },
    });
    expect(constraintsFor("720p", "abc")).toEqual({
      audio: false,
      video: { width: { ideal: 1280 }, height: { ideal: 720 }, deviceId: { exact: "abc" } },
    });
  });
});

it("mirrors every camera but the one that faces away", () => {
  expect(mirrorsAtFirst("user")).toBe(true);
  expect(mirrorsAtFirst(undefined)).toBe(true);
  expect(mirrorsAtFirst("environment")).toBe(false);
});

describe("the picture's facts", () => {
  it("names the aspect ratio, allowing the sizes cameras round to", () => {
    expect(aspectRatio(1920, 1080)).toBe("16:9");
    expect(aspectRatio(640, 480)).toBe("4:3");
    expect(aspectRatio(1280, 800)).toBe("16:10");
    expect(aspectRatio(1080, 1920)).toBe("9:16");
    expect(aspectRatio(854, 480)).toBe("16:9");
    expect(aspectRatio(720, 720)).toBe("1:1");
    expect(aspectRatio(2560, 1080)).toBe("21:9");
    expect(aspectRatio(1000, 300)).toBe("10:3");
    expect(aspectRatio(1001, 307)).toBe("3.26:1");
    expect(aspectRatio(0, 480)).toBe("");
  });

  it("gives megapixels to one decimal", () => {
    expect(megapixels(1920, 1080)).toBe("2.1 MP");
    expect(megapixels(1280, 720)).toBe("0.9 MP");
    expect(megapixels(3840, 2160)).toBe("8.3 MP");
  });

  it("names the size from its shorter side, so a portrait picture is named the same", () => {
    expect(resolutionName(3840, 2160)).toBe("4K (2160p)");
    expect(resolutionName(2560, 1440)).toBe("1440p");
    expect(resolutionName(1920, 1080)).toBe("Full HD (1080p)");
    expect(resolutionName(1080, 1920)).toBe("Full HD (1080p)");
    expect(resolutionName(1280, 720)).toBe("HD (720p)");
    expect(resolutionName(640, 480)).toBe("480p");
    expect(resolutionText(1280, 720)).toBe("1280 × 720, HD (720p)");
    expect(resolutionText(0, 0)).toBe("Waiting for the first picture");
  });

  it("states the camera's own figures, and its largest mode where the browser says", () => {
    expect(statedFps(30)).toBe("30 fps");
    expect(statedFps(29.97)).toBe("30.0 fps");
    expect(statedFps(15.5)).toBe("15.5 fps");
    expect(statedFps(null)).toBe("");
    expect(statedFps(0)).toBe("");
    expect(bestMode({ width: 1920, height: 1080, frameRate: 30 })).toBe(
      "1920 × 1080 at up to 30 fps",
    );
    expect(bestMode({ width: 1280, height: 720 })).toBe("1280 × 720");
    expect(bestMode({ width: null, height: 1080 })).toBe("");
  });

  it("says which way the camera faces, or nothing", () => {
    expect(facingText("user")).toBe("Front (facing you)");
    expect(facingText("environment")).toBe("Back");
    expect(facingText("left")).toBe("Side (left)");
    expect(facingText("")).toBe("");
  });

  it("names a camera the browser gives no name", () => {
    expect(cameraName("HD Webcam (046d:0825)", 0)).toBe("HD Webcam (046d:0825)");
    expect(cameraName("  ", 1)).toBe("Camera 2");
  });
});

describe("the measured frame rate", () => {
  const run = (fps: number, seconds: number, start = 1000) => {
    let samples: ReturnType<typeof addSample> = [];
    const step = 1000 / fps;
    for (let frame = 0; frame * step <= seconds * 1000; frame++) {
      samples = addSample(samples, { time: start + frame * step, frames: frame });
    }
    return samples;
  };

  it("counts the frames the browser showed over the last two seconds", () => {
    expect(framesPerSecond(run(30, 5))).toBeCloseTo(30, 5);
    expect(framesPerSecond(run(15, 3))).toBeCloseTo(15, 5);
    const window = run(30, 5);
    expect((window.at(-1)?.time ?? 0) - (window[0]?.time ?? 0)).toBeLessThanOrEqual(FPS_WINDOW_MS);
  });

  it("counts frames, not readings, so missed callbacks do not lower the rate", () => {
    const samples = [
      { time: 0, frames: 0 },
      { time: 1000, frames: 60 },
    ];
    expect(framesPerSecond(samples)).toBe(60);
  });

  it("waits for half a second of readings before it shows a number", () => {
    expect(framesPerSecond([])).toBe(null);
    expect(framesPerSecond(run(30, 0.4))).toBe(null);
    expect(fpsText(null)).toBe("Measuring…");
    expect(fpsText(29.94)).toBe("29.9 fps");
  });
});

describe("the snapshot", () => {
  it("is named by the visitor's local date and time", () => {
    expect(snapshotName(new Date(2026, 11, 12, 9, 5, 3))).toBe("webcam-2026-12-12-090503.png");
  });
});
