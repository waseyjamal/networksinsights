# 0100. A seventh Lighthouse shard

Status: Accepted
Date: 2026-12-26
Amends: [ADR 0063](0063-sharded-lighthouse-runs.md) (the number of shards on a full run)

## Context

ADR 0063 asks for one more shard when a measured Lighthouse shard passes 12 minutes. At 172 tools with 6 shards, the slowest one took 15.0 minutes in run 51792441120 and 12.5 minutes in run 51912216677. This pull request adds five tools, and each page is measured three times.

## Decision

1. **A full run splits the pages into 7 shards**, `lighthouse-1` to `lighthouse-7`. A pull request that changes only tool folders still measures only their pages, in one job. The owner approved the seventh shard on 2026-12-26.
2. The pages, the three runs of each, the median and the budgets (LCP 2.5 s, CLS 0.1, TBT 200 ms) stay as they are. The gate still needs a passing summary of every shard.

## Consequences

- The slowest shard should have about 12% less to do with 177 tools on 7 shards than with 172 on 6: about 11 to 13 minutes. ESTIMATED; to be measured on the first full run.
- One more job pays the setup and the build on a full run.

## Revisit when

- A measured shard passes 12 minutes again.
