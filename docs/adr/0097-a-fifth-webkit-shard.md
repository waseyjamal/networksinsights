# 0097. A fifth WebKit shard

Status: Accepted
Date: 2026-12-25
Amends: [ADR 0095](0095-a-fourth-webkit-shard-and-install-retries.md) (WebKit's shards on a full run)

## Context

ADR 0058 asks for one more shard when a measured E2E job passes 25 minutes. The first full run with the six tools of ADR 0096, 172 tools in all (run 51770476396), took:

| Browser | Minutes of each job |
| --- | --- |
| Chromium, 3 shards | 8, 10 and 10 |
| Firefox, 3 shards | 12, 13 and 12 |
| WebKit, 4 shards | 19, 14 and 27; the fourth could not install its browser |

The third WebKit job spent 25.4 of its 26.8 minutes on tests, so this was not a slow install.

Playwright gives each shard whole spec files and counts tests, not minutes, so shards are uneven. The time each spec file took in that run, with the last successful full run for the files that are missing, was added up for the files each shard would get. With 5 shards the slowest one has about 28% less to do than now; with 6 it has no less than with 5.

## Decision

1. **A full run has 5 shards for WebKit** and still 3 for Chromium and for Firefox: 11 jobs. A scoped run stays at 1 job per browser. The owner approved this with the plan of ADR 0096, on the condition that a measured job passes 25 minutes.
2. No test, tolerance or timeout changes. The gate still needs every job that ran.

## Consequences

- The slowest WebKit job should take about 19 minutes. ESTIMATED; to be measured on the first full run.
- One more job pays the setup of about 2 minutes on a full run.
- The rule of ADR 0058 stays: a measured job over 25 minutes needs another shard and a new ADR.

## Revisit when

- Any measured E2E job passes 25 minutes. A sixth shard alone would not help while one group of files is the slowest: look first at splitting `site.spec.ts`, the slowest file at about 9 minutes.
