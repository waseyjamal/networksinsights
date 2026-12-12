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

/**
 * Stands in for the screen with a moving canvas: getDisplayMedia answers with the canvas's own
 * MediaStream, a real video track MediaRecorder records like any other. Firefox has a fake camera
 * and microphone but no fake screen, and headless Firefox on Linux has no screen to capture: there
 * this replaces only the browser's picker, and everything after it runs for real.
 */
export function canvasScreen() {
  Object.defineProperty(MediaDevices.prototype, "getDisplayMedia", {
    configurable: true,
    writable: true,
    value: async () => {
      const canvas = document.createElement("canvas");
      canvas.width = 320;
      canvas.height = 240;
      const context = canvas.getContext("2d");
      let frame = 0;
      const draw = () => {
        if (!context) return;
        frame += 1;
        context.fillStyle = `hsl(${(frame * 7) % 360} 60% 45%)`;
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.fillStyle = "#fff";
        context.fillText(`frame ${frame}`, 12, 24);
      };
      draw();
      window.setInterval(draw, 33);
      return canvas.captureStream(30);
    },
  });
}

/** Makes one MediaDevices method fail as a browser does, with the DOMException name given. */
export function failDevice({ method, error }: { method: string; error: string }) {
  const reject = () => Promise.reject(new DOMException("", error));
  if (typeof MediaDevices !== "undefined") {
    Object.defineProperty(MediaDevices.prototype, method, {
      configurable: true,
      writable: true,
      value: reject,
    });
  }
  // A browser without mediaDevices (Playwright's WebKit on Windows) gets one.
  if (!navigator.mediaDevices) {
    Object.defineProperty(navigator, "mediaDevices", { value: { [method]: reject } });
  }
}
