import type { LaunchOptions } from "@playwright/test";
import { permissionsPolicy } from "../src/config/headers";

// Fake capture devices for the specs of the tools that use the camera, the microphone or the screen
// (ADR 0079): Chromium's and Firefox's own test devices, so the real code paths run with no
// hardware and no permission prompt. Each spec sets them with `test.use({ launchOptions })`, so no
// other spec runs with them. WebKit has no such switch; its specs say what they check instead.

export const fakeCaptureLaunch: Record<string, LaunchOptions> = {
  chromium: {
    args: [
      // A moving test pattern as the camera and the screen, a tone as the microphone.
      "--use-fake-device-for-media-stream",
      // Answer every camera, microphone and screen prompt with yes, and pick a screen.
      "--use-fake-ui-for-media-stream",
      "--auto-select-desktop-capture-source=Entire screen",
    ],
  },
  firefox: {
    firefoxUserPrefs: {
      "media.navigator.streams.fake": true,
      "media.navigator.permission.disabled": true,
    },
  },
  webkit: {},
};

/** The Permissions-Policy a page granted these features must be served with. */
export const grantedPolicy = (...features: string[]) => permissionsPolicy(features);
