import { describe, expect, it } from "vitest";
import { CAMERA_MESSAGES, cameraProblem } from "./camera";

describe("the words for a camera that fails", () => {
  it("follow the name of the browser's error", () => {
    expect(cameraProblem("NotAllowedError")).toBe("denied");
    expect(cameraProblem("SecurityError")).toBe("denied");
    expect(cameraProblem("NotFoundError")).toBe("notFound");
    expect(cameraProblem("OverconstrainedError")).toBe("notFound");
    expect(cameraProblem("NotReadableError")).toBe("busy");
    expect(cameraProblem("AbortError")).toBe("busy");
    expect(cameraProblem("")).toBe("failed");
  });

  it("say what to do", () => {
    for (const words of Object.values(CAMERA_MESSAGES)) expect(words.length).toBeGreaterThan(40);
  });
});
