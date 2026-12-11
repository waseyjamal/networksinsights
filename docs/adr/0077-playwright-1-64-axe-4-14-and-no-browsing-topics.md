# 0077. Playwright 1.64.1 and axe 4.14, and browsing-topics leaves the Permissions-Policy

Status: Accepted
Date: 2026-12-08
Amends: [ADR 0048](0048-security-headers.md) (the Permissions-Policy list), [ADR 0076](0076-biome-2-6-and-dependabot-skips-pinned-tool-libraries.md) (what Dependabot may ignore)

## Context

Dependabot's #90 moved `@playwright/test` from 1.63.0 to 1.65.2 and `@axe-core/playwright` from 4.13.0 to 4.14.1. E2E failed in 7 of 9 shards, the same way in two CI runs (48009244847 on #89 and 48018766619 on #90). There were four separate causes:

- **Firefox 159 crashes.** 89 Firefox tests ended in `Page crashed`. Nearly all were axe checks run after a tool had shown a result, that is, on a page that changed after it loaded. In the File Encrypt & Decrypt test, the crash came back on this machine. It still happened with axe 4.13.0, so the cause is the browser, not axe. Running one axe rule at a time, eight different rules each crashed the page on their own, for example `hidden-content` and `target-size`. No single element triggered it: the tool's whole section did. Firefox wrote no reason. The same tests pass on Firefox 157, which Playwright 1.64.1 ships. Firefox's download tests (`waitForEvent("download")` timeouts) and a Passport Photo Maker test that failed once per run also pass on 1.64.1.
- **Chromium no longer knows `browsing-topics`.** Google retired the Topics API. The Chromium 159 build in Playwright 1.65.2 prints `Unrecognized feature: 'browsing-topics'` for our Permissions-Policy on every page. The CSP test fails on any such warning, which gave 240 failures. Chromium 156 (Playwright 1.64.1) still knows the name.
- **axe 4.14 adds `label-content-name-mismatch`** (WCAG 2.5.3, Label in Name): the name a screen reader announces must contain the words the button shows. This found real bugs, whatever the browser:
  - Photo Collage Maker's "Up" and "Down" buttons were announced as "Swap red.png with the photo before it" and "…after it".
  - Delete & Reorder PDF Pages showed "Keep" on a marked page, which was still announced as "Delete page 2".
  - A scan of every tool's buttons found one more, which no test reached: Compress Image shows "Download anyway" when the result is larger than the original, announced as "Download photo.jpg".
- **WebKit timeouts.** Two other failures were WebKit timeouts that passed on retry, on a different test in each run.

## Decision

- **`@playwright/test` 1.64.1, not 1.65.x.** It ships Chromium 156, Firefox 157 and WebKit 27.2. 1.64.1 was published on 2026-10-14, well past the three-day release age.
- **`@axe-core/playwright` 4.14.1**, with its new rule, and the three bugs fixed:
  - Photo Collage Maker: "Move red.png up" and "Move red.png down", the wording Image to PDF already uses.
  - Delete & Reorder PDF Pages: the button is named "Delete page 2", or "Keep page 2" once the page is marked, as it shows. `aria-pressed` is removed, because a toggle button's name must not change with its state (WAI-ARIA Authoring Practices). The state is still shown ("(deleted)") and announced ("Page 2 will be deleted.").
  - Compress Image: "Download anyway: photo.jpg". A new axe test in `compress-image.spec.ts` covers that state, in both themes.
- **`browsing-topics` is removed** from the Permissions-Policy (`apps/web/src/config/headers.ts`). ADR 0048 lists only names Chromium recognizes, and newer Chromium no longer recognizes this one. Removing it protects nothing less: the site runs no third-party script (the CSP allows none), so no code on our origin could have used Topics. It is a change to the live header, so `pnpm check:production` compares against the new list.
- **Dependabot skips Playwright 1.65.x only.** `.github/dependabot.yml` ignores `@playwright/test` versions `1.65.x`, so the weekly update is not red for this reason. 1.66 is still offered, and its CI run says whether Firefox is fixed. `scripts/dependabot.test.ts` now allows an entry that is not a tool library only when it names one minor or one exact version, never the whole package and never a range open at the top. Tool libraries are still ignored as a whole (ADR 0076).

**`download.spec.ts` checks the name saveFile gives, exactly.** On CI, Linux WebKit 27.2 (in 1.64.1 as in 1.65.2) reports the saved name `-design system sample.txt` as `-design_system_sample.txt`. Windows WebKit and the other engines keep the spaces. The test now reads the `download` name of the link saveFile clicks and expects exactly `-design system sample.txt` in every engine; that is our code's behaviour, and it was not checked directly before. The name the browser saves under must still equal it, except that in WebKit the same name with underscores for spaces is also accepted, the one difference seen. The file's content and the revoke of its URL are checked as before.

No test limit, tolerance or timeout changes (ADR 0070). The spec changes follow the new button names and stay as strict: the Delete & Reorder test now checks that the marked page's button is named and labelled "Keep", where it used to check `aria-pressed`.

## Consequences

- The test browsers are one Playwright release behind the latest. The crash was seen only in Playwright's Firefox build while axe ran; whether a visitor's Firefox 159 can hit it is not known, and no tool does what axe does.
- Visitors whose Chrome has dropped the Topics API see no console warning about the header.
- Screen-reader users hear the words on these buttons, and speech-input users can say them.

## Revisit when

- Playwright 1.66 arrives (Dependabot offers it): run the full E2E. If Firefox no longer crashes, upgrade and remove the `1.65.x` entry.
- A Playwright release before then notes a Firefox crash fix.
