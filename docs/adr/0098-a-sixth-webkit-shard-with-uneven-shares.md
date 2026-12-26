# 0098. A sixth WebKit shard, with uneven shares

Status: Accepted
Date: 2026-12-26
Amends: [ADR 0097](0097-a-fifth-webkit-shard.md) (WebKit's shards on a full run)

## Context

ADR 0058 asks for one more shard when a measured E2E job passes 25 minutes. With the 5 shards of ADR 0097, at 172 tools, the first WebKit job took 18.3 minutes in run 51777706815 and 27.1 in run 51792441120. The same tests ran 1.5 times slower on the machine of the second run.

ADR 0097 found that a sixth shard alone does not help, and the logs of both runs confirm it. Playwright cuts the ordered list of spec files by number of tests, not by minutes. The slowest shard has 760 tests, among them the 388 short ones of `csp.spec.ts` and many slow video and image specs, and it stays the same with 6 or 7 shards.

Playwright 1.64.1 can give each shard its own share, with `PWTEST_SHARD_WEIGHTS`. Its splitting rule was applied to the minutes each spec file took in both runs. For 5 equal shares this put 182 of the 187 spec files in the job they really ran in.

| WebKit's shards | Test minutes of the slowest, run 51777706815 | Run 51792441120 |
| --- | --- | --- |
| 5, equal (now) | 29.6 | 44.3 |
| 6, equal | 29.6 | 44.3 |
| 6, shares 9:24:20:9:28:10 | 22.8 | 27.2 |

Test minutes are added up over the two tests a job runs at a time, so a job takes a little over half of them.

## Decision

1. **A full run has 6 shards for WebKit, with the shares 9:24:20:9:28:10 in per cent**, and still 3 equal ones for Chromium and for Firefox: 12 jobs. A scoped run stays at 1 job per browser. The owner approved the sixth shard on 2026-12-26.
2. The shares are set in `ci.yml` with `PWTEST_SHARD_WEIGHTS`. The variable is not in Playwright's documentation. It only moves whole spec files between shards: every test still runs once. A number of shares that does not match the number of shards stops the run with an error, and a Playwright that ignored the variable would go back to equal shares. The Playwright version is exact, and an upgrade is checked as `docs/runbooks/ci.md` says.
3. No test, tolerance or timeout changes through this ADR. The gate still needs every job that ran.

## Consequences

- The slowest WebKit job should have about 23% less to do on an ordinary machine and 39% less on the slow machines of the second run: about 15 and 17 minutes. ESTIMATED; to be measured on the first full run.
- One more job pays the setup of about 2 minutes on a full run.
- New tools move the balance slowly. The shares are worked out again when one shard falls behind the others.

## Revisit when

- Any measured E2E job passes 25 minutes: work the shares out again first, then add a shard.
- Playwright is upgraded, or documents its own way to give shards uneven shares.
