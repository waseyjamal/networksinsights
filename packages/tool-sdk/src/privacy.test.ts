import { describe, expect, it } from "vitest";
import { outsideServices, privacyStatement, privacyStatements } from "./privacy";

describe("privacyStatement", () => {
  it("says nothing leaves the device for the client and worker runtimes", () => {
    for (const runtime of ["client", "worker"] as const) {
      expect(privacyStatement(runtime)).toEqual({
        text: privacyStatements.onDevice,
        onDevice: true,
      });
    }
  });

  it("says plainly that the input is sent to us for the server runtime", () => {
    const statement = privacyStatement("server");
    expect(statement.onDevice).toBe(false);
    expect(statement.text).toBe(privacyStatements.server);
    expect(statement.text).toContain("sent to us");
    expect(statement.text).not.toContain("never leave");
  });

  it("has one statement per case and no third", () => {
    expect(new Set(Object.values(privacyStatements)).size).toBe(2);
  });

  describe("a browser tool that asks an outside service (ADR 0082)", () => {
    const dns = (...origins: string[]) => ({ sources: { "connect-src": origins } });

    it("names what it sends and the service, and is not on-device", () => {
      expect(privacyStatement("client", dns("https://cloudflare-dns.com"))).toEqual({
        text: "Runs in your browser — the names you look up are sent to Cloudflare DNS",
        onDevice: false,
        sent: { what: "the names you look up", to: ["Cloudflare DNS"] },
      });
      expect(
        privacyStatement("client", dns("https://cloudflare-dns.com", "https://dns.google")).text,
      ).toBe(
        "Runs in your browser — the names you look up are sent to Cloudflare DNS or Google Public DNS",
      );
    });

    it("names Crossref and Open Library for a tool that looks up sources (ADR 0093)", () => {
      expect(
        privacyStatement("client", dns("https://api.crossref.org", "https://openlibrary.org")).text,
      ).toBe(
        "Runs in your browser — the DOIs and ISBNs you look up are sent to Crossref or Open Library",
      );
    });

    it("refuses services that would receive different things", () => {
      expect(() =>
        privacyStatement("client", dns("https://api.crossref.org", "https://dns.google")),
      ).toThrow(/must all receive the same thing/);
    });

    it("keeps the on-device sentence when nothing is sent elsewhere", () => {
      expect(privacyStatement("client", {}).text).toBe(privacyStatements.onDevice);
      expect(privacyStatement("worker", { sources: {} }).onDevice).toBe(true);
      expect(outsideServices(undefined)).toBeUndefined();
    });

    it("refuses an origin that is not a listed service", () => {
      expect(() => privacyStatement("client", dns("https://api.example.com"))).toThrow(
        /not a listed outside service/,
      );
    });

    it("leaves a server tool's sentence alone", () => {
      expect(privacyStatement("server", dns("https://dns.google")).text).toBe(
        privacyStatements.server,
      );
    });
  });
});
