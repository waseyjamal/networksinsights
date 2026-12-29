# AGENTS.md

Rulebook for every AI coding agent working in this repository. Read it fully before you plan anything.

## Project

NetworksInsights.com is a free online tools platform. It starts at 500+ tools and grows without limit. Every tool is a plugin that follows one contract: `docs/tool-contract.md`.

## Workflow

1. Plan first. Show the full plan and wait for the owner's approval before changing anything.
   The owner's prompt may itself give the approval, but only when it states the full plan and scope.
2. One mission = one branch, named `mission/NN-short-name`. One tool = one branch, named `tool/<tool-id>`.
   Batch PRs of several tools used branches named `tool/batch-NN` (for example `tool/batch-9a`); each tool is still one folder.
3. Never commit to `main`. Never merge; the owner merges. Pushing the branch and opening a pull request
   into `main` is expected at the end of the work (a push alone starts no CI); merging stays with the owner.
4. Work only inside this repository.
5. End every mission with the report format that the mission asks for.

## Hard rules

Dependencies:
- Exact versions only. No `^`, no `~`, no ranges.
- No alpha, beta, rc or canary versions.
- Never bypass `minimumReleaseAge`.
- Never approve dependency build scripts (`allowBuilds` stays denied by default).
- Before adding any dependency, state in the plan why it is needed, its size impact and its license.

UI:
- UI must use design tokens and existing components; new components go into the design system first.
- Tailwind scans `tools/` for classes through `@source "../../../../tools";` in `apps/web/src/styles/global.css`.
  A class used only in a tool's `ui.tsx` is generated only because of it; do not remove it.

- A page must fit a phone 360 pixels wide without sliding sideways (`phone-layout.spec.ts`, ADR 0103). A `DataTable` whose answers would be
  off that screen takes `phone="wrap"` (names and values) or `phone="stack"` (three or four columns).

Content:
- Never invent content: no fake counts, ratings, testimonials or claims.

Tools:
- One tool is one folder: `tools/<category-id>/<tool-id>/`. The folder name is the tool id and the
  URL; the parent folder name is the category id. The full contract is `docs/tool-contract.md`.
- Required files: `tool.config.ts`, `logic.ts`, `ui.tsx`, `island.astro`, `content/en.mdx`,
  `logic.test.ts`. `worker.ts` is optional.
- Never write a tool folder by hand. Create it with `pnpm new:tool` (flags, no prompts) and follow
  `docs/adding-a-tool.md`. Remove every `TODO(new-tool)` marker before the tool is done.
- `ui.tsx` imports design-system components as `@ui`, and loads heavy code with a dynamic
  `import()` so the initial JavaScript stays under 40 KB gzip (ADR 0037).
- `island.astro` is fixed, byte for byte (`ISLAND_SOURCE` in the SDK). Never edit it per tool.
- `logic.ts` is pure: no DOM, no Node globals, no network, no React or Astro, and no top-level
  statements. It may import only `zod`, `@networksinsights/tool-sdk` and files in its own folder.
  Adding any other library to that allowlist takes an ADR stating license, size and why.
- The privacy statement on a tool page is derived from `runtime`. Never write it by hand.
- `content/en.mdx` is an intro paragraph, then H2 "How to use", "Examples", "Limits", "FAQ", in
  that order, with no H1. The first sentence of the intro is at most 30 words (ADR 0044). The FAQ is `###` questions ending in `?`. Minimum prose words: intro 40,
  How to use 50, Examples 40, Limits 30, FAQ 60 (two pairs). No placeholder text, no copied page
  (ADR 0036). A tool is not done until `pnpm check:tools --tool <id>` passes.
- PDF tools use `pdf-lib` 1.17.1 and `pdfjs-dist` only from `worker.ts`, never from `ui.tsx` or
  `logic.ts` (ADR 0057). A dynamic `import()` in a `ui.tsx` makes Vite share its preload helper with
  the search loader, which `pnpm check:budgets` then fails. PDF.js data files come from `/vendor/pdfjs/<version>/`;
  every library a tool ships is credited in `apps/web/src/config/credits.ts`.
- HEIC to JPG and Duplicate Photo Finder decode with `libheif-js` 1.23.2, an LGPL package allowed by name (ADR 0060), through
  `@networksinsights/tool-sdk/heif` and `/heif-worker` (ADR 0099): its wasm is served unmodified from `/vendor/libheif/<version>/`. OCR uses `tesseract.js` 7.0.0 from its worker,
  with its worker, core and language data served from `/vendor/tesseract/<version>/`, never a CDN.
