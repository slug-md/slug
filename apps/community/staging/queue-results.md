# Community background imports with Cloudflare Queues

Cloudflare staging, 30 December 2026 UTC. **Use batches of up to two messages and keep minute cron enabled.** Two blogs with 10,000 posts each finished in a median of 3 min 56 s. The previous minute schedule would take about 9 min 43 s under the assumptions below. The benefit comes from avoiding repeated waits between pulls. The import work itself took longer and used more median CPU.

## Time until both blogs were readable

Three independent trials per configuration. Sizes are **per blog**. Times are seconds from the start of connection until the last body was ready. The Queue columns show measured medians and observed ranges. The cron estimate assumes 30 seconds until the first tick. The active cron column shows the actual time spent in the earlier Workers with no scheduling delay.

|  Posts | Cron active | Cron elapsed, modeled |               One message |        Up to two messages |
| -----: | ----------: | --------------------: | ------------------------: | ------------------------: |
|    100 |       2.945 |                32.945 |      9.931 (9.496–12.422) |     10.248 (7.245–13.236) |
|  1,000 |      10.700 |                40.700 |    50.881 (45.115–52.995) |    26.225 (25.537–49.945) |
| 10,000 |     113.028 |               583.021 | 252.449 (246.022–266.916) | 236.337 (229.872–273.905) |

The [packed R2 control](packed-results.md) at `e8054e2` used HTTP to trigger each pass immediately. We reused its measured connect, tick and CPU traces. For each trial, the estimate adds connection time, the first wait, 60 seconds per interval between tick starts and the final tick's wall time. All passes fit within a minute. There were 1, 1 and 10 ticks respectively. A first wait of 0–60 seconds shifts each estimate by −30 to +30 seconds. This assumes no scheduling lag, contention or retries.

For 100 or 1,000 posts, a tick within about 7 or 16 seconds of connection can beat the paired median. At 10,000 posts, even the slowest paired trial finished well before the earliest modeled cron completion. The paired median saved **5 min 47 s (59%)** against the 30-second model.

## Delivery and parallelism

