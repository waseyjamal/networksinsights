# 0075. Security updates of 2026-12, and no audit overrides or ignores left

Status: Accepted; three css-what advisories are ignored until 2027-01-08 by [0078](0078-css-what-audit-ignore.md), and six domutils advisories by [0089](0089-domutils-audit-ignore.md)
Date: 2026-12-07
Supersedes: [ADR 0059](0059-http-cache-semantics-audit-ignore.md) and [ADR 0071](0071-http-cache-semantics-recheck.md) (the ignore), and closes the overrides of [ADR 0056](0056-devalue-override.md), [ADR 0065](0065-source-map-js-and-smol-toml-overrides.md) and [ADR 0067](0067-sharp-override.md)

## Context

From 2026-10-26 the weekly `supply-chain` workflow failed, and so did the `supply-chain` job of every pull request and of the push to `main` on 2026-11-10. While it fails, `deploy` does not run. On 2026-12-07 `pnpm audit --audit-level low` reported 34 advisories (12 high, 17 moderate, 5 low), all with patched versions:

- `vite` 8.3.0 (6 advisories, launch-editor and the dev server), through `astro`, `vitest` and `@vitejs/plugin-react`
- `@vitest/mocker` 5.0.1 (2), through `vitest`
- `astro` 7.3.2 (3: View Transitions CSS injection, dynamic tag name attributes, the `@astrojs/node` image endpoint)
- `zod` 4.6.5 and 3.25.76 (1, high: memory use on oversized constrained collections), direct and through `astro` and `lighthouse > puppeteer-core > chromium-bidi`
- `undici` 7.29.1 (8), through `wrangler > miniflare`, and 8.10.2, through `astro > unifont`
- `ws` 7.5.13 (1, high), through `lighthouse`
- `fast-uri` 3.1.8 (4), through `lighthouse` and `@astrojs/check`

The site does not use the affected features: no tool has the `server` runtime, there is no `@astrojs/node`, and no page uses View Transitions. `vite`, `undici`, `ws` and `fast-uri` run only at build, test or deploy time. `zod` does run in the browser, where it validates the visitor's own input in the visitor's own tab.

Separately, the ignore of GHSA-ch52-4w7c-c8xp (`http-cache-semantics`) passed its re-check date of 2026-11-16 (ADR 0071), so `scripts/audit-ignores.test.ts` failed as designed. GitHub withdrew that advisory on 2026-10-28 because "it's not a valid vulnerability" (https://github.com/advisories/GHSA-ch52-4w7c-c8xp).

## Decision

Update the direct dependencies that carry the fixes, to exact versions past the three-day `minimumReleaseAge`:

| Package | From | To | Fixes |
|---|---|---|---|
| `astro` | 7.3.2 | 7.4.14 | astro, and brings `vite` 8.4.1, `zod` ^4.6.7, `undici` 8 through `unifont` |
| `@astrojs/mdx` | 8.0.1 | 8.1.6 | keeps step with astro |
| `vitest` | 5.0.1 | 5.1.2 | `@vitest/mocker` |
| `zod` (web, tool-sdk, tools, scripts) | 4.6.5 | 4.6.7 | zod |
| `wrangler` | 4.133.0 | 4.171.0 | pins `undici` 7.30.2 |
| `lighthouse` | 13.5.0 | 13.7.0 | drops `ws` 7 and the `zod` 3 chain |

Then refresh, within their existing ranges and nothing else, the indirect versions the lockfile still held: `vite` 8.4.1 (`@vitejs/plugin-react` asks for `^8.0.0`), `zod` 4.6.7 (`chromium-bidi` asks for `^4.6.5`), `undici` 8.14.0 (`unifont` asks for `^8.0.0`) and `fast-uri` 3.1.9 (`ajv` asks for `^3.0.1`), with `pnpm update -r --depth Infinity vite zod undici fast-uri`.

Delete every entry of `overrides` in `pnpm-workspace.yaml`. Each parent now asks for a range that the patched version satisfies, or pins it exactly, and the lockfile holds the patched version:

- `devalue@5.9.2`: `@astrojs/react` 7.0.0 asks for `^5.9.4`; astro 7.4.14 and `@astrojs/vite-plugin-astro` ask for `^6.0.4`.
- `source-map-js@1.2.1`: its dependants (`@tailwindcss/node`, `css-tree`, `magicast`, `postcss`) ask for `^1.0.1`, `^1.2.1` or `^1.2.4`; the lockfile holds 1.2.2 and 1.3.0.
- `smol-toml@1.8.0`: `@astrojs/internal-helpers` 0.11.0 asks for `^1.6.0` and the others for `^1.9.1`; the lockfile holds 1.9.0 and 1.9.1.
- `sharp@0.35.4`: miniflare 5.20261201.0-beta pins exactly 0.35.5; astro asks for `^0.35.4` and the lockfile holds 0.35.5.
- `undici@7.29.0`: wrangler 4.171.0 pins 7.30.2, so the override matched nothing.

Delete the `auditConfig` ignore of GHSA-ch52-4w7c-c8xp, and its date in `scripts/audit-ignores.test.ts`. The test stays: a future ignore needs an owner-approved ADR and a re-check date there.

## Consequences

- `pnpm audit --audit-level low` reports no known vulnerabilities, with no override and no ignore. `pnpm install --frozen-lockfile` and `pnpm check:licenses` pass.
- `wrangler` moves up 38 minor versions. Wrangler deploys production and runs `wrangler dev` for the E2E header tests. The pull request's `e2e` and `preview` jobs exercise both before `main` uses it.
- The lockfile still resolves `devalue` 5.9.4, `source-map-js` 1.2.2, `smol-toml` 1.9.0 and `sharp` 0.35.5. A future update can only move them up within their ranges, and `pnpm audit` in CI fails if one is ever vulnerable again.
- `wrangler` 4.171.0 brings `node-domexception` 1.0.0 (through `cloudflare > formdata-node`), which npm marks deprecated. It has no advisory and runs only in wrangler.
- Wrangler 4.171.0 starts two workerd processes and writes more local state (`.wrangler/state/v3`). On Windows, `apps/web/src/lib/security/override.slow.test.ts` then failed in its cleanup about once in eight runs (`EPERM` on its temp folder; Linux CI is not affected). The test now waits for `taskkill` to return, and retries the whole removal, because `rmSync`'s own retries repeat only the last `rmdir` and never remove files added meanwhile. The figures stay 20 tries 250 ms apart, and no assertion changed: measured 12 passes in 12 runs after the fix, and 2 in 2 on wrangler 4.133.0 before the update.
- `scripts/lockfile-diff.test.ts` read the real lockfile with astro's version written into the test. It now takes the version from `apps/web/package.json`, so the next astro update does not break it.

## Revisit when

`pnpm audit` reports a new advisory. Update the direct dependency that carries the fix first. Only if none has it, add an exact override with its own ADR, as ADR 0067 did.