- Video and audio tools use `mediabunny` 1.61.0 (MPL-2.0), `@mediabunny/flac-encoder` 1.61.0 (libFLAC,
  BSD-3-Clause, built without Ogg) and `gifenc` 1.0.3 (MIT), only from `worker.ts` (ADR 0061). Nothing GPL.
  A tool asks the browser with WebCodecs `isConfigSupported` what it can decode and encode, offers only
  that, and says plainly what it cannot do.
- MP3 is encoded only by LAME 3.100 in `wasm-media-encoders` 0.7.0, the one LGPL exception for an encoder
  (ADR 0064): load it with `createEncoder("audio/mpeg", "/vendor/wasm-media-encoders/0.7.0/mp3.wasm")` from
  `worker.ts`, never `createMp3Encoder` (it inlines a second copy). `pnpm check:budgets` fails unless the
  build holds exactly one LAME copy, the vendored `mp3.wasm`. No other MP3 encoder. The only LGPL packages are this one, `libheif-js` and `7z-wasm`.
- ZIP files use `fflate` 0.8.3 (MIT) only from `worker.ts` (ADR 0064). Read a ZIP's central directory in
  `logic.ts` and refuse encrypted, ZIP64 and oversized archives before unpacking anything.
- RAR and 7Z Extractor runs 7-Zip from `7z-wasm` 1.2.0 (LGPL-2.1-or-later with the unRAR restriction, ADR 0101), only from its
  `worker.ts` through `seven.ts`; its wasm and licences are served unmodified from `/vendor/7z-wasm/<version>/`. It only opens
  archives: that code may never be used to make a RAR. Every job starts a new copy with new memory, only the Rar, Rar5 and 7z
  readers run, every byte written is counted, links are never followed, a file 7-Zip complains about is never given as whole, and
  a password is kept nowhere. Names in an archive are cleaned with `@networksinsights/tool-sdk/archive-names`, as in the ZIP tool.
- Formatter libraries (`yaml` 2.9.1, `xml-formatter` 3.7.0, `sql-formatter` 15.9.0) load only from a
  tool's `worker.ts`; `logic.ts` takes the library as a parameter and imports nothing (ADR 0062).
  Compress PDF, Unlock PDF, Protect PDF with Password and Extract Images from PDF use `@embedpdf/pdfium` 2.15.1 only from `worker.ts` (ADR 0090, ADR 0094); its
  wasm is the hashed file Vite emits. FreeType inside it is used under the FTL, never the GPLv2, with its notice in `credits.ts`.
- Word to PDF Converter, Excel to PDF Converter, Barcode Generator, Address Label Maker, Bulk Certificate Maker, Handwriting
  Worksheet Maker, Test Paper Checker, WhatsApp Chat to PDF, EPUB to PDF, Fillable PDF Form Creator, Outlook MSG and EML Viewer, Photo to
  Cross-Stitch Pattern and the six chart tools of ADR 0096 embed fonts only through
  `@pdf-lib/fontkit` 1.1.1, with `regenerator-runtime` 0.14.1 imported first, only from their `worker.ts` (ADR 0087, ADR 0090, ADR 0092 to 0094, ADR 0096, ADR 0099, ADR 0104). Their fonts are the four `@expo-google-fonts` Noto packages 0.4.2
  and Andika, Playwrite IN and Great Vibes 0.4.1, served unmodified from `/vendor/expo-google-fonts-<family>/<version>/` (`apps/web/src/config/fonts.ts`) and padded by
  `alignGlyphs` (`@networksinsights/tool-sdk/pdf-fonts`) before pdf-lib subsets them. Office files are read with
  `@networksinsights/tool-sdk/office` (index checks before unpacking) and `/xml` (a DOCTYPE is always refused).
