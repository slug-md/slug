# Oldest-first Community imports on Cloudflare

30 December 2026 UTC. Each comparison reads **direct delivery → oldest first**. The [control](direct.ts) follows the message's repository ID and revision, as in `27124b2`. The [new scheduler](../worker/blogs.ts) uses each delivery as a wakeup and claims the oldest eligible unfinished import in D1. The production configuration still permits one batch at a time. No production deployment was made.

**Oldest-first kept publishers within two releases of each other in all ten runs.** At a cap of two batches, direct delivery let one publisher get five releases ahead of another at both 25 and 50 publishers. With D1 selection the largest gap was two. The tradeoff was visible in the median. At 50 publishers a typical release took 6.3 seconds longer, while p95 fell by 67.9 seconds.

**Start with oldest-first and a cap of two for a limited rollout.** Among the oldest-first runs, cap two cut total time at all three sizes compared with one, with a lower simulated request peak than cap four. Four finished fastest at every size, but did not consistently improve p95 sync time. Before changing the default, test the aggregate verification budget with mixed release sizes and multiple repositories per installation.

Against the current one-batch direct configuration at 50 publishers, oldest-first at cap two shortened total time by **53%** (521.4 to 244.5 seconds) and p95 sync by **53%** (106.5 to 50.4 seconds). The simulated request peak rose **49%** (414 to 618 per minute). This comparison changes both settings. The matched rows below isolate the policy choice at each cap.

## Time until every article is readable

Each publisher added 100 posts five times. All-ready time covers the entire run. The remaining time columns describe individual releases. A and B are independent measurements at the same settings. We repeated the 50-publisher comparison at cap four because direct delivery was fastest in A and the effect of queue order varied across runs.

| Publishers | Cap | All ready (s) |       Posts/s |  Sync p50 (s) |  Sync p95 (s) | Slowest sync (s) |
| ---------: | --: | ------------: | ------------: | ------------: | ------------: | ---------------: |
|         10 |   1 |   98.4 → 87.5 |   50.8 → 57.1 |   17.8 → 16.0 |   19.5 → 18.4 |      22.9 → 19.7 |
|         10 |   2 |   97.6 → 63.8 |   51.2 → 78.4 |   16.2 → 10.1 |   27.0 → 18.9 |      30.5 → 22.3 |
|         10 |   4 |   84.5 → 52.6 |   59.2 → 95.1 |    10.7 → 7.2 |   31.3 → 19.3 |      32.2 → 22.8 |
|         25 |   1 | 243.6 → 254.6 |   51.3 → 49.1 |   46.0 → 49.8 |   50.6 → 56.0 |      52.8 → 58.0 |
|         25 |   2 | 192.3 → 126.0 |   65.0 → 99.2 |   16.6 → 22.6 |   89.3 → 26.1 |     133.6 → 30.7 |
|         25 |   4 | 114.5 → 111.9 | 109.2 → 111.8 |   18.9 → 17.2 |   33.9 → 31.7 |      40.6 → 35.1 |
|         50 |   1 | 521.4 → 567.0 |   47.9 → 44.1 | 100.8 → 109.7 | 106.5 → 119.2 |    109.6 → 124.2 |
|         50 |   2 | 315.5 → 244.5 |  79.2 → 102.2 |   39.2 → 45.5 |  118.3 → 50.4 |     160.7 → 57.7 |
|       50 A |   4 | 149.7 → 192.8 | 167.0 → 129.7 |   25.1 → 30.7 |   39.0 → 52.8 |      43.8 → 61.7 |
|       50 B |   4 | 194.0 → 159.1 | 128.9 → 157.1 |   21.5 → 26.3 |   72.3 → 42.5 |      95.3 → 49.5 |

**The cap-four winner changed on repeat.** At 50 publishers, direct delivery finished 43.1 seconds sooner in A. Oldest-first finished 34.9 seconds sooner in B. Direct delivery filled all 125 batches with pairs in A, but needed 145 batches in B. Oldest-first used 138 and 125 batches respectively. This can change throughput substantially even with the same configured limit. At cap one, 50 publishers progressed evenly under both policies and the D1 scheduler finished 45.6 seconds later.

## Fairness

The largest lead is the greatest difference in completed releases between any two publishers, sampled after every distinct completion timestamp. Halfway shows the range of completed releases per publisher when at least half the total were ready. The next column counts how many releases had completed by the time every publisher finished once. A value equal to the number of publishers means nobody completed a second release before the last first release. First wait runs from the producer's send attempt to the start of the batch that served that publisher.

