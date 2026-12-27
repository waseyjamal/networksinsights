# 0086. Tools that keep data on the device

Status: Accepted
Date: 2026-12-17

## Context

Every tool so far forgets what the visitor gave it when the tab closes. The site keeps one item of its own in the browser's local storage, the theme (`ni-theme`), and the privacy page says exactly that: "It stores one item in your browser's local storage".

The owner approved Online Notepad (research on 2026-12-17: "notepad" has about 115,000 searches a month in the United States, Ahrefs via AhrefsTop). A notepad that loses its text on reload is not a notepad, so it must keep the visitor's notes in their browser. That would make the privacy page untrue unless the page learns about it, and nothing today stops any tool from writing to `localStorage` unseen: the purity rule bans storage only in `logic.ts`.

The same need will come back: a wheel the visitor wants to reuse, a list of favourite units. It should be one rule, checked by a gate and described by derived text, as ADR 0082 did for outside services.

## Decision

1. **The manifest declares it.** A new optional field, `keeps: { what }`, names what the tool keeps, as the privacy page will say it: `"your notes"` (lowercase, after "your", 3 to 40 letters; `toolKeepsSchema`). Absent means the tool keeps nothing.
2. **One key per tool, never chosen by it.** The key is `ni-tool-<tool-id>` (`deviceStoreKey`, `@networksinsights/tool-sdk/keeps`). A tool cannot read another tool's data or the theme. It keeps everything in one value under that key.
3. **One helper.** Tool code keeps data only with `openDeviceStore("<tool-id>")` from `@ui` (`apps/web/src/lib/runtime/device-store.ts`). It reads, writes and deletes that one key, and hears changes made in another tab. When the browser refuses (storage switched off, full, or blocked in a private window), it returns `false` or `null` instead of throwing, and the tool tells the visitor.
4. **A gate.** `pnpm check:tools` gains `device-storage`. It reads the syntax of `ui.tsx`, `logic.ts` and `worker.ts`, and fails on any use of `localStorage`, `sessionStorage`, `indexedDB`, `caches`, `cookieStore`, `getDirectory` (the origin private file system) or `document.cookie`; on `openDeviceStore` without `keeps`, with another tool's id or with an id that is not a string literal; and on `keeps` that no code uses. Comments and strings that only mention the names are not reported.
5. **Derived words.** The tool page's Quick facts show "Kept on this device: Your notes, in this browser only, until you delete them" (`keptSentence`), and the privacy page lists every such tool with what it keeps and its key, read from the registry. The privacy sentence of the page does not change: nothing leaves the device.
6. **What the tool must offer.** A way to delete what it keeps, on the page itself.

## Consequences

- The privacy page stays true by construction: a tool cannot keep anything it does not declare, and what it declares is listed.
- A visitor's data never leaves the device; clearing the site's data in the browser removes it, as before.
- The service worker (ADR 0052) still keeps no tool input: `keeps` is only the tool's own key in local storage.
- Online Notepad is the first tool to declare `keeps`. A later tool adds the field and uses the helper; it needs no new ADR unless it wants another kind of storage (IndexedDB, files), which would supersede this one.