- Tools share document code through the SDK, never by copying it or importing another tool's folder (ADR 0090): `/pdf-table`
  (tables in a PDF), `/xlsx` and `/number-format` (reading workbooks), `/xlsx-write` (writing them), `/diff` (matching two
  lists), `/docx` (reading a Word document) and `/pdf-lines` (a PDF page's lines in reading order, ADR 0093). They are pure; a library is handed in by the tool's `worker.ts`. Video, audio and image tools share the same way
  (ADR 0091): `/subtitles` (SRT and WebVTT), `/silence`, `/video` (probing, which files a browser can make, 1080p, steady
  sound) and `/canvas-text`; the WebCodecs questions are `codecsFor`, `browserEncoders` and `decodesSound` from `@ui`.
  Tools that print share (ADR 0092): `/csv`, `/lists` and `/list-file` (a visitor's list), `/label-sheets` (only layouts with a
  published source, named in the ADR), `/pdf-marks` (pages as marks) and, for `worker.ts` only, `/print-worker` (fonts, the PDF and
  the preview drawn from the same marks). A preview made while the visitor types uses `usePreview` from `@ui`, never a
  cancelled job. Barcode Generator has its own encoders: no barcode library.
- Documents share more (ADR 0094): `/html` and `/css` (our own forgiving readers: never `DOMParser`, never a library), `/html-doc` (HTML as
  the blocks of a document), `/doc-layout` (those blocks as pages, Word to PDF's own engine) and, for `worker.ts` only, `/doc-worker` (the
  PDF), `/pdfjs-worker` (how a worker opens, draws and reads a PDF) and `/pdfium-worker`. `/pdf-page` turns places on a page as seen into
  the PDF's own, `/page-list` reads "1, 3-4", `/picture-facts` sizes a picture. A new PDF tool uses them; it never copies an older tool.
- Charts and planners share (ADR 0096): `/chart` (boxes, lines and text as marks, fitted to one page from A4 to A0), `/tree-layout`,
  `/saved-work` (a versioned file, its strict reading, undo) and, for `worker.ts` only, `/chart-worker`; in `@ui`, `ChartView`, `CellGrid`,
  `useSavedWork` with `SavedWorkBar`, `useChartFiles`, `PaperFields` and `ChartButtons`. The picture, the PNG and the PDF come from the same marks. A saved
  file and what the browser kept are read with the same checks, and refused whole when anything in them is wrong. No chart, diagram or GEDCOM library.
- Picture tools share (ADR 0099): `/backdrop` with `BackdropFields` (a background and a window frame), `/picture-input` with `openPicture` and
  `pictureData` from `@ui` (a photo opened in the page, its limits, making it smaller). Code to Image Converter colours code with `highlight.js` 11.13.0
  (BSD-3-Clause), only from its `worker.ts` as `highlight.js/lib/core` with the listed languages; its HTML never reaches a page, `readPieces` reads it.
- A phone may open a very large photo smaller and say nothing: a tool that gives a picture back says so with `smallerNote` or
  `openedSmaller` from `@networksinsights/tool-sdk/picture-facts` (ADR 0103).
- Photo to Cross-Stitch Pattern has no thread numbers of any maker built in, and none may be added without an ADR: the visitor gives them. Every
  STL of Photo to Lithophane STL is a closed solid, held by tests. Duplicate Photo Finder never deletes a photo: `move.ts` copies, compares, and only
  then takes the original from its place, asks for the right to write only when the button is pressed, and keeps one photo of each group.
- Planners say what is wrong and never hide it: Seating Chart Planner never breaks a rule by itself and names who found no seat, School
  Timetable Maker warns of clashes and makes no timetable by itself, and Family Tree Maker refuses a GEDCOM file whose letters it cannot read.
- Mail and books are hostile input (ADR 0094): nothing in them is ever fetched, only listed elements and styles are drawn, as React
  elements, and a link shows where it really leads. Outlook MSG and EML Viewer has its own `.msg` and `.eml` readers: no library.
- Protect PDF with Password sets AES-256 only, keeps no password, says a lost one cannot be recovered, and gives a copy back only after
  PDFium and PDF.js have read it again. A PDF that is locked already is refused, never opened.
- Citation styles, syllable rules and the Kruti Dev table are our own code (ADR 0093): never `citeproc`, a CSL file or a GPL
  converter. ATS Resume Checker never shows a score. Emoji in WhatsApp Chat to PDF are pictures from the device's own font; a
  script the fonts lack is named before the PDF is made.
- Text drawn into a video uses only Noto Sans Bold from `/vendor/expo-google-fonts-noto-sans/0.4.2/`, registered in `worker.ts`
  (`TEXT_FONT`, ADR 0091); a script it lacks is refused by name (`missingScripts`). GIF Compressor packs with its own code:
  never gifsicle (GPL).
- AI models run with `onnxruntime-web` 1.30.0 (MIT), plain wasm backend on one thread, only from a tool's
  `worker.ts`, importing `onnxruntime-web/wasm` (ADR 0066). Its wasm is served unmodified from
  `/vendor/onnxruntime-web/<version>/`; `pnpm check:budgets` fails if any other page can load it. Each model is
  `models/<id>/model.onnx` with its licence, listed in `apps/web/src/config/models.ts` with its SHA-256, served
  at `/models/<id>/<hash prefix>/` and checked by hash in the worker. Never transformers.js; a model over
  25 MiB, R2 or a CSP change needs its own ADR.
- Speech to Text and Auto Subtitle Generator run Whisper tiny (Xenova/whisper-tiny 5332fcc3, Apache-2.0), English only, at most 3 minutes
  (ADR 0068). Its decoder is over 25 MiB, so it is served as two byte-exact parts, each at the start of its own
  hash; the worker checks every part and the joined decoder before use, and keeps nothing on a mismatch. No file
  in the build may pass 25 MiB: `pnpm check:budgets` fails on one. No R2, no Hindi, no BiRefNet (ADR 0068).
  Both share one copy of the model code, `@networksinsights/tool-sdk/whisper`, and the same model files.
- Object Remover, Speech to Text, Auto Subtitle Generator and Vocal Remover fetch their models only with `modelDownload` from
  `@networksinsights/tool-sdk/model-download` (ADR 0103): each file is checked, a stalled download stops with a message, and a second try
  keeps the files that had arrived. A new tool with a model uses it too.
- EXIF Viewer & Remover reads tags with `exifr` 7.1.3 (MIT, lite build) and Image to SVG traces with
  `imagetracerjs` 1.2.6 (Unlicense), each only by a dynamic `import()` in its `worker.ts` (ADR 0069). A JPEG is
  cleaned without re-encoding and keeps only its orientation tag; an SVG is written by `toSvg` and must pass
  `isSafeSvg` (only `<svg>` and filled `<path>`s), never the library's own SVG string.
- Audio Noise Remover runs RNNoise from `@shiguredo/rnnoise-wasm` 2025.1.5 (Apache-2.0, RNNoise BSD-3-Clause), only
  by a dynamic `import()` in its `worker.ts` (ADR 0083). Its wasm is inline, so it is one hashed file;
  `pnpm check:budgets` fails if another page can reach it or the build holds it twice. `logic.ts` takes it as a
  `FrameDenoiser`, resamples to 48 kHz and removes its 960-sample delay. No other noise suppressor.
- Object Remover runs MI-GAN's ONNX pipeline (Picsart AI Research, MIT, `migan_pipeline_v2.onnx` at 406830d0) with
  ONNX Runtime Web from its `worker.ts` (ADR 0084). It is over 25 MiB, so it is served as two byte-exact parts, like
  Whisper's decoder; the worker checks each part and the joined model. The model also redraws around the hole, so
  `logic.ts` keeps its colours only inside the marks widened by 4 pixels: no other pixel may change. The shared
  checks are `@networksinsights/tool-sdk/model-files`. No other inpainting model.
- Vocal Remover runs Deezer's Spleeter, 2 stems (MIT, as k2-fsa's 16-bit ONNX files at 93ba7719), with ONNX Runtime Web from
  its `worker.ts` (ADR 0102). Never Demucs, Open-Unmix or another model trained on MUSDB18, which forbids commercial use. The
  music is the song minus the voice. The resampler and WAV writer are `@networksinsights/tool-sdk/sound`, shared with Audio Noise Remover.