| Publishers | Cap | Largest lead | Halfway range | Releases until everyone finished once | Worst first wait (s) | First sync p95 (s) |
| ---------: | --: | -----------: | ------------: | ------------------------------------: | -------------------: | -----------------: |
|         10 |   1 |        1 → 1 |     2–3 → 2–3 |                               10 → 10 |          17.5 → 15.0 |        22.9 → 19.7 |
|         10 |   2 |        2 → 1 |     2–3 → 2–3 |                               12 → 10 |          15.8 → 18.0 |        23.4 → 22.3 |
|         10 |   4 |        3 → 2 |     2–4 → 2–3 |                               11 → 10 |          27.1 → 18.5 |        32.2 → 22.8 |
|         25 |   1 |        2 → 2 |     2–3 → 2–3 |                               25 → 26 |          46.7 → 44.4 |        48.3 → 45.4 |
|         25 |   2 |        5 → 2 |     0–5 → 2–3 |                               96 → 25 |         128.9 → 25.8 |       101.2 → 30.0 |
|         25 |   4 |        3 → 1 |     1–4 → 2–3 |                               36 → 25 |          34.0 → 29.9 |        31.2 → 34.6 |
|         50 |   1 |        1 → 1 |     2–3 → 2–3 |                               50 → 50 |        102.4 → 107.1 |      104.8 → 108.5 |
|         50 |   2 |        5 → 2 |     1–5 → 2–3 |                              118 → 52 |         131.8 → 50.9 |        97.2 → 54.3 |
|       50 A |   4 |        2 → 2 |     2–3 → 2–3 |                               50 → 50 |          37.6 → 55.8 |        43.3 → 58.3 |
|       50 B |   4 |        5 → 1 |     0–5 → 2–3 |                              132 → 50 |          89.4 → 42.5 |        87.1 → 48.3 |

With 25 publishers at cap two, direct delivery had completed **96 of 125** releases when every publisher finally had one readable release. Oldest-first reached that milestone after **25**. When the first direct publisher finished all five releases, seven others still lacked their first. At 50 publishers with the same cap that happened to two publishers. Neither oldest-first run left anyone waiting for a first release at that point. The 25-publisher median rose from 16.6 to 22.6 seconds, and the slowest release fell from 133.6 to 30.7 seconds. Prior [sustained tests](sustained-results.md) also saw large variation in direct delivery between identical workloads.

Across the ten paired comparisons, oldest-first reduced the maximum lead six times and tied four times. It had lower p95 sync time in seven pairs.

The D1 statement orders by `next_check` and then `repo_id`. It reserves the owner's six-second verification slot, updates the revision and acquires the lease atomically. Unfinished sources receive a new due time after each turn. This is an ordering rule for eligible claims. Due times can precede a send, concurrent work can finish out of order, and owner pacing, failures or a lease can defer work.

## Queue depth and waiting

