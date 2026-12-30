# Sustained Community imports

Cloudflare staging, 30 December 2026 UTC. The [previous comparison](queue-results.md) tested a pair of large initial imports. This experiment measures how the same consumer handles repeated arrivals from many independent publishers.

**Queue wait dominates sync time.** With 50 publishers the Worker processed 25,000 posts in 9 min 35 s, or 43.5 posts per second. A 100-post release took 111.4 seconds at the median. Waiting for queue delivery accounted for 94.9% of the summed release time. The more urgent issue is fairness. On one of two identical 25-publisher workloads, one publisher completed all five releases before 13 others finished their first.

## Time to readable articles

Each row is an independent run. A and B are separate measurements of the same 25-publisher workload. Sync percentiles pool the five releases per publisher within one run. Total elapsed time and Worker CPU cover all publishers in that row.

| Publishers |  Posts | All ready (s) | Posts/s | Sync p50 (s) | Sync p95 (s) | Worst sync (s) |
| ---------: | -----: | ------------: | ------: | -----------: | -----------: | -------------: |
|         10 |  5,000 |         134.1 |    37.3 |         19.0 |         45.8 |           48.5 |
|       25 A | 12,500 |         352.2 |    35.5 |         26.8 |        187.7 |          227.9 |
|       25 B | 12,500 |         278.8 |    44.8 |         51.8 |         56.2 |           61.3 |
|         50 | 25,000 |         574.6 |    43.5 |        111.4 |        118.3 |          127.2 |

## Queue depth and wait

| Publishers | Waiting peak / mean | Cloudflare peaks, send / delivery | Wait p50 / p95 (s) | Worst wait (s) | Share waiting | Two-message batches / all batches |
| ---------: | ------------------: | --------------------------------: | -----------------: | -------------: | ------------: | --------------------------------: |
|         10 |            10 / 6.9 |                           11 / 10 |        14.9 / 40.4 |           44.3 |         82.2% |                           16 / 34 |
|       25 A |           25 / 15.4 |                           27 / 25 |       21.7 / 182.6 |          222.4 |         89.8% |                           47 / 78 |
|       25 B |           25 / 20.0 |                           25 / 25 |        47.3 / 51.4 |           55.3 |         90.6% |                           62 / 63 |
|         50 |           50 / 42.7 |                           50 / 50 |      106.6 / 113.3 |          118.4 |         94.9% |                         125 / 125 |

The 50-publisher run filled every batch. Each message waited a median of 106.6 seconds. The long tail at 25 A reflects a different problem. A few messages spent much longer waiting than their peers even though the average backlog was smaller.

## Fairness between publishers

| Publishers | Completed rounds at halfway, min–max | Largest gap | First release p95 (s) | Time to finish all five, min / p50 / max (s) |
| ---------: | -----------------------------------: | ----------: | --------------------: | -------------------------------------------: |
|         10 |                                  2–3 |           2 |                  40.9 |                         98.5 / 119.5 / 134.0 |
|       25 A |                                  0–5 |           5 |                 205.1 |                         78.3 / 249.9 / 352.0 |
|       25 B |                                  2–3 |           2 |                  57.0 |                        220.6 / 251.5 / 278.6 |
|         50 |                                  2–3 |           1 |                 122.2 |                        468.1 / 521.9 / 574.4 |

## Worker CPU and storage

| Publishers | Total CPU (s) | HTTP / queue CPU (s) | Peak invocation (s) | D1 rows written | R2 PUTs |
| ---------: | ------------: | -------------------: | ------------------: | --------------: | ------: |
|         10 |        25.481 |       6.088 / 19.393 |               1.135 |          79,860 |     550 |
|       25 A |        38.549 |      10.793 / 27.756 |               0.748 |         199,650 |   1,375 |
|       25 B |        62.406 |      10.840 / 51.566 |               1.315 |         199,650 |   1,375 |
|         50 |        69.489 |      24.008 / 45.481 |               0.594 |         399,300 |   2,750 |

