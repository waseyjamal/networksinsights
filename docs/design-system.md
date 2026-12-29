# Design system: Signal

How to build UI on NetworksInsights. Read this before you write any markup or style. The decision record is [ADR 0028](adr/0028-design-system-signal.md). The living reference is the page `/design-system` (noindex), which shows every token and component in both themes.

## The rule

**UI must use design tokens and existing components. New components go into the design system first.**

If you need something that does not exist, add it to the design system in its own change (see [Adding a component](#adding-a-component)), then use it. Never style a one-off in a tool page.

## Concept

Signal is networks (connected nodes) plus insights (clarity, light). It is premium, modern, calm and fast.

- **Quiet where tools are used.** Tool pages are neutral, readable and fast. Color is for meaning, not decoration.
- **Expressive in a few brand moments.** The hero constellation and aurora, the command bar glass, the category bento grid, and the glow border of the main tool workspace card. Nothing else gets a glow, gradient or animation.

## Where things live

| What | Where |
|---|---|
| Tokens (color, type, radius, depth, motion) | `apps/web/src/styles/tokens.css` |
| Element defaults, focus ring, reduced motion | `apps/web/src/styles/base.css` |
| Every component style | `apps/web/src/styles/components.css` |
| Astro components (no JavaScript) | `apps/web/src/components/ui/*.astro` |
| React components (for islands) | `apps/web/src/components/ui/react/*.tsx` |
| Markup contract shared by both | `apps/web/src/components/ui/attrs.ts` |
| Icon paths | `apps/web/src/components/ui/icons.ts` |
| Category list | `apps/web/src/config/categories.ts` ([ADR 0030](adr/0030-category-config-and-flat-category-urls.md)) |
| Site name, tagline, launch flag | `apps/web/src/config/site.ts` |
| Site header and footer | `apps/web/src/components/layout/` |
| Page frame (skip link, header, main, footer) | `apps/web/src/layouts/Page.astro` |
| Style guide page | `apps/web/src/pages/design-system.astro` |

Styles live in **one** place, `components.css`. The Astro and React versions of a component only emit markup: the same class names, `data-*` attributes and ARIA. A test renders both and fails if they differ.

## Tokens

### How they are defined

`tokens.css` has four parts. All colors are OKLCH.

1. **`@theme static`**: values that are the same in both themes. The palette (`--color-indigo-500`, `--color-slate-900`, ...), radius, type scale, motion, brand gradient. Tailwind's default palette is removed on purpose.
2. **`@theme inline` (the bridge)**: turns each theme-switching token into a Tailwind utility (`--color-surface: var(--surface)` gives `bg-surface`).
3. **Light values** on `:root` and `[data-theme="light"]`: the runtime variables (`--surface`, `--fg`, `--brand`, ...).
4. **Dark values**, written **once** as the `theme-dark` utility, applied to `[data-theme="dark"]` and to `:root` when the theme is `system` and the OS prefers dark.

`tokens.test.ts` fails if any color token is missing from the bridge, the light block or the dark block, so the sets cannot drift apart.

### Using tokens

| Where | Use | Example |
|---|---|---|
| Page markup (Tailwind utilities) | theme utilities | `bg-surface text-fg border-border` |
| Component CSS | runtime variable | `background: var(--surface)` |
| Radius, type, motion | static tokens | `rounded-2xl`, `text-lg`, `var(--duration-base)` |

Use the runtime variable (`var(--surface)`), never the bridged `var(--color-surface)`: only the runtime variable is re-resolved inside a `data-theme` subtree.

Do not use Tailwind's `dark:` variant. Tokens already switch with the theme.

### Semantic tokens

| Group | Tokens |
|---|---|
| Surfaces | `bg`, `surface`, `surface-raised`, `surface-sunken`; `paper` and `paper-ink` are a document page, white with black ink in both themes |
| Borders | `border` (decorative), `border-strong` (control edges, 3:1) |
| Text | `fg`, `fg-muted`, `fg-subtle`, `inverse`, `inverse-fg` |
| Brand | `brand`, `brand-hover`, `brand-active`, `brand-fg` (button), `brand-ui`, `brand-ui-fg` (checked controls, progress), `brand-text` (links), `brand-soft`, `brand-soft-fg`, `ring` |
| Status | `success`, `warning`, `danger`, `info`, each with `-soft` (background) and `-text`; `danger-solid`, `danger-solid-hover`, `on-danger` for the danger button |
| Glass | `glass`, `glass-border` |
| Category accents | `cat-pdf`, `cat-image`, `cat-video-audio`, `cat-text`, `cat-calculators`, `cat-converters`, `cat-generators`, `cat-developer`, `cat-web-seo`, `cat-color-design`, `cat-date-time`, `cat-device-tests`, `cat-network` |

### Color rules

1. **No raw color values in components or pages.** No hex, `rgb()`, `hsl()`, `oklch()`, Tailwind palette classes (`bg-red-500`) or arbitrary color classes (`bg-[#fff]`). Only tokens. Raw values live in `tokens.css` alone.
2. **Category accents are small icon tints only.** Set `data-cat="pdf"` on a container and use the `.ni-icon-tint` chip. Never use an accent for text, backgrounds of large areas, borders or buttons.
3. **The brand gradient is for brand moments only** (hero glow, gradient borders). Never behind body text. Today only `.ni-workspace` uses it.
4. **Palette variables (`--color-*`) are for brand moments only** (aurora, constellation). Everything else goes through the semantic tokens.
5. **Text over the constellation is `--fg`.** The constellation sits behind hero text and can put a node under a letter, so its strength is capped by `--constellation-alpha`, and only `--fg` is guaranteed to stay at 4.5:1 there (`tokens.test.ts`). Do not set text inside a `<Hero>` in `--fg-muted` or `--fg-subtle` (`guards.test.ts`).
6. **Every text/background pair meets WCAG 2.2 AA**: 4.5:1 for body text, 3:1 for large text and UI parts. `src/lib/contrast-pairs.ts` lists the pairs; `tokens.test.ts` checks them in both themes; the style guide prints the measured ratios.

`guards.test.ts` enforces rules 1 to 5.

### Adding or changing a token

1. Add it to the bridge, the light block and the dark block (colors), or to `@theme static` (theme-independent).
2. If text or a UI part will sit on it, add the pair to `contrast-pairs.ts`.
3. Run `pnpm test`. Fix any contrast failure by changing the token, not the threshold.
4. Check it on `/design-system`.

## Typography

- **Geist** for UI and headings, **Geist Mono** for numbers, code and file sizes. Both are SIL Open Font License 1.1, self-hosted, variable weight 100 to 900, Latin subset.
- Use `font-mono tabular-nums` for numbers that line up (sizes, counts, prices).
- Fluid scale with `clamp()`: `text-xs`, `text-sm`, `text-base`, `text-lg`, `text-xl`, `text-2xl`, `text-3xl`, `text-4xl`, `text-display`. `h1` to `h4` are already styled. Display headings are bold with tight tracking.
- Body text is at least `text-base`. Use `text-sm` for secondary text and `text-xs` only for labels and badges.

## Shape, depth and motion

- **Radius:** `xs` to `3xl`, plus `full`. Cards use `2xl`; the workspace card uses `3xl`.
- **Depth:** `--shadow-xs` to `--shadow-lg`. In light mode they are subtle layered shadows; in dark mode they are a hairline border plus an inner glow. Use the token, never a hand-written `box-shadow`.
- **Glow border:** one treatment, `.ni-workspace`, reserved for the main tool workspace card. Do not reuse it.
- **Motion:** 120 to 250 ms (`--duration-fast`, `--duration-base`, `--duration-slow`), `--ease-standard` or `--ease-out-soft`. Animate only `transform`, `opacity` and color. All animation and transition is switched off under `prefers-reduced-motion` (`base.css`); you do not need to add anything.
- **Page transitions:** cross-page View Transitions are pure CSS (`@view-transition`), a progressive enhancement that older browsers ignore, with a `--duration-base` cross-fade. Do not add a JavaScript router for it. The thin navigation bar (`.ni-navbar`) is shown by the app shell script on a tap on an internal link (ADR 0072).
- **Press feedback:** every tappable shared component has an `:active` state in the press section at the end of `components.css`: a darker background (or the brand text colour for plain text links) at once, and `scale(0.97)` over `--duration-fast` only under `prefers-reduced-motion: no-preference`. The same section sets `touch-action: manipulation` and removes the grey tap flash, because the `:active` state replaces it. A new tappable component gets its selector added there, and `app-shell.test.ts` checks the list.

## Theme

- Follows the system by default. The toggle offers light, dark and system and stores the choice in `localStorage` (`ni-theme`).
- A tiny inline script in `<head>` (`Base.astro`) sets `data-theme` on `<html>` before first paint, so there is no flash of the wrong theme. It is static so Mission 12 can hash it for CSP. Do not add interpolation to it.
- `<html>` starts as `data-theme="system"`, so pages work without JavaScript.
- Any element can carry `data-theme="light"` or `data-theme="dark"` to force a theme for its subtree. The style guide uses this to show both themes at once.
- Add one `<ThemeToggle id="...">` per place it appears. Each toggle needs a unique `id`.

## Components

Import Astro components from `components/ui/`, React components from `components/ui/react`. A tool's
`ui.tsx` imports the React components as `@ui` (`import { Button, Textarea } from "@ui"`), an alias for
`components/ui/react/index.ts` set in `astro.config.mjs` and `tools/tsconfig.json`. Tool code uses
these components and the design tokens, and never styles a one-off (docs/adding-a-tool.md).
Every tool page downloads all of `@ui`. `BigScreen` and `useSecondScreen` are only for a few tools, so they come from
`@ui/big-screen` (`components/ui/react/big-screen.ts`), which only those pages load (ADR 0104).

`@ui` also exports three helpers that are not components, so every tool uses the same safe path
(ADR 0050, docs/tool-contract.md "Security"): `saveFile(data, name)` to give the visitor a file,
`setText(node, value)` to write visitor text outside React, and `safeUrl(value)` to turn a
visitor's URL into an `href` only when it is http, https or mailto. The design-system page's React
showcase has a "Download a sample file" button that the E2E tests click in every engine.
A worker tool also takes `createWorkerClient` and `WorkerJobError` from `@ui`, to send jobs to its
Web Worker (ADR 0051, docs/tool-contract.md "The worker runtime").

The clock tools share hooks from `@ui` (ADR 0088): `useNow`, `useRinger` (sounds at a set moment, also in a
background tab), `useScreenOn` (only on a page granted `screen-wake-lock`), `useFullScreen` and `useTabTitle`.

A preview that a worker makes while the visitor types uses `usePreview(run, input, deps)` and `useObjectUrl(picture)`
from `@ui` (ADR 0092). Never cancel the last preview for a new one: a worker still loading its fonts does not answer
in time, is terminated, and the new preview stops with it.

| Component | Astro | React | Notes |
|---|---|---|---|
| Button | `Button` | `Button`, `ButtonLink` | `variant` primary, secondary, ghost, danger; `size` sm, md, lg; `loading`. A label wraps only when it is wider than the box the button is in (ADR 0103) |
| Input, Textarea, Select | yes | yes | `id` is required. `label`, `hint`, `error` wire up `aria-describedby` and `aria-invalid` |
| Checkbox, Switch | yes | yes | Native inputs, so keyboard and screen readers work |
| DrawPad | markup only | `DrawPad` | A sheet to draw on (a signature): ink in the theme's text colour on transparent; a tool colours the shape as it needs. `handle` gives `canvas` and `clear()`; `onChange(hasInk)`. Drawing has no keyboard path: always offer a typed or uploaded option next to it |
| PageCanvas | markup only | `PageCanvas` | A page picture with items placed over it as fractions of the page (`x`, `y`, `width`, `height` from 0 to 1, top left). Each item is a button: drag it, or move it with the arrow keys (Shift for ten steps) and remove it with Delete or Backspace; `onMove`, `onDelete`, `onSelect`. With `onResize(id, width, height)` the selected item also has a handle at its corner, and Alt with an arrow key resizes it. The page is a size container, so item text sized in `cqw` scales with it. `mode="draw"` reports strokes with `onStroke(points)`; drawing has no keyboard path, so offer other items too. First used by Edit PDF |
| MarkedPage | yes | `MarkedPage` | A page picture with highlighted places, for a tool that shows what changed on it. `id`, `label` and `alt` are required; `marks` are `{ x, y, width, height, tone, active? }` in fractions of the page, and `tone` is `added`, `removed` or `changed`. Each tone has a line as well as a tint. The marks are drawn and never focused, so the tool must say in text what each one is. First used by Compare Two PDFs |
| ChartView | markup only | `ChartView` | A chart as a picture to zoom and move around in, with its boxes as buttons over it. `width` and `height` are the chart's size in points; `boxes` are `{ id, label, x, y, width, height }` in fractions of it. One box takes Tab, the arrow keys go to the nearest box that way, and `onSelect(id)` says which. The tool must offer another way to choose a box that is too small to hit, such as a Select. First used by Org Chart Maker (ADR 0096) |
| PaperFields, ChartButtons | no | `PaperFields`, `ChartButtons` with `useChartFiles` | Saving a chart: the paper and which way it is turned, with a warning when the smallest letters would be too small to read on it, and the buttons that make the files. `useChartFiles` runs one job at a time with progress, Cancel and a message; each offer is `{ label, make }`, where `make` gives `{ data, name, words }`. Forms of the components above with no style of their own. First used by Org Chart Maker (ADR 0096) |
| BackdropFields | no | `BackdropFields` | The choices of a background and a window frame around a picture, for a tool that draws with `@networksinsights/tool-sdk/backdrop`: `value` is a `BackdropChoice`, and `fromPicture` offers the colours of the picture itself. A form of the components above with no style of its own. First used by Screenshot Beautifier (ADR 0099) |
| CellGrid | markup only | `CellGrid` | A table whose cells are chosen: `columns`, `rows` of `{ name, note?, cells }`, and cells of `{ title, label, lines?, warning?, fixed? }`. One cell takes Tab and the arrow keys go from cell to cell, over `fixed` ones. A `warning` has a bar as well as a colour, and the `label` must say it. First used by School Timetable Maker (ADR 0096) |
| ClockFace | yes | `ClockFace` | Large mono digits with a label, a note and controls: a countdown, a stopwatch or a clock. The digits scale with the face, also in full screen (`useFullScreen(id)`). `tone="ringing"` when the time is up; say it in `note` too |
| BigScreen | no | `BigScreen` | A stage that sits in the page or fills the window, for something read from across a room: a scoreboard, a quiz. `filled` opens it above the page and asks for full screen where the browser has it; on an iPhone it fills the window. `onLeave` is called when the visitor leaves with Esc. The stage is a size container: size what is on it in `cqw` and `cqh`. The button that opens it has the id `<id>-toggle`, which gets the focus back. First used by Live Scoreboard (ADR 0104) |
| useSecondScreen | no | `useSecondScreen` | The same tool in a second window for a projector, at `#screen`: the first window sends what to show, the second shows it and passes key presses back. Nothing leaves the browser. First used by Live Scoreboard (ADR 0104) |
| Badge | yes | yes | `tone` neutral, brand, success, warning, danger, info |
| Card | `Card` (`href` for a link) | `Card`, `CardLink` | |
| Tabs | `Tabs` + `TabPanel` | `Tabs` | WAI-ARIA Tabs: arrow keys, Home, End, roving tabindex |
| Tooltip | yes | yes | The trigger must carry `aria-describedby={id}`. Esc dismisses |
| Kbd, Alert, Progress, Skeleton | yes | yes | Progress needs a `label` |
| Dropzone | yes | yes | The file input of a tool. The real `<input type="file">` keeps it keyboard accessible. The React version takes dropped and picked files and calls `onFiles(files)`; it shows `active` while files are dragged over it. It never reads or checks the files: the tool does, against its manifest limits. `id` names the input |
| ListInput | markup only | `ListInput` with `useListInput` | A list from the visitor: pasted text, or an Excel or CSV file. `useListInput({ open, parse })` gives `rows` (without the headings), `names` (one for each column) and the `state` to hand to `ListInput`; `open` reads the file in the tool's worker with `@networksinsights/tool-sdk/list-file`, `parse` turns pasted text into rows. First used by Barcode Generator |
| LabelSheetFields | no | `LabelSheetFields` | Which sheet of labels to print on: a listed one or typed measurements, the label to start at, and a shift in millimetres. A form of the components above with no style of its own. The state is a `SheetChoice` of `@networksinsights/tool-sdk/label-sheets` (`firstChoice`, `resolveSheet`, `testPage`). First used by Barcode Generator |
| SavedWorkBar | no | `SavedWorkBar` with `useSavedWork` | Work a visitor comes back to: kept in this browser through the tool's `openDeviceStore`, with Undo and Redo, a file to save and open, and deleting it. `useSavedWork({ store, tool, version, empty, read, fileName })` gives `work`, `change(next, key?)` (changes in a row with one `key` are one step of Undo), `ready` and the `bar` to hand on. `read` builds the work from a file field by field with `@networksinsights/tool-sdk/saved-work` and throws `BadWork`. A form of the components above with no style of its own. First used by Org Chart Maker (ADR 0096) |
| ThemeToggle | yes | no | Uses the head script |
| Icon | yes | yes | Decorative (`aria-hidden`). Put the meaning in text |
| ToolWorkspace | yes | yes | Glow border, dropzone, actions, result, privacy badge. The actions and result areas render only when something fills them, so a tool page can use the card as a shell around its island. `privacy` and `privacyOnDevice` come from the tool's runtime and are never written by hand (ADR 0034); the default is the on-device statement. `tool` (the tool's id, set by the tool page) marks the card for the one tool-used analytics event (ADR 0051) |
| CommandBar, Hero, Constellation, BentoGrid, CategoryTile | yes | no | Signature elements. `CommandBar` with `href` is a real link, and the trigger of the search dialog: without JavaScript it goes to all tools; with it a click, a tap, Ctrl+K, Cmd+K or "/" opens the dialog. Its Ctrl+K hint is hidden by CSS until the page has scripts. `CategoryTile` without `count` says "Coming soon" and never shows a number |
| SearchDialog | yes | no | The instant-search dialog, rendered once by `layouts/Base.astro` and never by a page. A native `<dialog>` (shut, so absent without JavaScript) with a WAI-ARIA combobox and listbox, the categories, and three honest messages (No tools yet, No results, Could not load). It also carries the one deferred search loader script (ADR 0046). Results are built by `lib/search/search-ui.ts` as text nodes, never markup. The active result has a ring as well as a tint. The matched text is bold and underlined, so its contrast is the text's own. The panel has no shadow and the backdrop no blur: both were repainted on every keystroke (ADR 0046) |
| ToolFilter | yes | no | The filter box of the all-tools page. Hidden until the page has scripts (`html[data-theme-js]`); the full list is always in the HTML. Needs `[data-ni-filter-list]` and `[data-ni-filter-group]` around the list it filters |
| InstallButton, InstallDialog | yes | no | The "Install app" control (ADR 0072). `InstallButton` is hidden in the HTML and shown by the app shell script (`lib/pwa/app-shell.ts`) only where this browser can install the site; `demo` shows a copy the script leaves alone, for the style guide. `InstallDialog` is rendered once, by `components/layout/AppShell.astro`: a native `<dialog>` with one set of steps per platform, shown by `data-platform` |
| Wordmark | yes | no | Constellation mark and the site name, from `config/site.ts` |
| SkipLink | yes | no | First focusable element of a page; its target is `<main id="main" tabindex="-1">` |
| Breadcrumbs | yes | no | `items`: the last one is the current page and not a link |
| PageHeader | yes | no | The page's one H1 and an intro; `level={2}` only when shown as an example inside another page |
| EmptyState | yes | no | The honest "nothing here yet" box; `actions` slot for links |
| LinkList | yes | no | Wrapping pill links, for example the category links in an empty state |
| FactList | yes | no | A definition list in a grid of cells, the "Quick facts" of a tool page. `items` are `{ label, value, datetime? }`; every value comes from data, never from copy typed into a page (ADR 0044) |
| ToolCardList | yes | no | The grid of tool cards on All tools, a category page and a tool's related links. Each card is one link: the category icon chip (the only use of the accent), the name, a Beta badge for a beta tool, and the summary. `items` are `ToolCardItem`s from `toolCardItem(tool)` in `lib/registry/cards.ts`, so every value comes from the manifest. `label` names the list when no heading does. The rows are `li > a`, which the /tools/ filter relies on |
| MatchText | yes | yes | Read-only text with its matched runs highlighted, for a tool that shows where a pattern hits. `id` and `label` are required; `segments` are `{ text, match? }` in order, and a segment with `match` (its number, set as `data-match`) is drawn as a `<mark>`. Neighbouring matches alternate tones and every match is underlined. Text is rendered as text nodes, never markup. It is a `<figure>` whose `<figcaption>` is the label; the text wraps, so it never scrolls on its own |
| DataTable | yes | yes | A table of figures, such as the month-by-month schedule of a loan. `id` (the table), `label`, `columns` (header texts) and `rows` (arrays of already formatted strings) are required. The first cell of each row is its row header, left-aligned; the other cells are right-aligned figures in tabular numerals, unless `align` gives each column `start` (text) or `end` (figures). The box scrolls inside the page, keeps its header row in view, and takes keyboard focus so it can be scrolled without a mouse. Text is rendered as text nodes, never markup. It draws every row it is given, so a tool caps how many it passes. `phone` says how it fits a phone (ADR 0103): `wrap` breaks long values, for a table of a name and a value; `stack` shows each row as a block with its column's name before each value, for three or four columns whose answers would be off the screen. Without it, and on wider screens always, it is the plain table |
| DiffView | yes | yes | Two texts compared line by line, for a tool that shows what changed. `id` and `label` are required; `rows` are `{ kind, text, oldLine?, newLine? }` in order, and `kind` is `added` (green), `removed` (red) or `same` (grey). Every line also has a sign and a hidden word for screen readers, so it is not told by color alone. Text is rendered as text nodes, never markup, and long lines wrap. It is a `<figure>` whose `<figcaption>` is the label; it draws every row it is given, so a tool caps how many it passes |
| StatGrid | yes | yes | Live numbers with a label, in a grid of cells: the results of a counting tool. `items` are `{ label, value, id? }`; `value` arrives formatted, `id` becomes `data-stat` for tests. The label is the `<dt>` and comes first in reading order; the number shows above it in Geist Mono |
| FileResult, FileResultList | yes | yes | One row per file a tool worked on: a preview (a `blob:` URL of the visitor's own file, with `previewAlt`) or, without one, an `icon` (default `image`; `pdf` for documents), the name, one line of facts in Geist Mono (`meta`), a status in the children (progress, a message) and `actions` (download). `state` is waiting, working (`aria-busy`), done or error. The list takes a `label` |
| SiteHeader, SiteFooter | yes | no | Live in `components/layout/`, built from the configs. Use them only through `layouts/Page.astro` |

Long-form text (About, Privacy, Terms) sits in a `<div class="ni-prose">`. The mobile menu is a native `<details>`, so it needs no JavaScript and works on Safari 16.4; it closes through its summary only.

### Content rule

Never invent content. No fake counts, ratings, testimonials or claims, in components, demos or copy ([AGENTS.md](../AGENTS.md)). With no data a component says so honestly (a tile says "Coming soon", a list shows an empty state).

The privacy badge text is fixed: "Runs in your browser — files never leave your device".

### Accessibility checklist

Every component must have: a visible focus ring (from `base.css`, do not remove it), full keyboard support, correct ARIA per the WAI-ARIA Authoring Practices, target size of at least 24 by 24 CSS pixels, and no information conveyed by color alone. `/design-system` runs an axe scan in both themes in CI with zero violations allowed.

### Adding a component

1. Write its styles in `components.css`, inside `@layer components`, with tokens only.
2. Put its markup contract (class name, `data-*`, ARIA) in `attrs.ts`.
3. Build the Astro component and the React component; both call the helper from `attrs.ts`. Do not add a `<style>` block to a shared component.
4. Add a case to `parity.test.ts`.
5. Show it, with every state, on `/design-system`.
6. Update the table above.

## What the tests enforce

| Test | Guarantees |
|---|---|
| `color.test.ts` | The OKLCH to sRGB converter matches browser engines and published references |
| `tokens.test.ts` | Light and dark parity, gamut, WCAG contrast of every pair |
| `guards.test.ts` | No raw colors, gradient and accent rules, one style source |
| `parity.test.ts` | Astro and React emit the same markup |
| `Base.test.ts` | Theme script, `color-scheme` meta, `theme-color` metas, robots meta |
| `config/*.test.ts`, `components/shell.test.ts` | Site and category configs are valid and collide with no page; header, footer, tile and command bar rules |
| `e2e/design-system.spec.ts` | No console errors, axe zero violations in light and dark, reduced motion, toggle persistence, theme before first paint |
| `e2e/budgets.spec.ts` | CSS size, font preloads, on a page with no island only the theme script and the search loader (at most 2 KB gzip) and no search request before intent, CLS, LCP |
| `e2e/search.spec.ts` | Search in three engines: open by click, tap, Ctrl+K, Cmd+K and "/"; keyboard use, Esc and focus return; safe highlighting; every state; axe with the dialog open in light and dark; nothing loads before intent; keypress to results at 1,000 tools; the /tools/ filter with and without JavaScript |
| `lib/search/*.test.ts`, `scripts/search-loader.test.ts` | The engine and its ranking, highlight safety, the index, the dialog markup, the loader's source and its built size |
| `e2e/site.spec.ts` | Every page in light and dark: status, one H1, no console errors, axe zero violations, noindex, title |
| `e2e/keyboard.spec.ts` | Skip link, header keyboard use, mobile menu without JavaScript |
| `e2e/links.spec.ts` | Every internal link returns 200 directly; titles and descriptions are unique |
| `e2e/seo.spec.ts` | Chromium only: canonical, Open Graph and Twitter/X tags, structured data against the DOM, share images (PNG, 1200 by 630), robots.txt, sitemaps and llms.txt for the current launch flag |

## Budgets

| Budget | Limit |
|---|---|
| Design CSS on `/design-system` | 30 KB compressed |
| Preloaded font files | 2 (today: 1) |
| JavaScript on a page with no island | the inline theme script and one deferred search loader, at most 2 KB gzip (ADR 0046); nothing of search is fetched before intent |
| Search module, on demand | 4.6 KB gzip today; the engine alone must stay under 15 KB gzip |
| CLS on `/design-system` | at most 0.1 (Core Web Vitals "good") |

## Browser support

The floor is set by Tailwind CSS v4: Chrome 111, Safari 16.4, Firefox 128. See ADR 0028. Everything above that floor is a progressive enhancement (View Transitions, `backdrop-filter`, `prefers-reduced-transparency`).
