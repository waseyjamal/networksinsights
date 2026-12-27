# 0085. The microphone for Microphone Test, and the gamepad for Gamepad Tester

Status: Accepted
Date: 2026-12-15
Amends: [ADR 0079](0079-camera-microphone-and-screen-for-named-tool-pages.md) (two more grants, and `gamepad` becomes grantable)

Amended by [ADR 0101](0101-a-tuner-a-teleprompter-and-rar-files.md): Guitar and Ukulele Tuner is granted `microphone` too, and shares the words for a microphone that fails.

## Context

ADR 0079 lets a tool page ask for the camera, the microphone or screen capture, on its own page only, when its manifest names an accepted ADR that lists it. It says a later tool needs its own ADR, which adds its row. Two approved tools need such a row:

- **Microphone Test** shows the level, the waveform and the settings of the visitor's microphone, and records a short clip for them to play back. It needs `microphone`.
- **Gamepad Tester** shows every button, trigger and stick of a game controller, and measures stick drift. It needs `gamepad`, which the site policy denies (`gamepad=()`, ADR 0048) and which ADR 0079 cannot grant.

Measured on 2026-12-15 in the browsers our E2E tests run (Playwright 1.64.1), on a page served with each policy:

| Browser | `gamepad=()` | `gamepad=(self)` |
|---|---|---|
| Chromium 156 | `getGamepads()` throws `SecurityError` | works |
| Firefox 157 | works: Firefox does not read the header | works |
| WebKit 27.2 on Windows | no `getGamepads()` at all | no `getGamepads()` at all |

So in Chrome and Edge the tool cannot work unless its page is granted the feature. WebKit implemented the `gamepad` policy in December 2023 ("Implement 'gamepad' Permissions Policy"), so Safari releases that carry it behave like Chromium.

A controller is not like a camera. The browser shows no prompt and no indicator. Instead, the Gamepad API reveals a controller to a page only after the visitor presses a button or moves a stick on it while the page is open. The page then reads the button and axis values, the controller's name as the system reports it (often with its USB vendor and product numbers), and, where the browser offers it, can make it rumble. The name can tell a site something about the visitor's hardware, which is why the feature stays denied on every other page.

## Decision

1. **`gamepad` joins `GRANTABLE_PERMISSIONS`** (`packages/tool-sdk/src/security.ts`). Like the other three, it can be granted only on the page of a tool whose manifest names an accepted ADR listing it, and only for our own origin: `gamepad=(self)`. Every other page keeps `gamepad=()`, byte for byte.
2. **The grants of this ADR:**

   | Tool | Page | Permissions |
   |---|---|---|
   | Microphone Test | `/microphone-test/` | `microphone` |
   | Gamepad Tester | `/gamepad-tester/` | `gamepad` |

3. **Microphone Test asks first and keeps nothing.** Nothing starts until the visitor presses Start and allows the microphone in the browser's own prompt. The sound is measured on the page and never sent. A test clip exists only in the tab's memory until the visitor saves it, and is dropped when they record again or leave. The microphone is released on Stop and on leaving the page.
4. **Gamepad Tester reads only what the visitor shows it.** It reads controllers only after a button press, as the API requires, sends nothing and keeps nothing. Rumble is offered only where the browser has it, and only when the visitor presses the button for it.
5. **The privacy page says how each device is asked for.** Its list of tools that may use a device comes from the manifests, as before. Its text no longer says that the browser asks first for every one: for a game controller it says that a page sees one only after a button on it is pressed.
6. **Checked as ADR 0079 checks its grants:** unit tests of the schema, the marker and the policy; each tool's E2E spec reads the header its page is served with, and Gamepad Tester's spec checks in Chromium that another page gets `SecurityError`; `pnpm check:production` reads both manifests and checks both live headers after every deploy and on every preview.

## Consequences

- Four pages can now ask for a device: Webcam Test, Screen Recorder, Microphone Test and Gamepad Tester. `_headers` grows by two rules.
- Playwright cannot attach a controller, so Gamepad Tester's E2E spec replaces `navigator.getGamepads` with a stand-in controller. The policy test does not use the stand-in: it calls the browser's own `getGamepads()`.
- Firefox does not read `Permissions-Policy`, so there a controller is available to every page, as it is on every other site.

## Revisit when

- Chromium or Firefox put the Gamepad API behind a prompt, or change what a page sees before a button press.
- A tool needs another device feature (MIDI, HID, USB, serial, geolocation): that is a new ADR.
