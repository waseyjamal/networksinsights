# 0081. A thirteenth category: Network and email tools

Status: Accepted
Date: 2026-12-13
Amends: [ADR 0030](0030-category-config-and-flat-category-urls.md) (twelve categories become thirteen), [ADR 0080](0080-device-tests-category.md) (the home grid's wide tiles)

## Context

Three approved tools look at how the internet delivers a domain and its email: DNS Lookup, SPF/DKIM/DMARC Checker and Email Header Analyzer. They are not developer tools in the sense of that category (formatting and decoding code and data). They are not Web and SEO tools either, which look at pages. The owner approved a new category for them. A tool is never added only to fill it.

## Decision

- **The category.** `id` `network`, name "Network and email tools", page `/network-tools/`, structured-data category `UtilitiesApplication`. Its intro says that the DNS tools send the names a visitor looks up to a public DNS service, and that the header analyzer sends nothing (ADR 0082).
- **The accent.** `--cat-network` uses hue 5, the widest gap left between the existing hues (color-design is 345, pdf is 25). Light theme `oklch(0.52 0.19 5)`, dark theme `oklch(0.76 0.15 5)`, matching its two neighbours' lightness and chroma. `tokens.test.ts` holds it to the same gamut and contrast as every accent, in both themes.
- **The icon.** `network`, a globe, drawn in the icon set's 24-unit strokes. The privacy badge of a tool that sends to an outside service uses it too (ADR 0082).
- **The home grid.** Thirteen tiles fill the four-column grid evenly with three wide and ten narrow (16 cells), so Color and design becomes a narrow tile. The design-system page uses the same set.

## Consequences

- One more category page, share image and sitemap entry, all generated from the config.

## Revisit when

- The categories pass sixteen, or the grid's shape changes: choose the wide tiles again.