- The single-message configuration allowed two simultaneous invocations. Cloudflare [scales consumers automatically](https://developers.cloudflare.com/queues/configuration/consumer-concurrency/). The configured limit is a ceiling. At the two smaller sizes the two consumer jobs ran sequentially in all three trials. At 10,000 posts, the two sources overlapped for a median of 190 seconds.
- The selected [configuration](../worker/wrangler.jsonc) allows one invocation with up to two messages, a one-second batch timeout and three retries. Each message can process up to 1,024 bodies. The two jobs shared an invocation in two of three trials at each smaller size. At 1,000 posts, the split trial took 49.945 seconds. At 10,000 posts all 60 messages were delivered in pairs. The ranges for the two queue configurations overlap. The sample does not establish a consistent advantage at that size.
- The median active times for paired imports were 5.564, 24.215 and 224.706 seconds. These merge overlapping intervals. Median time with no active import at 10,000 posts was 11.631 seconds. A larger backlog or a slow source can hold up the next batch. Measuring sustained capacity would require a longer test with more than two simultaneous publishers.

## Worker CPU and storage

Each CPU entry is the median **sum** across invocations for both blogs, followed by the **maximum single invocation** across all three trials. All units are seconds. D1 rows written include triggers and index updates. Both consumer configurations issued the same D1 writes and R2 PUTs for initial imports.

|  Posts | Cron CPU total / peak | One message CPU total / peak | Up to two CPU total / peak | D1 rows, cron → queue | R2 PUTs, all |
| -----: | --------------------: | ---------------------------: | -------------------------: | --------------------: | -----------: |
|    100 |         0.577 / 0.787 |                1.050 / 1.079 |              0.838 / 1.537 |         3,196 → 3,196 |           22 |
|  1,000 |         3.440 / 6.650 |                4.925 / 2.933 |              6.146 / 7.609 |       31,998 → 31,996 |           78 |
| 10,000 |        34.243 / 8.117 |               47.583 / 5.766 |             39.633 / 6.672 |     320,124 → 320,122 |          642 |

The largest measured queue invocation used 7.609 seconds, about 25% of the [default 30-second consumer CPU limit](https://developers.cloudflare.com/queues/platform/limits/). At 10,000 posts, paired median CPU rose 16%. Mean CPU fell from 45.997 to 40.139 seconds because one earlier trial used 72.014 seconds. There is no reliable CPU saving in this sample.

The connection Worker prewarmed the synthetic publisher. Separate consumer isolates regenerated fixture archives during measured work. At 10,000 posts the median was zero regenerations in the control, four with single messages and two with pairs. The fixture constructs and serializes articles in the Community Worker. Live publisher network latency, isolate placement and CPU costs can differ. The measured CPU includes instrumentation and excludes the private verification and tail Workers. The timings cannot isolate the cost of the Queue service.

## GitHub and periodic checks

**Zero live GitHub requests.** The fixture ran the Comments verification path with a simulated Octokit transport. Totals include installation token POSTs. The peak is an estimate for the busiest rolling 60 seconds within any initial import, combining both publishers and assigning each verification's calls to its invocation start.

|  Posts | Cron calls | One message calls | Up to two calls | GETs in all configurations | Peak calls per minute, one / up to two |
| -----: | ---------: | ----------------: | --------------: | -------------------------: | -------------------------------------: |
|    100 |         15 |                16 |              16 |                         12 |                                16 / 16 |
|  1,000 |         14 |                16 |              16 |                         12 |                                16 / 16 |
| 10,000 |         68 |                70 |      70 (70–72) |                         66 |                                22 / 28 |

The extra calls were token cache misses. The paired 10,000-post trials used four, six and four token POSTs. The busiest minute estimates a burst across installations. The [importer](../worker/blogs.ts) spaces automatic verification starts for the same owner by at least six seconds across cron and queue jobs. Both respect stored cooldowns. A GitHub 429 pauses connected repositories for that owner at the same Community origin. A 503 with `Retry-After` pauses that source. Other traffic, interactive actions and [GitHub's primary and secondary limits](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api) still matter.

The harness made completed sources due twice through the periodic scheduler. The first check left both sources unchanged. The second edited one article and added another on each blog. Values below are median Worker wall times in milliseconds for the paired configuration.

|  Posts | Unchanged | Edit and add | Six first image reads | Six cached reads |
| -----: | --------: | -----------: | --------------------: | ---------------: |
|    100 |       832 |        1,160 |                   752 |              324 |
|  1,000 |     1,187 |        1,570 |                   636 |              298 |
| 10,000 |     2,400 |        4,191 |                 1,160 |              291 |

The unchanged checks wrote 6, 8 and 8 D1 rows respectively. At the larger sizes, cleanup of two superseded objects from the preceding size moved from the first cron continuation to the next periodic check. This accounts for the two-row difference in initial imports. Each edit wrote 74 D1 rows and four individual R2 bodies. Each check used six to eight simulated calls. The media checks fetched the same 713,624 bytes on first and repeat reads. Cached reads required six GETs and no PUTs.

## Reproduction and checks

1. Follow the [staging runbook](README.md). Each configuration used three new deployments with independent real Cloudflare Queues, D1 and private R2 Standard buckets with Asia-Pacific storage hints. Trials within a configuration overlapped. HTTP requests entered at NRT. Consumer placement was not measured. Both publishers used the same Markdown-derived articles, hashes, sanitizer, images and packed body format as the control.
2. Staging disabled cron during initial imports to isolate queue delivery. The driver only queried status every two seconds. The elapsed metric uses Worker timestamps, excluding probe lag. The harness separated forced periodic checks by 6.5 seconds to retain owner pacing. Warmups, progress reads, forced due times and telemetry writes are excluded from importer counters. The previous control and the two queue configurations ran at different times.
3. The [summarizer](summarize.mjs) joined every per-message record to its batch trace and counted each invocation's CPU once. The single configuration had 117 measured invocations and the paired one had 83, including checks and image reads. All 144 messages succeeded on their first delivery. One client TLS error preceded a 1,000-post unchanged check. We checked D1 and resumed that phase without replaying an import.
4. Each configuration across all phases and sizes wrote 1,066,674 D1 rows and 711,771,714 R2 bytes in 2,316 PUTs, matching the control. Each D1 database ended with 22,206 readable articles, distinct body keys, six updated titles, no recorded failures and no active leases. Each bucket had 694 packs, 56 individual bodies and 18 cached images.
5. Local D1 tests cover duplicate delivery, stale revisions, simultaneous cron, missing sends, owner pacing, cooldowns and independent retries. Production retains minute cron for periodic pulls, deployment hints, cleanup and recovery. The tests exercised these races locally. The timed trials did not induce outages or live rate limits. All six temporary deployments and their backing resources were removed. The existing read-only staging site remained in place.
