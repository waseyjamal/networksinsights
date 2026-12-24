// The outside services a tool page may send a visitor's input to (ADR 0082, ADR 0093). A tool's
// `security.sources["connect-src"]` may name only these origins: the schema refuses any other, and
// the page's privacy sentence and quick facts name the service from here, so a tool cannot reach a
// service the page does not name.
//
// This file imports nothing, so the privacy sentence stays importable from a browser bundle.

export interface ConnectService {
  /** The name the page shows: "Cloudflare DNS". */
  name: string;
  /** What the tool sends there, as the subject of "… are sent to": "the names you look up". */
  sends: string;
}

export const CONNECT_SERVICES = {
  "https://cloudflare-dns.com": { name: "Cloudflare DNS", sends: "the names you look up" },
  "https://dns.google": { name: "Google Public DNS", sends: "the names you look up" },
  // Citation Generator: a DOI goes to Crossref, an ISBN to Open Library, and nothing else does.
  "https://api.crossref.org": { name: "Crossref", sends: "the DOIs and ISBNs you look up" },
  "https://openlibrary.org": { name: "Open Library", sends: "the DOIs and ISBNs you look up" },
} as const satisfies Readonly<Record<string, ConnectService>>;

export type ConnectOrigin = keyof typeof CONNECT_SERVICES;

export const isConnectOrigin = (origin: string): origin is ConnectOrigin =>
  Object.hasOwn(CONNECT_SERVICES, origin);