- `/vendor/<name>/<version>/*` is cached for a year only when the folder holds unmodified files of the one
  package whose exact version it names (`versionedVendorPaths`, ADR 0061). Tesseract's folder is not.
- A raised JavaScript budget goes in the manifest's `budget` field with a reason; never in the page.
- Files go to the visitor only through `saveFile` from `@ui`. Visitor text is rendered as text
  (`{value}`, `setText`), and a visitor's URL becomes a link only through `safeUrl`. Never
  `innerHTML`, `dangerouslySetInnerHTML`, `eval` or any other HTML or code sink: the
  `safe-rendering` gate fails on them (ADR 0050).
- A tool keeps nothing between visits unless its manifest declares `keeps: { what: "your …" }`; it then
  keeps it only with `openDeviceStore("<tool-id>")` from `@ui`, under `ni-tool-<tool-id>`, and the
  privacy page and its Quick facts say so, derived (ADR 0086). Tool code never names `localStorage`,
  `sessionStorage`, `indexedDB` or cookies: the `device-storage` gate fails on them.
- A tool that needs more than the site-wide security headers sets `security` in its manifest,
  naming an ADR the owner accepted (ADR 0047). Never widen the site-wide policy for one tool.
  The camera, the microphone, screen capture, the gamepad and the screen wake lock stay denied site-wide; a tool page gets
  one only through `security.permissions`, which gives that page alone its own `Permissions-Policy`
  with the feature allowed for our origin (ADR 0079: Webcam Test has `camera`, Screen Recorder has
  `display-capture` and `microphone`; ADR 0085: Microphone Test has `microphone`, Gamepad Tester has
  `gamepad`, which no browser prompt guards; ADR 0088: Online Timer and Alarm Clock have `screen-wake-lock`; ADR 0101: Guitar and Ukulele Tuner has `microphone` and `screen-wake-lock`, Teleprompter `screen-wake-lock`; ADR 0104: Test Paper Checker has `camera` and `screen-wake-lock`, Quiz Board and Live Scoreboard `screen-wake-lock`). `check:production` checks each such page's live header.
  An override's `connect-src` may name only a listed outside service (`CONNECT_SERVICES` in
  `packages/tool-sdk/src/services.ts`, ADR 0082: Cloudflare DNS and Google Public DNS, for DNS Lookup
  and SPF DKIM DMARC Checker; ADR 0093: Crossref and Open Library, for Citation Generator, through `lookUp` from `@ui`). The privacy line, the badge, the Quick facts and the privacy page then
  say what is sent and to whom, derived, never typed. DNS tools share `@networksinsights/tool-sdk/dns`
  (pure, for `logic.ts`) and `/dns-fetch` (the one fetch, for `ui.tsx`). Adding a service takes an ADR.
