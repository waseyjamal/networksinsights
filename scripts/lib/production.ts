// `pnpm check:production`: does the live site behave the way the SEO work assumes? (ADR 0038,
// ADR 0040, docs/runbooks/seo-redirects.md.) It makes real requests, so it takes a `fetch`, and
// the tests give it a fake one.
//
// The most important check is the redirect: a request for /tools must be answered with a
// permanent redirect (301 or 308) to /tools/. Cloudflare's own trailing-slash redirect is a 307,
// which search engines treat as temporary, so a dashboard rule has to replace it, and nothing else
// can prove that rule exists.
//
// Since Mission 12 it also checks every security and cache header (production-headers.ts). With
// --preview it checks a preview deployment instead: the same headers plus X-Robots-Tag: noindex,
// and no redirect, because the redirect rule belongs to the production zone.

import { LAME_BASE } from "../../apps/web/src/config/lame";
import { LIBHEIF_BASE } from "../../apps/web/src/config/libheif";
import { MODELS, modelBase } from "../../apps/web/src/config/models";
import { ONNXRUNTIME_BASE } from "../../apps/web/src/config/onnxruntime";
import { PDFJS_BASE } from "../../apps/web/src/config/pdfjs";
import { SEVEN_BASE } from "../../apps/web/src/config/seven";
import { site } from "../../apps/web/src/config/site";
import { TESSERACT_BASE } from "../../apps/web/src/config/tesseract";
import { headerChecks, type OverridePage } from "./production-headers";

export interface ProductionOptions {
  /** The site to check. Defaults to the production domain. */
  base?: string;
  /** Whether the site is launched (config/site.ts). Decides what robots.txt must say. */
  launched?: boolean;
  /** A preview deployment on workers.dev rather than production (ADR 0048). */
  preview?: boolean;
  fetchFn?: typeof fetch;
  /** Tool pages with a security override; the CLI reads them from the manifests. */
  overridePages?: readonly OverridePage[];
}

export interface Check {
  name: string;
  ok: boolean;
  /** What was seen, so a failure says what to fix. */
  detail: string;
}

const PERMANENT = new Set([301, 308]);

/** A request that never follows a redirect, so the redirect itself can be read. */
const get = (fetchFn: typeof fetch, url: string) =>
  fetchFn(url, {
    redirect: "manual",
    headers: { "user-agent": "networksinsights-post-deploy-check" },
  });

type Add = (name: string, ok: boolean, detail: string) => void;

async function checkRedirect(fetchFn: typeof fetch, base: string, add: Add): Promise<void> {
  const slashless = await get(fetchFn, `${base}/tools`);
  const location = slashless.headers.get("location") ?? "";
  const target = location.startsWith("/") ? `${base}${location}` : location;
  add(
    "/tools redirects permanently to /tools/",
    PERMANENT.has(slashless.status) && target === `${base}/tools/`,
    `answered ${slashless.status}${location ? ` with Location: ${location}` : " with no Location"}. Expected 301 or 308 to ${base}/tools/. A 307 is Cloudflare's built-in redirect: create the rule in docs/runbooks/seo-redirects.md.`,
  );
}

