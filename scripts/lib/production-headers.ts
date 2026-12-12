// The header half of `pnpm check:production` (ADR 0047, ADR 0048): what Cloudflare really sends,
// on the live site after a deploy or on a preview deployment before merge. The expected values come
// from apps/web/src/config/headers.ts, the same file that wrote dist/_headers, so the build and this
// check cannot disagree about what is right.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  embeddablePaths,
  HTML_CACHE_CONTROL,
  IMMUTABLE,
  permissionsPolicy,
  previewHeaders,
  securityHeaders,
} from "../../apps/web/src/config/headers";
import { headerPolicy, readPage } from "../../apps/web/src/lib/security/headers-file";
import type { Check } from "./production";
import { defaultToolsRoot, listToolFolders } from "./tools";

/** A tool page whose manifest allows the camera, the microphone or screen capture (ADR 0079). */
export interface PermissionPage {
  path: string;
  permissions: readonly string[];
}

/** Every tool page that grants a permission, read from the manifests: the same source as the build. */
export async function permissionPages(root = defaultToolsRoot): Promise<PermissionPage[]> {
  const pages: PermissionPage[] = [];
  for (const [category, id] of listToolFolders(root)) {
    const config = join(root, category, id, "tool.config.ts");
    // Import only the manifests that can grant something: importing all of them takes seconds.
    if (!existsSync(config) || !readFileSync(config, "utf8").includes("permissions")) continue;
    const file = pathToFileURL(config).href;
    const manifest = (
      (await import(file)) as { default?: { security?: { permissions?: string[] } } }
    ).default;
    const permissions = manifest?.security?.permissions;
    if (permissions && permissions.length > 0) pages.push({ path: `/${id}/`, permissions });
  }
  return pages;
}

export interface HeaderCheckOptions {
  base: string;
  /** A preview deployment on workers.dev: it must send noindex. Production must not. */
  preview: boolean;
  /** The home page's HTML, already fetched. */
  home: string;
  /** Tool pages that grant a permission (ADR 0079); each must send its own Permissions-Policy. */
  permissionPages?: readonly PermissionPage[] | undefined;
  get: (url: string) => Promise<Response>;
}

const isEmbeddable = (path: string) =>
  embeddablePaths.some((pattern) =>
    pattern.endsWith("*") ? path.startsWith(pattern.slice(0, -1)) : path === pattern,
  );

/** The policy the header must carry: the home page's own <meta> policy plus frame-ancestors. */
function expectedPolicy(home: string): string | undefined {
  try {
    const policy = readPage("/", home).policy;
    return policy === undefined ? undefined : headerPolicy(policy);
  } catch {
    return undefined;
  }
}

export async function headerChecks(options: HeaderCheckOptions): Promise<Check[]> {
  const { base, preview, home, get } = options;
  const checks: Check[] = [];
  const add = (name: string, ok: boolean, detail: string) => checks.push({ name, ok, detail });

  const policy = expectedPolicy(home);
  add(
    "the home page carries its Content-Security-Policy <meta>",
    policy !== undefined,
    "no CSP <meta> on the home page: is security.csp still on in astro.config.mjs?",
  );

  const script = /<script type="module" src="(\/_astro\/[^"]+\.js)"/.exec(home)?.[1];
  const paths = [
    "/",
    "/tools/",
    "/this-page-does-not-exist/",
    "/robots.txt",
    "/favicon.ico",
    "/og/home.png",
    ...(script ? [script] : []),
  ];

  for (const path of paths) {
    const response = await get(`${base}${path}`);
    const wrong: string[] = [];
    for (const [name, value] of Object.entries(securityHeaders)) {
      const expected =
        name === "Cross-Origin-Resource-Policy" && isEmbeddable(path) ? "cross-origin" : value;
      const actual = response.headers.get(name);
      if (actual !== expected)
        wrong.push(`${name}: ${actual ?? "(missing)"}, expected ${expected}`);
    }
    const csp = response.headers.get("content-security-policy");
    if (policy !== undefined && csp !== policy) {
      wrong.push(
        `Content-Security-Policy: ${csp ?? "(missing)"}, expected the home page's policy with frame-ancestors 'none'`,
      );
    }
    const robots = response.headers.get("x-robots-tag");
    const expectedRobots = preview ? previewHeaders["X-Robots-Tag"] : null;
    if (robots !== expectedRobots) {
      wrong.push(
        preview
          ? `X-Robots-Tag: ${robots ?? "(missing)"}, expected ${expectedRobots} on a preview`
          : `X-Robots-Tag: ${robots}, which production must never send`,
      );
    }
    add(
      `${path} sends every security header${preview ? " and noindex" : ", and no noindex"}`,
      wrong.length === 0,
      `answered ${response.status}. ${wrong.join("; ")}. The headers come from dist/_headers (apps/web/src/config/headers.ts).`,
    );
  }

  // A page allowed the camera, the microphone or screen capture (ADR 0079): its own
  // Permissions-Policy grants exactly what its manifest names, its marker agrees, and every other
  // security header is the site's.
  for (const { path, permissions } of options.permissionPages ?? []) {
    const response = await get(`${base}${path}`);
    const html = await response.text();
    const wrong: string[] = [];
    const expected = permissionsPolicy(permissions);
    const actual = response.headers.get("permissions-policy");
    if (actual !== expected) {
      wrong.push(`Permissions-Policy: ${actual ?? "(missing)"}, expected ${expected}`);
    }
    for (const [name, value] of Object.entries(securityHeaders)) {
      if (name === "Permissions-Policy") continue;
      const seen = response.headers.get(name);
      if (seen !== value) wrong.push(`${name}: ${seen ?? "(missing)"}, expected ${value}`);
    }
    try {
      const page = readPage(path, html);
      const marked = [...(page.override?.permissions ?? [])].sort().join(",");
      if (marked !== [...permissions].sort().join(",")) {
        wrong.push(`the page's override marker grants "${marked}", the manifest "${permissions}"`);
      }
      const csp = response.headers.get("content-security-policy");
      if (page.policy !== undefined && csp !== headerPolicy(page.policy)) {
        wrong.push(
          `Content-Security-Policy: ${csp ?? "(missing)"}, expected the page's own policy`,
        );
      }
    } catch (error) {
      wrong.push(error instanceof Error ? error.message : String(error));
    }
    add(
      `${path} may ask for ${permissions.join(" and ")}, and only for this site`,
      response.status === 200 && wrong.length === 0,
      `answered ${response.status}. ${wrong.join("; ")}. The rule comes from the tool's security.permissions (ADR 0079).`,
    );
  }

  // Cache headers: pages always revalidate, hashed files are kept for a year.
  for (const path of ["/", "/tools/"]) {
    const cache = (await get(`${base}${path}`)).headers.get("cache-control");
    add(
      `${path} is revalidated on every visit`,
      cache === HTML_CACHE_CONTROL,
      `Cache-Control: ${cache ?? "(none)"}, expected ${HTML_CACHE_CONTROL}`,
    );
  }
  if (script === undefined) {
    add(
      "the home page loads a hashed script from /_astro/",
      false,
      "no /_astro/ module script found",
    );
  } else {
    const cache = (await get(`${base}${script}`)).headers.get("cache-control");
    add(
      `${script} is cached for good`,
      cache === IMMUTABLE,
      `Cache-Control: ${cache ?? "(none)"}, expected ${IMMUTABLE}`,
    );
  }
  return checks;
}
