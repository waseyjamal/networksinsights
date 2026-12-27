import { describe, expect, it } from "vitest";
import { DEVICE_STORE_PREFIX, deviceStoreKey, KEEPS_WHAT, keptSentence } from "./keeps";
import { toolKeepsSchema } from "./manifest";

describe("keeps (ADR 0086)", () => {
  it("derives the one key a tool may use from its id, apart from the theme's", () => {
    expect(deviceStoreKey("online-notepad")).toBe("ni-tool-online-notepad");
    expect(deviceStoreKey("x").startsWith(DEVICE_STORE_PREFIX)).toBe(true);
    expect(deviceStoreKey("theme")).not.toBe("ni-theme");
  });

  it("names what is kept as the privacy page says it", () => {
    for (const what of ["your notes", "your saved wheels", "your dice presets"]) {
      expect(KEEPS_WHAT.test(what), what).toBe(true);
      expect(toolKeepsSchema.safeParse({ what }).success, what).toBe(true);
    }
    for (const what of ["notes", "Your notes", "your", "your Notes", "your notes.", "your <b>"]) {
      expect(toolKeepsSchema.safeParse({ what }).success, what).toBe(false);
    }
    expect(toolKeepsSchema.safeParse({ what: "your notes", key: "ni-theme" }).success).toBe(false);
  });

  it("writes the Quick fact as a sentence", () => {
    expect(keptSentence({ what: "your notes" })).toBe(
      "Your notes, in this browser only, until you delete them",
    );
    expect(keptSentence({ what: "your family tree" })).toBe(
      "Your family tree, in this browser only, until you delete it",
    );
  });
});