- Online Timer, Stopwatch and Alarm Clock count from the device's clock, never by adding ticks, and share
  `@networksinsights/tool-sdk/clock` (pure) and the hooks `useNow`, `useRinger`, `useScreenOn`, `useFullScreen` and
  `useTabTitle` from `@ui` (ADR 0088). Rings are scheduled ahead on the audio clock; sounds are generated, never files.
  Only `useTabTitle` changes the tab's title, and never with a visitor's words: Umami sends the title, so
  `niBeforeSend` in `Analytics.astro` puts the page's own back.
- Guitar and Ukulele Tuner finds the pitch with its own code and shares the words for a microphone that fails with Microphone
  Test (`@networksinsights/tool-sdk/microphone`). Teleprompter counts its place from the clock, and never uses speech recognition
  (it may send the voice to a company) or the camera. Word Search and Crossword Maker has no word list of its own: a word search
  holds each word once, a word that finds no place is named, and the same words, choices and number give the same puzzle (ADR 0101).
- Test Paper Checker reads only its own sheets, with its own code (ADR 0104): the places in `sheet.ts` are what is printed and what is read, so
  changing one makes printed sheets unreadable and needs a new layout number. A faint or double mark, an unclear roll number and a number read
  twice are asked, never guessed, and pictures of sheets live only in the open tab. The words for a camera that fails are
  `@networksinsights/tool-sdk/camera`, shared with Webcam Test.
- Quiz Board and Live Scoreboard share `BigScreen` and `useSecondScreen` from `@ui/big-screen`, never `@ui`, which every tool page downloads (ADR 0104): the second window gets only what everyone may
  see, so an answer is not sent to it before it is shown. Rules of a sport are starting values the visitor can change.
- A `server` runtime tool follows the server contract of ADR 0050: validate with the manifest
  schema, size limits, per-IP rate limit, daily spending cap, no body logging, no stored user data.
- Test limits, tolerances and timeouts are never loosened to make a test pass. The only exception is a
  measured reason with the old and new limits side by side, in an ADR section or the PR; a spec fix must
  not make the check weaker (ADR 0070).
- Official figures (tax rates, bands, thresholds) come only from a data file with the source URL, the tax
  year and the read date, all shown on the page; never from memory. If the source blocks access, skip the tool.
- Never add a tool to make a page look fuller. The first real tool, `word-counter`, shipped in Mission 13.

Security (ADR 0047 to 0050, `docs/runbooks/security.md`):
- Every response header comes from `apps/web/src/config/headers.ts`; the build writes
  `dist/_headers` from it. Never write a header, a `_headers` file or a CSP `<meta>` by hand.
- The CSP allows no `'unsafe-inline'` or `'unsafe-eval'` for scripts, ever. A new inline script is a
  last resort: a constant string whose hash goes in `astro.config.mjs`; the build fails without it.
- `zod` in the web app is the jitless wrapper `src/lib/zod-jitless.ts`; do not import Zod around it.
- Preview deployments send `X-Robots-Tag: noindex`; production must never send it.
- The `security.txt` expiry is a fixed date (2027-10-10) in `apps/web/src/lib/seo/security-txt.ts` and must be renewed yearly; the check fails after it.
- `pnpm audit --audit-level moderate` and `pnpm check:licenses` must pass. A licence outside the
  allowed set, or an ignored advisory, needs an owner-approved ADR.

Safety:
- Never commit secrets or `.env` files.
- No global installs and no global config changes.
- Never deploy from a local machine; deploys happen only through CI.

## License rule

No AGPL, GPL, SSPL or non-commercial licenses, for code, fonts or AI models, without an owner-approved ADR.

## Architecture principles

- Static HTML first. JavaScript only inside islands, plus four scripts every page carries: the inline theme script, the deferred search loader (ADR 0046), the deferred service worker registration (ADR 0052) and the deferred app shell, at most 1 KB gzip and importing nothing, which shows the navigation bar and the "Install app" control (ADR 0072). Nothing of search loads until a visitor shows intent. A production build with analytics adds exactly two more deferred files (ADR 0051).
- Tool logic is pure TypeScript with no UI or framework imports.
- Three runtimes: browser, worker, server.
- Process user files on the device whenever possible.
- Every page must be complete HTML without JavaScript, so crawlers can read it.

