# 0076. Biome 2.6 settings, and Dependabot leaves the ADR-pinned tool libraries alone

Status: Accepted; what Dependabot may ignore is amended by [0077](0077-playwright-1-64-axe-4-14-and-no-browsing-topics.md)
Date: 2026-12-08
Amends: [ADR 0049](0049-supply-chain-automation.md) (what Dependabot updates)

## Context

Every weekly Dependabot pull request for npm was red. On 2026-12-07, #88 grouped 20 updates, and two kinds of them can never pass:

- **ADR-pinned tool libraries.** #88 moved `libheif-js` 1.23.2 to 1.23.5, `pdfjs-dist` 6.3.289 to 6.5.438, `mediabunny` 1.61.0 to 1.66.5, `onnxruntime-web` 1.30.0 to 1.31.1 and three more. ADR 0060 allows LGPL `libheif-js` at exactly 1.23.2, so `pnpm check:licenses` failed. Each of these versions is also written in AGENTS.md, in its ADR and in `apps/web/src/config/credits.ts`, and some name a `/vendor/<name>/<version>/` folder that the build serves. A bump in `package.json` alone breaks those, and Dependabot cannot change them.
- **Biome 2.6.** It needs `biome migrate`. It also starts formatting Markdown, would format 29 `.astro` files and adds new lint findings.

Grouping puts all of these in one pull request, so one of them keeps every safe update out.

## Decision

**Dependabot skips the tool libraries.** `.github/dependabot.yml` lists in `ignore` every dependency of `tools/package.json` except the shared `@networksinsights/tool-sdk`, `react` and `zod`. That is 19 libraries: `@embedpdf/pdfium`, `@mediabunny/flac-encoder`, `@tesseract.js-data/eng`, `@tesseract.js-data/hin`, `exifr`, `fflate`, `gifenc`, `imagetracerjs`, `libheif-js`, `mediabunny`, `onnxruntime-web`, `pdf-lib`, `pdfjs-dist`, `sql-formatter`, `tesseract.js`, `tesseract.js-core`, `wasm-media-encoders`, `xml-formatter` and `yaml`.

`scripts/dependabot.test.ts` fails if a library in `tools/package.json` is missing from the list, or if the list names anything else. A future ADR that adds a library therefore adds it here too. `fflate` is also a test dependency of `apps/web` at the same pinned version, and the skip keeps the two copies equal.

A tool library is upgraded on purpose, in its own pull request. That pull request changes, together, the version, its ADR (or a new one), AGENTS.md, `credits.ts`, and any vendor folder and the tests that name it.

**Biome 2.6.10, with these settings:**

- `markdown.formatter.enabled: false`. Biome 2.5 did not format Markdown, and 2.6 would rewrite 44 docs, for example by padding every table. It would also fight `pnpm tools:list`, which writes `docs/tools-list.md`. The docs stay as they are written.
- The new `.astro` formatting is applied. It fixes the indentation of markup inside `{...}`. The built HTML is the same once whitespace is ignored (checked on the build of all 121 pages).
- `lint/performance/useDomNodeTextContent` is off for `apps/web/e2e/**` only. The E2E specs read `innerText` on purpose: it is the text a visitor sees. `textContent` would also read hidden text and weaken those checks.
- Each new finding in `src` is fixed or suppressed with its reason in place:
  - The JSON-LD `set:html` in `Base.astro`: `serializeJsonLd` escapes `<` ([ADR 0039](0039-structured-data.md)).
  - `newest()` in `lib/seo/sitemap.ts`: its dates are strings, and `Math.max` would turn them into `NaN`.
  - The page-date check in `src/lib/seo/sitemap.test.ts` dated a page by the last commit that touched its file, so the reformat of `credits.astro` and `privacy.astro` would have required moving their `pageUpdated` (and so their sitemap `lastmod`) to a day their wording did not change. The check now dates a page by the last commit that changed more than whitespace, which is what its message asks for ("change the date when you change what the page says"). It is not weaker for a real change: with it, the formatting commit passes, and a one-word change to `privacy.astro` fails with the same message as before. Whitespace-only changes are the one thing it no longer counts; none of the five dated pages uses `<pre>`, where whitespace would show.
  - Eight `noDescendingSpecificity` warnings in `components.css`. Six are fixed by moving a rule; each move crosses only rules with other properties, other elements or a different specificity, so no element's style changes. Two keep their order with a reason: one pair matches no element in common, and the other is the press colour that the Mission 19 press section keeps in one place.

## Consequences

- Dependabot's weekly npm pull request holds only updates that can pass CI. GitHub security alerts for the 19 libraries still show in the Security tab, and `pnpm audit` in CI still fails on any advisory in them, so a security fix for one of them is still found. It is then applied by hand, as an upgrade on purpose.
- Upgrading a tool library is a deliberate task. Nobody gets reminded of new versions of these 19 libraries. Re-read them when their tools are next worked on, or once a year.

## Revisit when

- Biome's Markdown formatter can be configured to keep this repository's tables as they are.
- A tool library moves out of `tools/`, or a shared dependency gains an ADR pin.
