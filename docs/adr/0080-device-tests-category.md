# 0080. A twelfth category: Device tests

Status: Accepted; its home grid is chosen again by [0081](0081-network-and-email-category.md)
Date: 2026-12-12
Amends: [ADR 0030](0030-category-config-and-flat-category-urls.md) (eleven categories become twelve)

## Context

ADR 0030 fixed eleven categories in `apps/web/src/config/categories.ts`. Adding one is one entry there, plus its colour token and its icon, which the tests check.

Webcam Test fits none of the eleven. It processes no file and converts, calculates and generates nothing: it checks that a piece of hardware works. The owner approved a new category for it, which will also hold the tests that belong with it later (microphone, keyboard, speakers, dead pixels). A tool is never added only to fill it.

## Decision

- **The category.** `id` `device-tests`, name "Device tests", page `/device-tests/`, structured-data category `UtilitiesApplication`. Its wording says only what the category does today. It is updated when a tool adds a device.
- **The accent.** `--cat-device-tests` uses hue 115, the widest gap left between the existing hues (date-time is 90, generators is 140). Light theme `oklch(0.5 0.11 115)` (0.113 is the most chroma sRGB holds at that lightness and hue), dark theme `oklch(0.79 0.14 115)`. `tokens.test.ts` holds it to the same contrast as every accent, in both themes.
- **The icon.** `device-tests`, a webcam: a lens on a stand, drawn in the icon set's 24-unit strokes. The existing `monitor` icon belongs to the theme switch and is not reused.
- **The home grid.** The bento grid is four columns, with wide tiles spanning two. Twelve tiles fill it evenly with four wide and eight narrow (16 cells, as before), so Date and time becomes a narrow tile. The design-system page uses the same set.

## Consequences

- One more category page, share image and sitemap entry, all generated from the config.
- The page lists one tool at first, and its count says so.

## Revisit when

- The categories pass sixteen, or the grid's shape changes: choose the wide tiles again.
