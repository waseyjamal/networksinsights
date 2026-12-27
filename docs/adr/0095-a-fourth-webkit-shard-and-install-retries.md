# 0095. A fourth WebKit shard, and browser installs that start again

Status: Accepted
Date: 2026-12-25
Amends: [ADR 0058](0058-sharded-full-e2e-runs.md) (shards of a full run)

## Context

ADR 0058 asks for one more shard when a measured E2E job passes 25 minutes. The last three full pull request runs, at 156 to 161 tools, took:

| Run | Chromium, 3 shards | Firefox, 3 shards | WebKit, 3 shards |
| --- | --- | --- | --- |
| 51509904159 | 7 to 9 minutes | 8 to 10 | 15, 22 and 23 |
| 51544245649 | 6 to 7 | 11 to 12 | 18, 19 and 20 |
| 51623417567 | 6 to 9 | 9 to 11 | 18, 19 and 24 |

WebKit is within two minutes of the rule, and the next five tools each add a spec that makes and reads documents. Waiting for the rule to be broken would mean a slow run first.

On 2026-12-24 the production deploy of pull request #125 was cancelled because `playwright install --with-deps` hung in one Lighthouse job until the job's own timeout. The same command took 17 to 73 seconds in every other job. Nothing was wrong with the site, and a rerun passed.

## Decision

1. **A full run has 4 shards for WebKit** and still 3 for Chromium and for Firefox: 10 jobs. A scoped run stays at 1 job per browser. The owner approved this before the 25 minutes were reached.
2. **`scripts/install-browsers.sh` installs the browsers** in the E2E and the Lighthouse jobs. An install that takes longer than 5 minutes is stopped and started again, at most 3 times; then the job fails.
3. No test, tolerance or test timeout changes. The job timeouts stay as they are. The gates still need every job that ran.

## Consequences

- One more job pays the setup of about 2 minutes on a full run, and the slowest WebKit shard should fall to about 18 minutes. ESTIMATED; to be measured on the first full run.
- A download server that is down for a long time costs up to 16 minutes before the job fails, instead of the whole job timeout.
- The rule of ADR 0058 stays: a measured job over 25 minutes needs another shard and a new ADR.

## Revisit when

- Any measured E2E job passes 25 minutes, or WebKit's shards fall under 10.
- The install script starts an install again more than once a month: the cause is then worth finding.
