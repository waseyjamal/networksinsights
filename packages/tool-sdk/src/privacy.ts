// The privacy statement of a tool page, derived from its runtime and its outside services and never
// written by hand (ADR 0034, ADR 0082). A tool author cannot claim "never leaves your device" for a
// tool that posts the input to a server, or that sends it to a DNS service, because nobody types the
// sentence: the manifest picks it.
//
// This file imports only the list of services, which imports nothing, so the design system can
// assert against the same strings without pulling Zod into a browser bundle.

import { CONNECT_SERVICES, isConnectOrigin } from "./services";
import type { ToolRuntime } from "./types";

export const privacyStatements = {
  /** client and worker: the work happens on the user's device (ADR 0016). */
  onDevice: "Runs in your browser — files never leave your device",
  /** server: say plainly that the input is sent to us. */
  server: "Runs on our server — your input is sent to us to be processed",
} as const;

export interface PrivacyStatement {
  /** The sentence shown on the tool page. */
  text: string;
  /** True when nothing the user gives the tool leaves their device. */
  onDevice: boolean;
  /** What a browser tool sends to outside services, and their names (ADR 0082). */
  sent?: { what: string; to: readonly string[] };
}

/** The part of a manifest's security override that decides what leaves the device. */
export interface PrivacySecurity {
  sources?: { readonly "connect-src"?: readonly string[] | undefined } | undefined;
}

/** "A", "A or B", "A, B or C". */
const either = (names: readonly string[]) =>
  names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} or ${names.at(-1)}`;

/**
 * What a browser tool sends, and to whom, from its connect-src origins. Throws on an origin that is
 * not a listed service, or on services that would send different things.
 */
export function outsideServices(
  security: PrivacySecurity | undefined,
): { what: string; to: string[] } | undefined {
  const origins = security?.sources?.["connect-src"] ?? [];
  if (origins.length === 0) return undefined;
  const services = origins.map((origin) => {
    if (!isConnectOrigin(origin)) {
      throw new Error(
        `connect-src ${origin} is not a listed outside service (CONNECT_SERVICES, ADR 0082)`,
      );
    }
    return CONNECT_SERVICES[origin];
  });
  const what = new Set(services.map((service) => service.sends));
  if (what.size !== 1) {
    throw new Error("A tool's outside services must all receive the same thing (ADR 0082)");
  }
  return { what: services[0]?.sends ?? "", to: services.map((service) => service.name) };
}

/** The one place a tool page's privacy sentence comes from. */
export function privacyStatement(
  runtime: ToolRuntime,
  security?: PrivacySecurity,
): PrivacyStatement {
  if (runtime === "server") return { text: privacyStatements.server, onDevice: false };
  const sent = outsideServices(security);
  if (sent) {
    return {
      text: `Runs in your browser — ${sent.what} are sent to ${either(sent.to)}`,
      onDevice: false,
      sent,
    };
  }
  return { text: privacyStatements.onDevice, onDevice: true };
}
