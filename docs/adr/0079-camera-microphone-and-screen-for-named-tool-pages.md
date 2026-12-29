# 0079. Camera, microphone and screen capture for named tool pages only

Status: Accepted
Date: 2026-12-12
Amends: [ADR 0047](0047-content-security-policy.md) (the per-tool override gains `permissions`), [ADR 0048](0048-security-headers.md) (the Permissions-Policy is no longer the same on every page)

Amended by [ADR 0085](0085-microphone-test-and-gamepad-tester.md): Microphone Test is granted `microphone` and Gamepad Tester `gamepad`, which becomes one of the features a tool page may be granted.

Amended by [ADR 0101](0101-a-tuner-a-teleprompter-and-rar-files.md): Guitar and Ukulele Tuner is granted `microphone` and `screen-wake-lock`, and Teleprompter `screen-wake-lock`.

Amended by [ADR 0104](0104-answer-sheets-a-quiz-and-a-scoreboard.md): Test Paper Checker is granted `camera` and `screen-wake-lock`, Quiz Board and Live Scoreboard `screen-wake-lock`.

## Context

ADR 0048 sends one `Permissions-Policy` on every response, and it denies `camera`, `microphone` and `display-capture`: no page, and no script that could ever reach a page, may ask for them. It says that allowing one takes an ADR.

Two approved tools need them:

- **Webcam Test** shows what the visitor's camera sees and measures what it really delivers. It needs `camera`.
- **Screen Recorder** records a screen, a window or a tab, with the visitor's microphone added only when they tick it. It needs `display-capture`, and `microphone` for narration.

A `Permissions-Policy` cannot be loosened by a second header. When a response carries two, the browser applies both, so the site-wide `camera=()` would still win. The page needs its one header replaced, on that page alone. ADR 0047 already does exactly this for the Content-Security-Policy: a tool's manifest asks for an override, names an accepted ADR, and the build gives that page its own `_headers` rule, starting with `! Content-Security-Policy`. Cloudflare's `! Name` removes a header an earlier rule set.

## Decision

1. **The override gains `permissions`.** A tool's `security` may list `camera`, `display-capture` and `microphone` (`GRANTABLE_PERMISSIONS` in `packages/tool-sdk/src/security.ts`), each at most once, with the number of the accepted ADR that allows it. No other feature can be granted, and only for our own origin: `camera=(self)`, never `*` or another site. `pnpm check:tools` fails on an override whose ADR is missing or not accepted, as it already did.
2. **Only that page changes.** The page carries the override marker (`adr=0079; permissions=camera`). `dist/_headers` then gets a rule for that path: `! Permissions-Policy`, then the site policy with those features set to `(self)`, and nothing else changed (`permissionsPolicy(granted)` in `apps/web/src/config/headers.ts`). Every other page keeps today's header, byte for byte. A marker that names any other feature fails the build.
3. **The browser still asks.** Granting the feature only lets the page ask the browser. Nothing starts until the visitor clicks a button on the page and says yes in the browser's own prompt. The camera light, the browser's own "sharing your screen" bar and its microphone indicator stay in the browser's hands.
4. **Nothing leaves the device.** Neither tool sends anything, and neither widens `connect-src`. Webcam Test records nothing; a snapshot exists only when the visitor saves one. Screen Recorder keeps the recording in the tab's memory until the visitor downloads it, and drops it when they leave or start again. The privacy page names the tools that may ask, from their manifests, and says that every other page tells the browser to refuse.
5. **Checked in four places:**
   - unit tests of the schema, the marker, the policy and the header rules;
   - a slow test over Cloudflare's own engine (`wrangler dev`) proving the page gets one `Permissions-Policy` that allows the camera;
   - each tool's E2E spec, which reads the header the page is served with;
   - `pnpm check:production`, which after every deploy, and on every preview, reads each manifest that grants a permission and checks that page's live header, marker and CSP.

The grants of this ADR:

| Tool | Page | Permissions |
|---|---|---|
| Webcam Test | `/webcam-test/` | `camera` |
| Screen Recorder | `/screen-recorder/` | `display-capture`, `microphone` |

A later tool that needs one of the three names this ADR's number only if it is listed here. Otherwise it needs its own ADR, which adds its row.

## Consequences

- Two pages, and only those two, can ask for the camera, the screen or the microphone. A script injected into any other page still cannot.
- `_headers` grows by one rule per such page, well inside Cloudflare's 100.
- Firefox does not read the `Permissions-Policy` header. There, as before, the browser's own prompt is the only gate, on these pages and every other.
- On a phone, Screen Recorder cannot work: mobile browsers do not offer `getDisplayMedia`. The page says so, rather than showing a button that fails.

## Revisit when

- A tool needs another powerful feature (geolocation, USB, serial, MIDI): that is a new ADR, adding it to `GRANTABLE_PERMISSIONS`.
- Browsers merge or rename these features (as `speaker-selection` may join them).
