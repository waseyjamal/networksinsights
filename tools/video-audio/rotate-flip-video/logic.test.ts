import { expect, describe as group, it } from "vitest";
import {
  asRotation,
  canWriteAsMetadata,
  checkFile,
  choiceMatrix,
  containerFor,
  describe,
  isUnchanged,
  MESSAGES,
  outputName,
  type Probe,
  planFor,
  previewSize,
  ROTATIONS,
  transformFor,
  transformMatrix,
  turnedSize,
} from "./logic";

const probe = (container: Probe["container"]): Probe => ({
  container,
  durationSeconds: 2,
  width: 320,
  height: 240,
  rotation: 0,
  videoConfig: { codec: "avc1.42c00d" },
  hasAudio: true,
});

group("the turn", () => {
  it("is the same picture, for every rotation and flip, as Mediabunny's rotation and mirror", () => {
    for (const rotation of ROTATIONS) {
      for (const mirror of [false, true]) {
        for (const upsideDown of [false, true]) {
          const transform = transformFor(rotation, mirror, upsideDown);
          expect(transformMatrix(transform)).toEqual(choiceMatrix(rotation, mirror, upsideDown));
        }
      }
    }
  });

  it("turns a flip upside down into a half turn and a mirror, and both flips into a half turn", () => {
    expect(transformFor(0, false, true)).toEqual({ rotate: 180, flip: true });
    expect(transformFor(0, true, true)).toEqual({ rotate: 180, flip: false });
    expect(transformFor(270, false, true)).toEqual({ rotate: 90, flip: true });
    expect(isUnchanged(transformFor(0, false, false))).toBe(true);
    expect(isUnchanged(transformFor(180, true, true))).toBe(true);
  });

  it("turns a point clockwise on a screen, where y points down", () => {
    // The top of the picture, (0, -1), goes to the right, (1, 0), after a quarter turn right.
    const [a, b, c, d] = choiceMatrix(90, false, false);
    expect([a * 0 + b * -1 + 0, c * 0 + d * -1 + 0]).toEqual([1, 0]);
  });

  it("swaps width and height for a quarter turn", () => {
    expect(turnedSize(1920, 1080, 90)).toEqual({ width: 1080, height: 1920 });
    expect(turnedSize(1920, 1080, 180)).toEqual({ width: 1920, height: 1080 });
    expect(asRotation(-90)).toBe(270);
    expect(asRotation(450)).toBe(90);
  });
});

group("the plan", () => {
  const all = { decode: true, encode: ["avc", "vp9"] as ("avc" | "vp9")[] };

  it("writes a rotation of an MP4 or MOV as metadata, without re-encoding", () => {
    expect(planFor(probe("mp4"), all, { rotate: 90, flip: false }, false)).toEqual({
      kind: "metadata",
    });
    expect(canWriteAsMetadata("mov", { rotate: 180, flip: false })).toBe(true);
    // Even where the browser cannot decode or encode: nothing is decoded.
    expect(
      planFor(probe("mp4"), { decode: false, encode: [] }, { rotate: 270, flip: false }, false),
    ).toEqual({ kind: "metadata" });
  });

  it("re-encodes a mirror, a WebM or MKV, or when asked, in the container's codec", () => {
    expect(planFor(probe("mp4"), all, { rotate: 0, flip: true }, false)).toEqual({
      kind: "encode",
      codec: "avc",
    });
    expect(planFor(probe("webm"), all, { rotate: 90, flip: false }, false)).toEqual({
      kind: "encode",
      codec: "vp9",
    });
    expect(planFor(probe("mp4"), all, { rotate: 90, flip: false }, true)).toEqual({
      kind: "encode",
      codec: "avc",
    });
    expect(
      planFor(probe("mkv"), { decode: true, encode: ["vp9"] }, { rotate: 90, flip: false }, false),
    ).toEqual({ kind: "encode", codec: "vp9" });
  });

  it("says when the browser cannot re-encode, and when there is nothing to do", () => {
    expect(
      planFor(probe("webm"), { decode: true, encode: ["avc"] }, { rotate: 90, flip: false }, false),
    ).toEqual({ kind: "unavailable" });
    expect(
      planFor(probe("mp4"), { decode: false, encode: ["avc"] }, { rotate: 0, flip: true }, false),
    ).toEqual({ kind: "unavailable" });
    expect(planFor(probe("mp4"), all, { rotate: 0, flip: false }, true)).toEqual({
      kind: "unchanged",
    });
  });
});

group("files and names", () => {
  it("checks the file and reads the container", () => {
    expect(checkFile({ name: "a.MOV", type: "", size: 1 })).toBeNull();
    expect(checkFile({ name: "a.gif", type: "image/gif", size: 1 })).toBe(MESSAGES.notVideo);
    expect(containerFor("QuickTime File Format")).toBe("mov");
    expect(containerFor("WebM")).toBe("webm");
  });

  it("names the new file after what was done", () => {
    expect(describe(90, false, false)).toBe("rotated right");
    expect(describe(0, true, true)).toBe("mirrored, flipped");
    expect(outputName("holiday.MOV", "mov", 90, false, false)).toBe("holiday-rotated-right.mov");
    expect(outputName("clip.webm", "webm", 180, true, false)).toBe(
      "clip-rotated-180-mirrored.webm",
    );
    expect(outputName("x.mp4", "mp4", 0, false, true)).toBe("x-flipped.mp4");
  });

  it("keeps the preview small and never enlarges it", () => {
    expect(previewSize(1920, 1080)).toEqual({ width: 480, height: 270 });
    expect(previewSize(320, 240)).toEqual({ width: 320, height: 240 });
  });
});