export async function runProductionChecks(options: ProductionOptions = {}): Promise<Check[]> {
  const base = (options.base ?? site.url).replace(/\/$/, "");
  const launched = options.launched ?? site.launched;
  const fetchFn = options.fetchFn ?? fetch;
  const preview = options.preview ?? false;
  const checks: Check[] = [];
  const add = (name: string, ok: boolean, detail: string) => checks.push({ name, ok, detail });

  // 1. The slashless URL redirects permanently to the slash URL. Production only: the rule lives
  // in the production zone, and a preview on workers.dev keeps Cloudflare's own redirect.
  if (!preview) await checkRedirect(fetchFn, base, add);

  // 2. The redirect leaves everything that should not redirect alone.
  for (const path of ["/", "/tools/", "/favicon.ico", "/robots.txt"]) {
    const response = await get(fetchFn, `${base}${path}`);
    add(
      `${path} answers 200 with no redirect`,
      response.status === 200,
      `answered ${response.status}`,
    );
  }

  // 3. An unknown page is a real 404, with the noindex page.
  const missing = await get(fetchFn, `${base}/this-page-does-not-exist/`);
  add("an unknown page answers 404", missing.status === 404, `answered ${missing.status}`);

  // 4. robots.txt says what the launch flag says.
  const robots = await (await get(fetchFn, `${base}/robots.txt`)).text();
  const advertises = /^Sitemap:\s*https:\/\/networksinsights\.com\/sitemap-index\.xml\s*$/im.test(
    robots,
  );
  add(
    `robots.txt ${launched ? "names the sitemap" : "does not advertise a sitemap"}`,
    advertises === launched,
    launched ? "no Sitemap line" : "a Sitemap line is there before launch",
  );

  // 5. The home page names the production domain as its canonical, whatever host was asked.
  const home = await (await get(fetchFn, `${base}/`)).text();
  const canonical = /<link rel="canonical" href="([^"]*)"/.exec(home)?.[1];
  add(
    "the home page's canonical is the production home page",
    canonical === `${site.url}/`,
    `canonical is ${canonical ?? "missing"}`,
  );

  // 6. The search index (ADR 0045): the home page names it, it answers, and it is cached for good.
  // Its name carries a hash of its content, so `immutable` is safe; without the header every visit
  // to search would revalidate a file that cannot have changed. The header comes from dist/_headers
  // (apps/web/src/config/headers.ts), which only Cloudflare reads, so only a live request proves it.
  const indexPath = /\bdata-index="(\/search-index\.[0-9a-f]+\.json)"/.exec(home)?.[1];
  if (indexPath === undefined) {
    add(
      "the home page names the search index",
      false,
      "no data-index=/search-index.<hash>.json on the page; SearchDialog.astro must be rendered on every page",
    );
  } else {
    const response = await get(fetchFn, `${base}${indexPath}`);
    const cache = response.headers.get("cache-control") ?? "";
    add(
      `${indexPath} is served and cached for good`,
      response.status === 200 && /\bimmutable\b/.test(cache) && /\bmax-age=\d{7,}\b/.test(cache),
      `answered ${response.status} with Cache-Control: ${cache || "(none)"}. Expected 200 and "public, max-age=31536000, immutable": check dist/_headers (apps/web/src/config/headers.ts).`,
    );
  }

  // 7. The installable app (ADR 0052): the service worker and the manifest answer, and neither is
  // cached for good. A worker cached for a year would keep every visitor on an old build, which
  // is exactly what the update flow must never do.
  for (const path of ["/sw.js", "/manifest.webmanifest"]) {
    const response = await get(fetchFn, `${base}${path}`);
    const cache = response.headers.get("cache-control") ?? "";
    add(
      `${path} is served and revalidated on every visit`,
      response.status === 200 && !/\bimmutable\b/.test(cache) && !/\bmax-age=[1-9]/.test(cache),
      `answered ${response.status} with Cache-Control: ${cache || "(none)"}. Expected 200 and no long cache: neither may be in immutablePaths (apps/web/src/config/headers.ts).`,
    );
  }

  // 7b. Vendored files (ADR 0061): a folder named with the exact version of the one package it
  // is copied from is cached for good; Tesseract's folder is not, since its language data comes
  // from other packages. Small licence files stand for each folder.
  const vendorFiles = [
    { path: `${PDFJS_BASE}cmaps/LICENSE.txt`, immutable: true },
    { path: `${LIBHEIF_BASE}LICENSE.txt`, immutable: true },
    { path: `${LAME_BASE}mp3.wasm`, immutable: true },
    { path: `${ONNXRUNTIME_BASE}ort-wasm-simd-threaded.mjs`, immutable: true },
    { path: `${SEVEN_BASE}License.txt`, immutable: true },
    { path: `${modelBase(MODELS.modnet)}LICENSE.txt`, immutable: true },
    { path: `${TESSERACT_BASE}LICENSE-tesseract.js.txt`, immutable: false },
  ];
  for (const { path, immutable } of vendorFiles) {
    const response = await get(fetchFn, `${base}${path}`);
    const cache = response.headers.get("cache-control") ?? "";
    const long = /\bimmutable\b/.test(cache) && /\bmax-age=\d{7,}\b/.test(cache);
    add(
      immutable
        ? `${path} (${path.startsWith("/models/") ? "a content-addressed model" : "a versioned vendor folder"}) is cached for good`
        : `${path} is revalidated on every visit`,
      response.status === 200 && long === immutable,
      `answered ${response.status} with Cache-Control: ${cache || "(none)"}. Expected 200 and ${immutable ? '"public, max-age=31536000, immutable"' : "no long cache"}: check versionedVendorPaths in apps/web/src/config/headers.ts.`,
    );
  }

  // 8. Every security header, the preview-only noindex and the cache headers (ADR 0047, ADR 0048).
  checks.push(
    ...(await headerChecks({
      base,
      preview,
      home,
      overridePages: options.overridePages,
      get: (url) => get(fetchFn, url),
    })),
  );

  // 9. After launch the sitemap index and llms.txt exist.
  if (launched) {
    for (const path of ["/sitemap-index.xml", "/llms.txt"]) {
      const response = await get(fetchFn, `${base}${path}`);
      add(`${path} answers 200`, response.status === 200, `answered ${response.status}`);
    }
  }
  return checks;
}

/** Runs the checks until they pass, or until `attempts` are used up, waiting between them. */
export async function runWithRetries(
  options: ProductionOptions & {
    attempts?: number;
    waitMs?: number;
    sleep?: (ms: number) => Promise<void>;
  } = {},
): Promise<Check[]> {
  const attempts = options.attempts ?? 1;
  const sleep =
    options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  let checks: Check[] = [];
  for (let attempt = 1; attempt <= attempts; attempt++) {
    checks = await runProductionChecks(options);
    if (checks.every((check) => check.ok) || attempt === attempts) return checks;
    await sleep(options.waitMs ?? 10_000);
  }
  return checks;
}

export function formatChecks(checks: readonly Check[], base: string): string {
  const lines = checks.map(
    (check) =>
      `  ${check.ok ? "✓" : "✗"} ${check.name}${check.ok ? "" : `\n      ${check.detail}`}`,
  );
  const failed = checks.filter((check) => !check.ok).length;
  return `Production check of ${base}\n\n${lines.join("\n")}\n\n${failed === 0 ? "All checks pass." : `${failed} ${failed === 1 ? "check" : "checks"} failed.`}`;
}