## Commands

Run from the repo root:

- `pnpm dev` — start the dev server
- `pnpm build` — production build
- `pnpm preview` — preview the production build
- `pnpm lint` — Biome check, no writes
- `pnpm fix` — Biome check with safe fixes written
- `pnpm typecheck` — type check the web app (`astro check`)
- `pnpm test` — run Vitest, without the tests tagged `slow` (fails if no tests are found). This is the fast tier that `pnpm check` and the pre-push hook run
- `pnpm test:slow` — run only the tests tagged `slow` (`it("…", { tags: ["slow"] }, …)`): benchmarks, the generated-tree typecheck, tests that spawn a CLI or a build. Rule of thumb: a test over about two seconds, or that spawns a process, is slow. CI's `quality` job runs it (ADR 0043)
- `pnpm test:e2e` — build, then run the Playwright E2E tests on chromium, firefox and webkit against `astro preview`, and the header and CSP tests against `wrangler dev` over the same build (it applies `dist/_headers` as Cloudflare does; local only, deploys nothing). Not part of `pnpm check` or the pre-push hook because it is slow; it runs in CI and on demand. It works when a coding agent runs it: the config sets `ASTRO_PREVIEW_BACKGROUND` so Astro keeps the server in the foreground (ADR 0043). First run needs `pnpm --filter web exec playwright install` (browsers go to Playwright's cache outside the repo).
- `pnpm check` — typecheck (SDK, scripts, tools, web, in parallel), then lint, then test (fast tier), then `check:tools`;
  stops at the first failure. About two minutes
- `pnpm new:tool` — create a tool folder (interactive, or with flags for an agent; see
  `docs/adding-a-tool.md`)
- Tool count: `ls tools/*/*/tool.config.ts | wc -l` (counting folders also counts `tools/node_modules`)
- `pnpm tools:list` — regenerate `docs/tools-list.md`; `--check` says if it is out of date. A tool pull request must not regenerate `docs/tools-list.md` (it would turn a scoped CI run into a full one); regenerate it in a separate docs pull request
- `pnpm check:tools` — every tool gate on its own with a readable summary; `--tool <id>` checks one
  tool, `--json` prints JSON. Part of `pnpm check`
- `pnpm check:budgets` — the JavaScript budget of every tool page, the size and behaviour of the
  search loader every page carries, the analytics files when the build has them, the installable
  app (service worker, its registration script, manifest, icons), the app shell (ADR 0072), and that no file is over 25 MiB (ADR 0068),
  from the build output; run after
  `pnpm build`. Runs in CI after the build (ADR 0037, ADR 0046, ADR 0051, ADR 0052)
- `pnpm check:lighthouse` — Lighthouse on its mobile profile against the build (`astro preview`):
  the home page, `/tools/`, one category page and every tool page, median of 3 runs, failing over
  LCP 2.5 s, CLS 0.1 or TBT 200 ms. `--page <path>`, `--runs <n>`, `--out <folder>` for reports.
  `--shard <i>/<n>` for one shard. Run after `pnpm build`; needs Playwright's Chromium. CI runs it in
  7 shards behind the `lighthouse` gate (ADR 0052, ADR 0063, ADR 0100)
- `pnpm check:seo` — canonical links, Open Graph and Twitter/X tags, share images, structured data,
  robots.txt, sitemaps and llms.txt, from the build output; run after `pnpm build`. Runs in CI after
  the build (ADR 0038 to 0041)
- `pnpm check:production` — requests the live site: `/tools` must answer a permanent redirect, files
  must not redirect, `robots.txt` must match the launch flag, every security header and the CSP must
  be exactly as `config/headers.ts` says, with no `X-Robots-Tag`, pages must revalidate and hashed
  files (and the search index) must be cached for a year. Runs in CI after every production deploy
  (`verify-production`); it fails until the Cloudflare redirect rule exists
  (`docs/runbooks/seo-redirects.md`). `--preview --url <preview>` checks a preview instead: the same
  headers plus `X-Robots-Tag: noindex`, no redirect; the `preview` job runs it on every pull request
- `pnpm check:licenses` — every installed package, transitive and dev included, is under an allowed
  licence (ADR 0017, ADR 0049). CI's `supply-chain` job runs it with `pnpm audit --audit-level moderate`
- `node scripts/lockfile-diff.ts --base <old> --head <new>` — what a lockfile change adds, removes
  and updates, as Markdown; CI's `lockfile` job posts it on every pull request that changes the
  lockfile
- `pnpm indexnow` — `snapshot` and `submit`, run by CI around a production deploy to tell search
  engines which URLs changed. Never run it by hand against production (ADR 0042)

Git hooks (husky, see ADR 0024): pre-commit runs Biome on staged files; pre-push runs `pnpm check`.

CI (see ADR 0025): `.github/workflows/ci.yml` runs job `quality` (`pnpm check`, `pnpm test:slow`, `pnpm build`, `pnpm check:budgets`, `pnpm check:seo`), job `e2e` (`pnpm test:e2e`) job `supply-chain` (`pnpm audit --audit-level moderate`, `pnpm audit signatures`, `pnpm check:licenses`) and job `lighthouse` (the gate over `lighthouse-1` to `lighthouse-7`, each `pnpm build`, `pnpm check:lighthouse --shard <n>/7`, reports kept as an artifact per shard, ADR 0063, ADR 0100) on every pull request to `main` and every push to `main`, and job `lockfile` on pull requests. `.github/workflows/supply-chain.yml` runs the supply-chain checks on `main` every Monday. Dependabot opens grouped weekly updates with a three-day cooldown (ADR 0049), and never updates the ADR-pinned tool libraries of `tools/package.json`: they are upgraded on purpose, with their ADR, and `scripts/dependabot.test.ts` keeps its ignore list equal to them (ADR 0076). Any other ignore entry names one minor or one version, never a whole package: Playwright 1.65.x is skipped because its Firefox crashes under axe, and E2E uses 1.64.1 until a release fixes it (ADR 0077). Actions are pinned to full commit SHAs.

Tool gates (ADR 0035 to 0037, ADR 0047, ADR 0050): `pnpm build`, `pnpm check:tools` and CI fail on
contract, purity and content quality problems; `pnpm check:tools` and CI also fail on unsafe rendering
and on a security override without an accepted ADR. In `pnpm dev` the content quality problems only warn, so a tool that is
being written keeps rendering; contract violations stay hard. `quality` runs `pnpm check:budgets`
right after `pnpm build`.

Deploy (see ADR 0027): after `quality`, `e2e`, `supply-chain` and `lighthouse` pass, `ci.yml` job `preview` uploads a per-PR preview version and checks its headers, and job `deploy` deploys production on push to `main` (with the IndexNow steps around it) and job `verify-production` then checks the live site. `.github/workflows/rollback.yml` is a manual rollback, from `main` only. Wrangler is pinned in `apps/web`; it deploys only from CI, and runs locally only as `wrangler dev`, the E2E edge server, which touches no account. Runbook: `docs/runbooks/deploy-and-rollback.md`.

CI scope (ADR 0054, ADR 0055, ADR 0058, ADR 0063, ADR 0095, ADR 0098, ADR 0100): the `scope` job (`scripts/ci-scope.ts`) cuts billed minutes without removing a test or a browser. A pull request or a push to `main` that changes only tool folders (plus each tool's own E2E spec) runs only those tools' specs plus every shared spec, in all three browsers; on a pull request Lighthouse then measures only those pages in one job, and every push to `main`, every other pull request, a manual run and a failed `scope` measure every page in 7 shards (when a measured shard passes 12 minutes, add a shard in a new ADR); any other change, any unknown file and any error runs the full suite. E2E runs per browser behind one `e2e` gate: 3 Playwright shards for Chromium and for Firefox and 6 for WebKit, with uneven shares (`PWTEST_SHARD_WEIGHTS`), on a full run (12 jobs, ADR 0098), 1 job per browser on a scoped run; `scripts/install-browsers.sh` installs the browser and starts a hung install again; when any measured E2E job passes 25 minutes, add a shard in a new ADR. The gate needs every job that ran and uploads an `e2e-passed-full-<tree hash>` or `e2e-passed-scoped-<tree hash>` artifact. On `main`, a full run is skipped only for a "full" artifact of the same tree, and a scoped run for a "scoped" or a "full" one; `deploy` accepts a skipped `e2e` only when `scope` succeeded and decided the skip, and `verify-production` runs after every successful deploy. `workflow_dispatch` runs the full suite by hand (`docs/runbooks/ci.md`). Never write the skip decision by hand in a workflow.

## Search and AI answers (SEO/GEO/AEO)

- Every page's canonical URL, share tags and JSON-LD come from `apps/web/src/lib/seo/`. Never write a canonical link, an Open Graph tag or a JSON-LD block by hand in a page.
- Structured data must say only what the page shows. Never add `aggregateRating`, `review` or any rating: the site has none.
- `apps/web/src/config/crawlers.ts` is the one list of crawlers behind robots.txt. `trainingPolicy` is the owner's decision (ADR 0040).
- A tool page's Quick facts come from the manifest only (ADR 0044). The first sentence of a tool's intro answers first: at most 30 words, and it should name the tool.

## Search (ADR 0045, ADR 0046)

- The search index is generated from the registry at build time (`apps/web/src/lib/search/`) and served as `/search-index.<hash>.json`. Only tools whose status is not `deprecated` are in it. Never edit it by hand and never link, preload or prefetch it.
- The engine (`engine.ts`) is pure TypeScript with no dependency. Adding a search library needs an ADR that replaces ADR 0045.
- Every page carries one search loader script, at most 2 KB gzip, whose only job is to listen for intent and `import()` the search module. Do not add code to it, and never import the engine or the index statically from a page, a layout or the loader. `pnpm check:budgets` and `budgets.spec.ts` fail if a page loads any other script (besides the service worker registration, the app shell and the analytics files) or fetches search before intent.
- Words from tools and from visitors reach the page as text nodes only. `innerHTML`, `insertAdjacentHTML`, `DOMParser` and `eval` are forbidden in `apps/web/src/lib/search/`; a test fails if one appears.
- Search stores nothing and sends nothing: no recent searches, no query logging. Adding either needs an ADR and a line in the privacy page.
- Synthetic tools (`synthetic.ts`, `corpus.ts`) exist for tests only. No page or build imports them.

## Analytics and error reports (ADR 0051)

- Umami Cloud, cookie-free. It is on only when the build has `UMAMI_WEBSITE_ID`, a repository variable that only the production deploy passes (`docs/runbooks/analytics.md`). Without it no page carries analytics.
- The tracker is `apps/web/src/lib/analytics/umami-tracker.js`, Umami's own file served from our origin. Never edit it, never reformat it, never load it from Umami's host. Update it only through `VENDOR.md` next to it; tests pin its hash.
- A page with analytics carries exactly two more deferred files: the tracker (at most 3 KB gzip) and `components/layout/Analytics.astro`'s script (at most 1 KB gzip). `pnpm check:budgets` and `budgets.spec.ts` enforce it.
- Events are only `tool-used` (`{ tool }`, once per page view) and `js-error` (scrubbed by `lib/analytics/events.ts`). Never send what a visitor typed, dropped or chose, a URL query, or anything that identifies a person. A new event, or a new field, needs an ADR and a line in the privacy page.
- The privacy page reads the same settings: never describe analytics there by hand.
- `connect-src` names `https://gateway.umami.is` and no other third party; `script-src` stays `'self'`.

## Installable app and offline (ADR 0052)

- The manifest (`/manifest.webmanifest`), the app icons (`/icons/*.png`) and the favicons are generated from `config/site.ts`, `tokens.css` and the constellation mark (`lib/pwa/`). Never add an icon or a manifest by hand, and never put a favicon in `public/`.
- The service worker is `apps/web/src/lib/pwa/service-worker.ts`, written in-house. It imports nothing; the build turns it into `dist/sw.js` with that build's settings. Never write `sw.js` by hand and never add a service worker library without an ADR.
- A kept page's built files are kept with it, also those a shell holds, and a new build moves the old shell's before deleting it (ADR 0103).
- Pages are network first, `/_astro/*` cache first. It never keeps non-GET, other origins, `/api/`, `no-store` answers, or search before intent. A server-runtime endpoint lives under `/api/` or answers `Cache-Control: no-store`.
- `/sw.js` and the manifest must never be in `immutablePaths`; `pnpm check:production` fails if they are cached for long.
- E2E tests block service workers (`playwright.config.ts`); only `pwa.spec.ts` turns them on.
- The Play Store app (Trusted Web Activity) and `/.well-known/assetlinks.json` are added only when the app exists: `docs/runbooks/pwa-and-play-store.md`.

## Docs map

- `docs/architecture.md` — goals, layout, runtimes, quality targets, mission table
- `docs/tool-contract.md` — the contract every tool follows
- `docs/adding-a-tool.md` — how to add a tool, with the prompt template for an AI agent
- `docs/design-system.md` — the Signal design system: how to use tokens and components
- `docs/adr/` — one file per architecture decision
- `docs/launch-checklist.md` — every owner input and step needed before launch
- `docs/owner-guide.md` — plain guide for the owner: project state, what is left, dated duties, CI, merging
- `docs/runbooks/` — step-by-step procedures (deploy and rollback, the redirect rule, IndexNow, security, analytics, the installable app and the Play Store)

## Changing a decision

A decision changes only through a new ADR that supersedes the old one. Update this file in the same branch.

## Windows note

The owner's machine is Windows 10. Shell commands run in Git Bash. Git Bash rewrites an argument that starts with `/` into a Windows path: run commands that take a URL path, such as `pnpm check:lighthouse --page /`, with `MSYS_NO_PATHCONV=1`.