Cloudflare [autoscales batch consumers](https://developers.cloudflare.com/queues/configuration/consumer-concurrency/) up to the configured cap. A batch handles one or two messages in parallel. We measured overlapping batches from handler entry to the last importer finish, excluding the final telemetry insert. Both means are time-weighted over the whole run.

| Publishers | Cap | Batches active, mean / peak | Messages waiting, mean / peak | Message wait p95 (s) | Publisher wait to claim p95 (s) | Claim p95 (ms) |
| ---------: | --: | --------------------------: | ----------------------------: | -------------------: | ------------------------------: | -------------: |
|         10 |   1 |         0.82 / 1 → 0.78 / 1 |           6.5 / 10 → 6.8 / 10 |          14.9 → 14.8 |                     15.3 → 15.0 |      392 → 130 |
|         10 |   2 |         1.24 / 2 → 1.31 / 2 |           5.9 / 10 → 5.1 / 10 |          22.4 → 14.5 |                     22.9 → 15.3 |      476 → 198 |
|         10 |   4 |         1.56 / 4 → 1.74 / 4 |           5.4 / 10 → 5.0 / 10 |          26.8 → 14.7 |                     27.2 → 14.8 |      388 → 166 |
|         25 |   1 |         0.82 / 1 → 0.77 / 1 |         19.9 / 25 → 20.6 / 25 |         46.2 → 108.1 |                     46.5 → 52.6 |      253 → 128 |
|         25 |   2 |         1.32 / 2 → 1.54 / 2 |         14.0 / 25 → 17.7 / 23 |          83.8 → 22.0 |                     84.1 → 22.4 |      330 → 216 |
|         25 |   4 |         2.52 / 4 → 2.29 / 4 |         15.3 / 24 → 16.3 / 25 |          29.5 → 30.6 |                     29.9 → 26.3 |      485 → 305 |
|         50 |   1 |         0.84 / 1 → 0.84 / 1 |         42.6 / 49 → 42.6 / 49 |        102.0 → 209.7 |                   102.5 → 115.0 |      367 → 217 |
|         50 |   2 |         1.52 / 2 → 1.54 / 2 |         34.3 / 48 → 40.5 / 49 |         112.2 → 46.7 |                    112.7 → 47.0 |      488 → 213 |
|       50 A |   4 |         2.89 / 4 → 2.71 / 4 |         35.9 / 50 → 37.2 / 48 |         33.2 → 117.6 |                     33.6 → 47.6 |      513 → 252 |
|       50 B |   4 |         2.55 / 4 → 2.84 / 4 |         29.1 / 50 → 36.3 / 50 |          67.5 → 36.1 |                     67.9 → 36.5 |      387 → 278 |

A message can wake a consumer that serves a different publisher. The message clock runs from the Queue timestamp to handler entry. The publisher clock runs from that publisher's send attempt to its D1 claim, including any pacing delay. Claim time alone starts at handler entry. Its p95 fell in all ten pairs. The new claim combines selection and lease acquisition in one D1 statement where direct delivery needed a lookup and an update. For example, at 50 publishers and cap four in run A, p95 message wait reached 117.6 seconds with oldest-first, yet p95 publisher wait to claim was 47.6 seconds. Use the latter to assess service to publishers. Waiting depth counts messages awaiting handler entry, excluding work in flight.

## Worker CPU and storage

Total CPU sums the producer and queue [tail traces](fixture.ts) once per invocation. Peak CPU is the cost of the most expensive single invocation, potentially serving two publishers. D1 counts cover importer statements including index and trigger effects. Queue reads per release include all continuation work. Status, fixture selection, benchmark guards, telemetry storage and audits are excluded from importer D1 counts.

| Publishers | Cap |       CPU (s) | Queue CPU (s) | Peak CPU (ms) |      D1 rows read | Queue reads per release |
| ---------: | --: | ------------: | ------------: | ------------: | ----------------: | ----------------------: |
|         10 |   1 |   19.0 → 16.7 |   13.9 → 11.5 |   1,415 → 735 |   53,774 → 53,899 |           468.8 → 471.3 |
|         10 |   2 |   26.3 → 22.9 |   21.0 → 15.0 | 1,414 → 1,194 |   53,775 → 53,963 |           468.8 → 472.5 |
|         10 |   4 |   25.1 → 21.1 |   18.9 → 12.9 | 1,060 → 1,215 |   53,773 → 53,994 |           468.7 → 473.2 |
|         25 |   1 |   74.5 → 44.7 |   58.9 → 31.1 |   1,492 → 807 | 134,458 → 134,763 |           468.9 → 471.3 |
|         25 |   2 |   65.2 → 65.6 |   43.4 → 44.9 | 1,389 → 1,344 | 134,450 → 134,989 |           468.8 → 473.1 |
|         25 |   4 |   46.7 → 58.2 |   34.3 → 47.0 |   865 → 1,290 | 134,458 → 135,115 |           468.9 → 474.2 |
|         50 |   1 |  145.2 → 73.6 |  110.6 → 47.8 |   1,536 → 666 | 268,931 → 269,554 |           468.9 → 471.4 |
|         50 |   2 | 124.1 → 129.0 |  101.3 → 92.3 | 1,586 → 1,347 | 268,931 → 269,945 |           468.9 → 473.0 |
|       50 A |   4 |   72.9 → 71.1 |   52.0 → 38.5 |   1,307 → 652 | 268,935 → 270,395 |           469.0 → 474.8 |
|       50 B |   4 |   67.0 → 65.9 |   39.6 → 42.6 |     808 → 868 | 268,934 → 270,624 |           469.0 → 475.7 |

Oldest-first added **2.4–6.8 queue rows read per release** and **0.23–0.63%** to total importer reads. Worker CPU varied in both directions. At 50 publishers with a cap of two, the new scheduler used 129.0 CPU seconds compared with 124.1. At 25 publishers with the same cap, both used about 65 CPU seconds.

| Publishers |  Posts | D1 rows written | R2 PUTs |
| ---------: | -----: | --------------: | ------: |
|         10 |  5,000 |          79,860 |     550 |
|         25 | 12,500 |         199,650 |   1,375 |
|         50 | 25,000 |         399,300 |   2,750 |

These counts were identical across policies and caps at each size. Each producer wrote eight individual objects. Its continuation put the other 92 bodies in three packs. The original D1 indexes supported the claim without a schema change. The eligible-source lookup can pass over leased, throttled or already-complete due sources. A large overdue cron backlog could therefore cost more reads.

## Simulated GitHub traffic

| Publishers | Cap |   Total calls |  Peak/min | Queue peak/min | Peak/min after 60 s | Peak/min per owner |
| ---------: | --: | ------------: | --------: | -------------: | ------------------: | -----------------: |
|         10 |   1 |     329 → 330 | 233 → 258 |      106 → 118 |             96 → 72 |            26 → 30 |
|         10 |   2 |     332 → 349 | 256 → 343 |      122 → 172 |              76 → 6 |            30 → 36 |
|         10 |   4 |     329 → 351 | 269 → 351 |      147 → 174 |              69 → — |            32 → 36 |
|         25 |   1 |     856 → 844 | 322 → 339 |      135 → 124 |           221 → 203 |            19 → 19 |
|         25 |   2 |     864 → 889 | 369 → 553 |      163 → 244 |           305 → 333 |            32 → 27 |
|         25 |   4 |     867 → 869 | 571 → 599 |      299 → 295 |           296 → 333 |            33 → 29 |
|         50 |   1 | 1,742 → 1,713 | 414 → 394 |      120 → 120 |           235 → 222 |            12 → 12 |
|         50 |   2 | 1,702 → 1,728 | 556 → 618 |      226 → 254 |           375 → 461 |            25 → 19 |
|       50 A |   4 | 1,701 → 1,795 | 830 → 719 |      423 → 347 |           731 → 719 |            22 → 19 |
|       50 B |   4 | 1,733 → 1,720 | 760 → 800 |      372 → 382 |           643 → 753 |            32 → 22 |

Every verification made three GETs against the [local Octokit transport](verification.ts). Installation token POSTs varied with fixture reuse. The totals include both. Each peak is an independent rolling 60-second maximum across the indicated requests. The overall peak includes the connection burst if it falls in the busiest minute. The queue column isolates consumer traffic and the later peak discards the first 60 seconds. A dash means the run finished inside the first minute. The owner column shows the highest count for any one publisher across all request types.

For 50 publishers the first connections alone generated 200 calls. The aggregate combines many installations and request types. It cannot be compared directly with [one installation's GitHub allowance](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api). A higher cap can compress the same verification work into a shorter interval. No real GitHub requests, token issuance, rate-limit responses or publisher network latency were involved.

## Method and checks

- [Reproduction commands](README.md#run-sustained-concurrent-imports) use separate Workers, an authenticated benchmark endpoint, a private verification fixture, a Cloudflare Queue, D1 and private R2 Standard per run. Storage used Asia-Pacific location hints. The two policies used the same bundle and instrumentation in each pair. The cap was checked against deployed queue settings. Batches used a one-second timeout and up to three retries. Periodic pulls stayed enabled in the product and were disabled in the benchmark to isolate queue service.
- Each synthetic owner had a separate repository and installation. All owners connected concurrently. The spread between the first and last start ranged from 18 to 237 milliseconds. The [driver](run-sustained.mjs) polled approximately once a second and started each owner's next sync independently once its previous release was ready. This is a closed loop. Slower service reduces arrivals. The result does not establish a maximum sustained arrival rate.
- The [publication fixture](rich-pages.ts) supplied Markdown-derived bodies with topic tags and image references. The importer verified manifests, sanitized content, wrote R2 objects and updated D1. No reader fetched image bytes. Measurements include synthetic content generation and benchmark code in the measured Worker. Separate fixture Worker CPU and status requests are outside the CPU totals.
- The [summarizer](summarize-sustained.mjs) pairs producer and consumer by claimed owner and release. Sync starts inside the HTTP importer and ends when that release's final copy is committed. Overall elapsed time includes the driver's gaps between releases. Percentiles pool the releases in a run. P95 uses nearest rank. Time is based on Worker timestamps.
- Deployments overlapped on the same account with independent resources. Queue batching, placement, cold starts and service latency can vary. Most settings have one observation per policy. Differences between the runs are descriptive and cannot isolate scheduling overhead from platform variation.

Across all 20 runs, the Workers processed **305,000 posts** and **3,050 first-attempt deliveries**. All 4,707 measured invocations had successful traces. Importer totals were 4,871,460 D1 rows written, 3,287,660 rows read and 21,043 simulated API calls (18,300 GETs and 2,743 token POSTs). Independent D1 checks found 500 distinct body keys per publisher with no failed source, outstanding lease or pending cleanup. The private bucket listings matched all 33,550 objects and 3,227,079,900 bytes. Temporary Workers, queues, databases and buckets were removed.
