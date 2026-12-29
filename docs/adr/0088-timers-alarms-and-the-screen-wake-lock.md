# 0088. Timers, alarms and the screen wake lock

Status: Accepted
Date: 2026-12-23
Amends: [ADR 0079](0079-camera-microphone-and-screen-for-named-tool-pages.md) (`screen-wake-lock` becomes grantable), [ADR 0051](0051-analytics-and-error-reporting.md) (one more setting on the tracker's tag)

Amended by [ADR 0101](0101-a-tuner-a-teleprompter-and-rar-files.md): Guitar and Ukulele Tuner and Teleprompter are granted `screen-wake-lock` too.

Amended by [ADR 0104](0104-answer-sheets-a-quiz-and-a-scoreboard.md): Test Paper Checker, Quiz Board and Live Scoreboard are granted it as well.

## Context

The owner approved three clock tools on 2026-12-23: Online Timer, Stopwatch and Alarm Clock. A timer that does not ring is worse than none, and a web page has three things working against it:

- **Slowed tabs.** Browsers run the timers of a tab in the background rarely, in Chrome down to once a minute.
- **A screen that locks.** A phone or a laptop that switches its screen off usually stops the page soon after. The Screen Wake Lock API prevents that while the page is in view, but the site denies it everywhere (`screen-wake-lock=()`, ADR 0048).
- **Sound needs a click.** Browsers play nothing on a page the visitor has not clicked or typed on.

The countdown also belongs in the tab's title, where a visitor in another tab can see it. But Umami's tracker reads the title at the moment it sends anything: the page view, the "tool used" event, an error report, and Web Vitals when the tab is hidden. A countdown in the title would send the time a visitor chose, which ADR 0051 and the privacy page rule out.

## Decision

1. **Count from the clock.** The tools keep moments (when a timer ends, when a stopwatch started, an alarm's time of day) and subtract. They never add up ticks, so a slowed tab, a computer that slept or a reload cannot make them drift.
2. **Ring from the audio clock.** `createRinger` (`apps/web/src/lib/runtime/ringer.ts`, used through `useRinger` from `@ui`) hands every ring to the Web Audio API ahead of time, which plays it on its own clock. On each tick a ring that is off by more than 0.15 s, as after sleep, is moved. With nothing to ring, the audio system is suspended. When the browser is not playing sound, the page says so.
3. **Generated sounds.** `@networksinsights/tool-sdk/clock` computes four sounds from sine waves. No audio file, no licence, no download.
4. **`screen-wake-lock` joins `GRANTABLE_PERMISSIONS`**, for our own origin on the named page only. Every other page keeps `screen-wake-lock=()`.

   | Tool | Page | Permissions |
   |---|---|---|
   | Online Timer | `/online-timer/` | `screen-wake-lock` |
   | Alarm Clock | `/alarm-clock/` | `screen-wake-lock` |

   No browser prompt guards it, so each page has a switch for it, on by default, and asks for the lock only while a timer runs or an alarm is set. It reads nothing about the visitor or the device; its cost is battery. Stopwatch does not get it: it loses nothing when the screen goes dark. The privacy page lists the two tools under a heading of their own, from the manifests.
5. **The title never leaves the page.** `Analytics.astro` sets `data-before-send` to a function of ours, `niBeforeSend`, which puts the page's own published title into everything the tracker sends. Only `useTabTitle` changes the title; it does so only when that function is in place (or the page has no analytics) and the page has finished loading, and tools pass it a time or fixed words, never a name the visitor typed. This sends less than before, never more.
6. **Kept on the device** under ADR 0086, with a button that deletes it: the timers, the stopwatch's time and laps, the alarms.

Notifications are left out: they need a permission prompt and, without a push server, still do nothing once the browser is closed.

## Consequences

- Six pages now have their own `Permissions-Policy`; `check:production` checks each one's live header.
- The pages state what no web page can do: ring when the tab is closed, the device sleeps or a phone locks.
- Playwright cannot hear a sound or slow a tab. The E2E specs record what is handed to the audio system and when it is due, and move the page's clock; unit tests cover drift, sleep and daylight saving.
- Everything Umami receives has the published title, on every page, so page titles in its reports do not change.

## Revisit when

- Browsers let a web page schedule a notification by itself: alarms could then ring with the browser closed.
- Another tool needs the screen kept on: it gets a row in a new ADR.
