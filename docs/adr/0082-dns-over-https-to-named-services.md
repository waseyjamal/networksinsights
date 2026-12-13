# 0082. DNS queries to two named public DNS services, said plainly on the page

Status: Accepted
Date: 2026-12-13
Amends: [ADR 0034](0034-runtime-derived-privacy-statement.md) (the privacy sentence also depends on the outside services), [ADR 0047](0047-content-security-policy.md) (`connect-src` in an override names only listed services)

## Context

DNS Lookup and SPF/DKIM/DMARC Checker must ask DNS. A browser cannot send a DNS query itself, but it can fetch DNS over HTTPS (RFC 8484) as JSON from a public resolver. Cloudflare (`https://cloudflare-dns.com/dns-query`) and Google (`https://dns.google/resolve`) both answer such a fetch with `Access-Control-Allow-Origin: *`. A server of our own would add cost, a rate limit and logs, and would see the same names.

ADR 0047 already lets a tool's page widen `connect-src` to a named https origin through its manifest. But the privacy sentence of ADR 0034 is derived from the runtime only, so a `client` tool says "files never leave your device". That would be false when the name the visitor types is sent to Cloudflare or Google.

## Decision

- **Two services, by name.** `packages/tool-sdk/src/services.ts` is the one list of outside services a tool page may send a visitor's input to: `https://cloudflare-dns.com` ("Cloudflare DNS") and `https://dns.google` ("Google Public DNS"). Each entry says what is sent there ("the names you look up").
- **connect-src names only listed services.** The manifest schema refuses any other `connect-src` origin in an override, so `pnpm check:tools` and the build fail. Adding a service to the list takes a new ADR.
- **The page says so, derived, never typed.** `privacyStatement(runtime, security)` reads the override. A browser tool that names services gets "Runs in your browser — the names you look up are sent to Cloudflare DNS or Google Public DNS", the badge shows a globe instead of a lock, and Quick facts gain "Sent elsewhere". "Where it runs" stays "On your device" and "Files uploaded" stays "No", which is true. The privacy page lists these tools and their services, read from the manifests.
- **Only the page that needs it.** The override gives the page its own `_headers` rule (ADR 0047); every other page's policy is unchanged. `check:production` reads every override from the manifests and checks that each such page's live `connect-src` reaches exactly the services its manifest names.
- **What the tools send.** Only the names to look up: the domain typed, the names an SPF record includes, `_dmarc.` and `<selector>._domainkey.` names. Never an email or its headers: Email Header Analyzer sends nothing and has no override. Each check stops after a fixed number of queries. Nothing is stored.
- **The visitor chooses.** Cloudflare is the default. Google is a choice, and "compare both" asks both and shows where they differ.

## Consequences

- The visitor sees, before typing, exactly who receives the name. Cloudflare and Google publish their resolvers' privacy policies; the page links neither, and claims nothing about their logging.
- The tools depend on two third-party services being up. When one fails, the page says so and offers the other.

## Revisit when

- Either service stops sending `Access-Control-Allow-Origin: *` or changes its JSON API.
- A tool needs an outside service of another kind: a new ADR adds it to the list with what it receives.
