# 0078. Ignore the three css-what advisories until svgo supports css-what 8

Status: Accepted
Date: 2026-12-11
Amends: [ADR 0075](0075-security-updates-and-no-audit-exceptions.md) (no audit ignores left)

## Context

On 2026-12-10 GitHub published three moderate advisories for `css-what`:

- [GHSA-2xp8-p559-r942](https://github.com/advisories/GHSA-2xp8-p559-r942): deeply nested selectors overflow the parser's call stack.
- [GHSA-4x64-245j-54h4](https://github.com/advisories/GHSA-4x64-245j-54h4): raw CSS delimiters in selectors are accepted and written back out (CSS injection in consumers).
- [GHSA-9j36-46c5-8qff](https://github.com/advisories/GHSA-9j36-46c5-8qff): serializing deeply nested selector ASTs exhausts the call stack.

The next run on `main`, for #91 (run 48719250062), failed `pnpm audit` in `supply-chain`. So `deploy` did not run, and nothing can deploy while it fails.

Each advisory affects only "applications that pass untrusted selectors" to `css-what`. Here, `css-what` 7.0.0 is installed only through `astro` 7.4.14 > `svgo` 4.1.0 (directly and through `css-select` 6.0.0). Astro loads `svgo` lazily, and only when an SVG optimizer is configured (`astro/dist/assets/svg/svgo.js`). `apps/web/astro.config.mjs` configures none. So `svgo` and `css-what` are never run, at build time or anywhere else. Nothing from either is in the build: `apps/web/dist` has no `css-what` code.

The fix is only in `css-what` 8.1.0, published 2026-12-02. There is no 7.x patch: every version from 3.0.0 up to 8.1.0 is affected. `svgo` 4.1.0, the latest, asks for `css-what` ^7.0.0 and `css-select` ^6.0.0, and its main branch still did on 2026-12-11. No update of `astro` or `svgo` can bring in the fix.

## Decision

`auditConfig.ignoreGhsas` in `pnpm-workspace.yaml` lists the three advisories. `scripts/audit-ignores.test.ts` gives each the re-check date **2027-01-08**, and fails once that date has passed.

ADR 0075 prefers an exact override when no parent carries the fix. An override is not used here. It would force `css-what` 8, a new major version, under `svgo`, which was not written or tested for it. And it would only quiet the audit for code that never runs. The ignore says what is true: the advisory exists, and it does not reach this site.

## Consequences

- `pnpm audit --audit-level moderate` passes again, reporting "3 ignored: 3 moderate", so `deploy` runs.
- The advisories stay visible in GitHub's Security tab.
- `pnpm audit` still fails on any other advisory, including a new one in `css-what` or `svgo`.
- If the site ever configures Astro's SVG optimizer, these advisories apply to the SVG files it optimizes. Those are our own files, not visitor input, but the ignore must be read again first.

## Revisit when

- **By 2027-01-08**, when the test fails. If `svgo` or `astro` then pulls in `css-what` 8.1.0 or later, update and remove the ignore and its dates. If not, set a new date in a new ADR, with the state of `svgo` at that time.
- Dependabot offers a `svgo` or `astro` version that depends on `css-what` ^8.1.0.
- An SVG optimizer is added to `astro.config.mjs`.
