import { describe, expect, it } from "vitest";
import { MICROPHONE_MESSAGES, microphoneProblem } from "./microphone";

describe("a microphone that does not start", () => {
  it("has words for every error a browser gives", () => {
    const cases = {
      NotAllowedError: "denied",
      SecurityError: "denied",
      NotFoundError: "notFound",
      OverconstrainedError: "notFound",
      NotReadableError: "busy",
      AbortError: "busy",
      TypeError: "failed",
    } as const;
    for (const [name, problem] of Object.entries(cases)) {
      expect(microphoneProblem(name), name).toBe(problem);
      expect(MICROPHONE_MESSAGES[problem].length).toBeGreaterThan(40);
    }
  });
});
