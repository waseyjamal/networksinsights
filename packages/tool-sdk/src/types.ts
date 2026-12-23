// The contract types every tool is built from. Pure TypeScript: this file imports nothing but
// Zod's type for the input schema, so the types can be read from any runtime (ADR 0031).

import type { ZodType } from "zod";
import type { ToolKeeps } from "./keeps";

/** Where a tool's logic runs (ADR 0012). The privacy statement is derived from it (ADR 0034). */
export type ToolRuntime = "client" | "worker" | "server";

/** How finished a tool is. Only "beta" and "deprecated" show a badge on the page. */
export type ToolStatus = "beta" | "stable" | "deprecated";

/**
 * Caps for a future Pro tier. Absent means unlimited, which is what every tool ships with today
 * (ADR 0015): a limit that is not enforced must not be claimed on the page.
 */
export interface ToolLimits {
  /** Largest accepted input, in bytes. */
  maxInputBytes?: number;
  /** Largest number of files accepted at once. */
  maxFiles?: number;
  /** Runs per user per day. */
  maxRunsPerDay?: number;
}

/**
 * Raises the JavaScript budget of a tool that is genuinely heavy (ADR 0037). Absent means the
 * defaults. `reason` is required, is never shown on the tool page, and says in plain words why
 * this tool needs more.
 */
export interface ToolBudget {
  /** Gzip KB of island code loaded on page load, above the default. */
  maxInitialJsKb?: number | undefined;
  /** Gzip KB of code fetched only after a user action, above the default. */
  maxOnDemandJsKb?: number | undefined;
  /** Why the default is not enough. At least 20 characters. */
  reason: string;
}

/**
 * More than the site-wide security headers, for this tool's page only (ADR 0047). Absent means the
 * defaults, which is what almost every tool needs. Using it requires an accepted ADR, named here.
 */
export interface ToolSecurity {
  /** The four-digit number of the ADR that approved this override. */
  adr: string;
  /** Cross-Origin-Embedder-Policy: require-corp, so the page is cross-origin isolated. */
  crossOriginIsolated?: true | undefined;
  /**
   * Permissions-Policy features allowed for our own origin on this page only (ADR 0079). The
   * browser still asks the visitor first, except for a gamepad (ADR 0085) and for keeping the
   * screen on (ADR 0088).
   */
  permissions?:
    | readonly ("camera" | "display-capture" | "gamepad" | "microphone" | "screen-wake-lock")[]
    | undefined;
  /** Extra https origins, per fetch directive. Never scripts or styles. */
  sources?:
    | Partial<
        Record<
          "connect-src" | "img-src" | "media-src" | "font-src" | "worker-src",
          readonly string[]
        >
      >
    | undefined;
}

/** An ISO calendar date, `YYYY-MM-DD`. */
export type IsoDate = string;

/** The manifest of one tool: everything the platform needs to build its page and its listings. */
export interface ToolManifest<TInput extends ZodType = ZodType> {
  /** Kebab-case, unique, the same as the folder name. It becomes the URL: /<id>/ (ADR 0014). */
  id: string;
  /** Display name, used as the H1 and in the page title. */
  name: string;
  /** A category id from apps/web/src/config/categories.ts, the same as the parent folder name. */
  category: string;
  /** One sentence, unique across tools, under 160 characters. It is the meta description. */
  summary: string;
  /** Kebab-case keywords for listings and, from Mission 11, search. */
  tags: readonly string[];
  runtime: ToolRuntime;
  status: ToolStatus;
  /** The Zod schema of the tool's input (ADR 0006). */
  input: TInput;
  /** Ids of other tools to link to. Never this tool's own id. */
  related: readonly string[];
  /**
   * The file formats the tool takes in, as a reader would name them: `["PDF"]`, `["JPG", "PNG"]`.
   * Optional and shown in "Quick facts" only when present (ADR 0044). Leave it out for a tool that
   * works on text or numbers, rather than write "text".
   */
  accepts?: readonly string[];
  /** The file formats the tool gives back. Same rules as `accepts`. */
  produces?: readonly string[];
  /** Absent means unlimited. */
  limits?: ToolLimits;
  /** Absent means the default JavaScript budgets (ADR 0037). */
  budget?: ToolBudget;
  /** Absent means the site-wide security headers (ADR 0047). */
  security?: ToolSecurity;
  /**
   * What the tool keeps in the visitor's browser between visits, under its own key only (ADR
   * 0086). Absent means it keeps nothing, which is true of almost every tool.
   */
  keeps?: ToolKeeps;
  /** The date the tool went live. */
  added: IsoDate;
  /** The date it last changed. Never earlier than `added`. */
  updated: IsoDate;
}