The largest invocation across all runs used 1.315 seconds, under 5% of the [default 30-second consumer CPU budget](https://developers.cloudflare.com/queues/platform/limits/). CPU varied between deployments. Each publisher wrote exactly 7,986 D1 rows for 500 articles, including index and trigger effects, and stored 40 individual bodies and 15 packs. Verification compared D1 with the object counts and byte totals in the private buckets.

## Simulated GitHub traffic

| Publishers | GETs + token POSTs | Peak / min | Later peak / min | Queue alone, peak / min | One publisher, peak / min |
| ---------: | -----------------: | ---------: | ---------------: | ----------------------: | ------------------------: |
|         10 |           300 + 20 |        170 |              135 |                      85 |                        28 |
|       25 A |           750 + 83 |        252 |              160 |                      87 |                        30 |
|       25 B |           750 + 94 |        291 |              189 |                     120 |                        16 |
|         50 |        1,500 + 209 |        368 |              203 |                     104 |                        12 |

The connection burst alone generated four requests per publisher. In the 50-publisher run, 200 of the 368 calls in the busiest minute came from those initial connects. The highest count in a rolling minute after the first minute was 203. The peak for any individual publisher in that run was 12. The peak columns can refer to different minutes.

## Workload

Each synthetic publisher had a separate repository, GitHub App installation and Pages origin. All publishers in a run connected concurrently with 100 posts each. After a publisher's first 100 copies were ready, the driver invoked **Sync now** for that publisher with 100 more posts. Each publisher completed five releases and 500 posts. A publisher could have only one outstanding release, so the arrival rate fell as latency rose. The queue had a chance to drain as publishers completed their fifth release.

The [driver](run-sustained.mjs) polled roughly once per second. It never waited for an entire round to finish before submitting work from another publisher. Each release copied eight articles interactively and queued the remaining 92. The [publisher fixture](rich-pages.ts) used the existing Markdown templates, article hashes, topic tags and image references. Community verified and sanitized the bodies, indexed them in D1 and stored them in private R2. Image bytes are loaded on demand and no reader traffic was generated here.

Each run used separate Cloudflare Workers, a real Queue, a D1 database and a private R2 Standard bucket. Storage used Asia-Pacific location hints. The [production queue settings](../worker/wrangler.jsonc) allow one consumer invocation at a time, with up to two messages processed in parallel and a one-second batch timeout. The six-second pacing rule for automatic checks by the same owner stayed enabled. Cron was off on the temporary deployments so scheduled work could not take jobs from the queue. Production keeps periodic pulls and recovery.

## Why the 25-publisher run was repeated

The first 25-publisher run showed a long delay for a subset of publishers. The first publisher to finish all five releases did so in **78.3 seconds**. At that point, 13 publishers were still waiting for their first release to become fully readable. All 25 starts fell within 170 ms. The slowest first release took 227.9 seconds, including 222.4 seconds waiting for a consumer. By the time each publisher had one complete release, the run had already completed **85 of 125 releases**.

We repeated the workload on a fresh deployment with a new queue and independent storage. It took **26 completions** to reach the same milestone. Cloudflare [does not guarantee FIFO delivery](https://developers.cloudflare.com/queues/reference/how-queues-works/). The measurements establish that later arrivals overtook older messages. They do not identify an internal scheduling cause or establish that 25 publishers trigger a specific threshold.

At halfway in A, seven publishers had finished no releases while four had completed all five. In B, 12 publishers had finished two releases and 13 had finished three. Although B's median sync was longer, its p95 fell from 187.7 to 56.2 seconds. It also finished all 12,500 posts 73.4 seconds earlier. Both measurements are relevant to typical and worst-case experience.

## How to read the measurements

- **Sync time** starts at the beginning of the import in the HTTP Worker and ends when the last consumer finishes that release. It excludes client network time and the delay before the driver detects completion. Total elapsed time spans the first start through the last finish, including gaps between releases. Times use Worker timestamps. Medians average the central pair for even samples. P95 uses the nearest rank.
- **Queue wait** spans the Cloudflare message timestamp through consumer entry. Waiting includes any delivery delay. Outstanding includes active jobs until the importer finishes. The [summarizer](summarize-sustained.mjs) merges simultaneous events and integrates the number waiting over the whole run. It counts waiting time once per publisher when calculating the share of sync time spent waiting.
- **Backlog** is also sampled from [Cloudflare's queue metadata](https://developers.cloudflare.com/queues/observability/metrics/) at each send and batch delivery. These snapshots and the reconstructed waiting count can differ. A batch can still be awaiting acknowledgement when a publisher submits its next release. The two measures use different boundaries and sample times.
- **Fairness** measures completed releases per publisher at the first instant when at least half the releases are readable. The largest gap is the maximum difference between the most and least advanced publishers at any completion. Measuring progress only after drain would make every run appear perfectly fair.
- **CPU** sums the Community Worker's [tail traces](https://developers.cloudflare.com/workers/observability/logs/tail-workers/) once per invocation, including one trace for both messages in a pair. It includes synthetic publisher generation, sanitization and instrumentation. It excludes status probes, the private verification Worker and the tail Worker. **D1 writes** use importer statement metadata, including index and trigger effects. Setup, snapshot selection, telemetry and teardown are excluded.
- **GitHub requests** include all verification GETs and installation-token POSTs in the fixture. The [simulated Octokit transport](verification.ts) records a timestamp for each request. The rolling peak includes requests after the preceding 60-second boundary up to and including the current request. The later peak excludes the first 60 seconds entirely. No live GitHub API, publisher network or real secondary throttling was involved.

## Interpretation and limitations

The useful next comparison is to have D1 choose the oldest eligible source when a consumer slot opens. The queue would signal available work. Keep the conditional lease, revision guard, per-owner pacing and durable cooldowns. Compare the worst first-release wait, p95 sync time and additional D1 reads against the current source-specific messages before raising concurrency.

The [GitHub installation quota](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api) applies to requests made with an installation token. The aggregate count here combines many installations and includes installation lookup and token issuance. It cannot be subtracted from a single installation's hourly allowance. Interactive syncs and other GitHub clients can also consume capacity. Secondary throttling and real publisher response times remain untested.

Across the four runs every one of the 550 queue deliveries succeeded on its first attempt. All 850 measured Worker invocations had successful traces. The final checks found 55,000 readable article copies with unique keys per publisher, 6,050 R2 objects containing 581,928,900 bytes, zero failed sources and no active lease or pending cleanup. The importer wrote 878,460 D1 rows. The transport handled 3,706 simulated GitHub requests.

The [staging runbook](README.md#run-sustained-concurrent-imports) describes reproduction. The three initial cohorts overlapped on separate deployments. The independent repeat started later. We excluded an early attempt when new hostnames returned routing errors, stopped the drivers, checked the synthetic state, cleared those test stores and verified empty D1 and R2 before the measured runs. The readiness check now probes each hostname repeatedly before starting. Isolates may have been warm. At this sample size, the percentiles describe the recorded releases within each run. The design cannot estimate a failure probability, production capacity or backlog growth when submissions continue at a fixed external rate.
