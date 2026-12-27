// The per-tool security override (ADR 0047). Every page gets the same strict headers. A tool that
// genuinely needs more (cross-origin isolation for multi-threaded WebAssembly, one more origin to
// fetch from, or the camera, the microphone, screen capture, a game controller or keeping the screen
// on, ADR 0079, ADR 0085 and ADR 0088) says so in its manifest,
// names the ADR that approved it, and gets it on its own page only. `pnpm check:tools` fails if
// that ADR is missing or not accepted.

import { z } from "zod";
import { isConnectOrigin } from "./services";

/**
 * The only directives an override may widen. Scripts and styles are never among them: a tool can
 * never allow inline code or a script from another origin.
 */
export const EXTENDABLE_DIRECTIVES = [
  "connect-src",
  "img-src",
  "media-src",
  "font-src",
  "worker-src",
] as const;

export type ExtendableDirective = (typeof EXTENDABLE_DIRECTIVES)[number];

/**
 * The only Permissions-Policy features an override may allow, and only for our own origin on the
 * tool's own page (ADR 0079). The browser still asks the visitor before it starts the camera, the
 * microphone or screen capture; a game controller is shown to the page only after a button on it is
 * pressed (ADR 0085). Keeping the screen on reads nothing and has no prompt (ADR 0088).
 */
export const GRANTABLE_PERMISSIONS = [
  "camera",
  "display-capture",
  "gamepad",
  "microphone",
  "screen-wake-lock",
] as const;

export type GrantablePermission = (typeof GRANTABLE_PERMISSIONS)[number];

/**
 * An HTTPS origin, optionally with a leading wildcard label: `https://api.example.com`,
 * `https://*.example.com`. No path, no keyword, no scheme-only source: nothing that widens a
 * policy further than one named service.
 */
export const HTTPS_ORIGIN =
  /^https:\/\/(?:\*\.)?(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}(?::\d{1,5})?$/;

export const toolSecuritySchema = z
  .strictObject({
    adr: z
      .string()
      .regex(/^\d{4}$/, "security.adr must be the four-digit number of the ADR that approved it"),
    crossOriginIsolated: z.literal(true).optional(),
    permissions: z
      .array(z.enum(GRANTABLE_PERMISSIONS))
      .min(1)
      .refine(
        (names) => new Set(names).size === names.length,
        "security.permissions must name each feature once",
      )
      .optional(),
    sources: z
      .partialRecord(
        z.enum(EXTENDABLE_DIRECTIVES),
        z
          .array(
            z
              .string()
              .regex(
                HTTPS_ORIGIN,
                "each security source must be an https origin such as https://api.example.com, with no path and no keyword",
              ),
          )
          .min(1)
          .max(8),
      )
      .optional(),
  })
  .refine(
    (security) =>
      security.crossOriginIsolated === true ||
      security.sources !== undefined ||
      security.permissions !== undefined,
    "security must ask for crossOriginIsolated, sources or permissions; remove it if the defaults are enough",
  )
  .refine(
    (security) => (security.sources?.["connect-src"] ?? []).every(isConnectOrigin),
    "security.sources connect-src may name only a listed outside service (CONNECT_SERVICES, ADR 0082): the page must say where the visitor's input goes",
  );

/** The directives an override adds to its page's policy: `["connect-src https://api.example.com"]`. */
export function overrideDirectives(security: {
  sources?: Partial<Record<ExtendableDirective, readonly string[]>> | undefined;
}): Array<`${ExtendableDirective} ${string}`> {
  return EXTENDABLE_DIRECTIVES.flatMap((directive) => {
    const sources = security.sources?.[directive];
    return sources && sources.length > 0 ? [`${directive} ${sources.join(" ")}` as const] : [];
  });
}

/**
 * The marker the tool page carries, which the security-headers integration reads:
 * `adr=0079; permissions=camera,microphone`. Permissions are sorted, so the marker is stable.
 */
export function overrideMarker(security: {
  adr: string;
  crossOriginIsolated?: true | undefined;
  permissions?: readonly GrantablePermission[] | undefined;
}): string {
  const parts = [`adr=${security.adr}`];
  if (security.crossOriginIsolated) parts.push("cross-origin-isolated");
  if (security.permissions && security.permissions.length > 0) {
    parts.push(`permissions=${[...security.permissions].sort().join(",")}`);
  }
  return parts.join("; ");
}
