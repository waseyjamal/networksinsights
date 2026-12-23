# 0089. Ignore six domutils advisories until svgo can use domutils 4.1

Status: Accepted
Date: 2026-12-23
Amends: [ADR 0075](0075-security-updates-and-no-audit-exceptions.md) (no audit ignores left), as [ADR 0078](0078-css-what-audit-ignore.md) did for css-what

## Context

On 2026-12-23 `pnpm audit` began to report six advisories for `domutils`, two high and four moderate:

| Advisory | Severity | What it says |
|---|---|---|
| [GHSA-42h4-gpjh-8xhf](https://github.com/advisories/GHSA-42h4-gpjh-8xhf) | high | Many nodes cause excessive CPU use in `removeSubsets()` |
| [GHSA-67qx-9g9r-35qr](https://github.com/advisories/GHSA-67qx-9g9r-35qr) | high | Nested feed items multiply media objects in `getFeed()` |
| [GHSA-qx47-vpjg-465w](https://github.com/advisories/GHSA-qx47-vpjg-465w) | moderate | `find()` and `findAll()` take quadratic time on deeply nested documents |
| [GHSA-f3vc-4w2g-4762](https://github.com/advisories/GHSA-f3vc-4w2g-4762) | moderate | Text extraction overflows the call stack on deeply nested documents |
| [GHSA-5pwf-qwq7-cwxj](https://github.com/advisories/GHSA-5pwf-qwq7-cwxj) | moderate | `findOne()`, `existsOne()` and `getElementById()` overflow the call stack |
| [GHSA-pvqx-4ghw-x6gp](https://github.com/advisories/GHSA-pvqx-4ghw-x6gp) | moderate | Comparing the positions of deeply nested nodes takes quadratic time |

All six are denial of service by a hostile document. They fail `supply-chain` on every pull request and on `main`, so nothing can deploy.

`domutils` 3.2.2 is installed only through `astro` 7.4.14 > `svgo` 4.1.0 > `css-select` 6.0.0. This is the path of ADR 0078, checked again on 2026-12-23: Astro imports `svgo` lazily, only when an SVG optimizer is configured, and `apps/web/astro.config.mjs` configures none. So `domutils` never runs, and `apps/web/dist` holds none of its code.

The fix is only in `domutils` 4.1.0 and later. `svgo` 4.1.0 is the latest and asks for `css-select` ^6.0.0; only `css-select` 7.0.0 moved to `domutils` 4. The latest `astro`, 7.5.3, still asks for `svgo` ^4.1.0. No update brings in the fix.

## Decision

`auditConfig.ignoreGhsas` in `pnpm-workspace.yaml` lists the six advisories. `scripts/audit-ignores.test.ts` gives each the re-check date **2027-01-08**, the date of ADR 0078, so the whole `svgo` path is looked at once.

No override is used, for the reason ADR 0078 gives: it would force a new major version under packages not written for it, to quiet the audit for code that never runs.

## Consequences

- `pnpm audit --audit-level moderate` passes again and reports nine ignored advisories.
- It still fails on any other advisory, including a new one in the same packages.
- If an SVG optimizer is ever configured, this ADR and ADR 0078 must be read again first.

## Revisit when

- **By 2027-01-08**, when the test fails. Remove the ignores if `svgo` or `astro` then brings in `domutils` 4.1.0 or later; if not, set a new date in a new ADR.
- Dependabot offers a `svgo` or `astro` version that does.
- An SVG optimizer is added to `astro.config.mjs`.
