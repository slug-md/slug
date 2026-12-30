# Mixed Community imports and GitHub rate limits

30 December 2026 UTC · Cloudflare staging · [Reproduction steps](README.md#measure-mixed-publication-sizes-and-rate-limits)

**Keep oldest-first scheduling. Bound incoming connections before raising the production consumer cap.** Two concurrent batches served every repository in the main completed runs without a queue retry. But two bursts of 150 connections returned HTTP 500s, and four of nine repositories under one installation needed scheduled recovery. Pacing new connections at two per second with at most six in flight let all 150 connect and finish. This is one tested operating point. Production still uses one batch.

All GitHub API traffic was simulated through the [private verification Worker](verification.ts). Workers, Queues, D1 and R2 ran on Cloudflare. These measurements exercise the application's protections and cannot establish a safe live GitHub request rate.

## How long publishers waited

Each of 10, 25 or 50 owners connected two 100-post sites and one 1,000-post site. One owner in each run substituted a 10,000-post site for the 1,000-post one. Each owner shared one installation across their three repositories. The control spread the same 30 publications over 30 installations. These were initial imports of complete sites. The [earlier concurrency comparison](oldest-results.md) used five incremental releases per site.

| Run         | Installations | Repos |  Posts | All ready (s) | Posts/s | Sync p50 / p95 (s) | First wait p95 (s) | Peak backlog |
| ----------- | ------------: | ----: | -----: | ------------: | ------: | -----------------: | -----------------: | -----------: |
| `single10`  |            30 |    30 | 21,000 |         379.6 |    55.3 |       87.0 / 154.2 |              125.9 |           30 |
| `shared10`  |            10 |    30 | 21,000 |         328.1 |    64.0 |       28.3 / 108.2 |               72.5 |           27 |
| `shared25`  |            25 |    75 | 39,000 |         512.5 |    76.1 |      122.6 / 279.2 |              239.3 |           71 |
| `limited25` |            25 |    75 | 39,000 |         548.8 |    71.1 |      168.6 / 302.5 |              286.6 |           73 |
| `steady50`  |            50 |   150 | 69,000 |         762.2 |    90.5 |      293.5 / 471.6 |              466.2 |          131 |

All-ready time starts with the first measured connect and includes the stagger between submissions. Sync runs from each repository's connect handler to the importer finishing its last copies. First wait runs from its first queue send attempt to its first automated verification. The backlog is the largest value reported by Queues at batch entry. It can miss short peaks. A message can wake work for another repository.

| Run         | 100 posts p50 / p95 (s) | 1,000 posts p50 / p95 (s) | 10,000 posts (s) | All smaller sites ready (s) |
| ----------- | ----------------------: | ------------------------: | ---------------: | --------------------------: |
| `single10`  |            84.6 / 105.4 |             100.5 / 154.2 |            379.5 |                       154.2 |
| `shared10`  |             21.7 / 35.2 |              79.2 / 108.2 |            328.1 |                       108.2 |
| `shared25`  |           112.4 / 251.8 |             182.3 / 303.4 |            512.4 |                       304.1 |
| `limited25` |           164.5 / 287.7 |             191.3 / 311.5 |            548.8 |                       337.4 |
| `steady50`  |           283.2 / 469.4 |             332.8 / 520.5 |            761.2 |                       625.0 |

The 10,000-post column is one observation per run. The final column uses the whole-run clock. In the four 30- and 75-repository runs, every repository received its first automated reservation before any received a second. In the paced run, all 150 had a turn by the time 154 reservations were recorded, 596.5 seconds after the first connect. The large site took ten automated turns. At 75 simultaneous submissions, all 74 smaller sites finished 208.4 seconds before the last large-site copy. Small-site p95 still reached 251.8 seconds. Oldest-first orders eligible claims by due time and repository ID and gives no preference to short jobs.

## Connection bursts

The [connection handler](../worker/blogs.ts) verifies the repository, indexes the publication, copies eight bodies and sends a continuation. The consumer cap only governs later work. The 75 simultaneous requests started within 228 ms. A 30-request ceiling spread the same 75 starts over 11.9 seconds, reducing the busiest simulated second from 242 calls to 114 at the cost of 36.3 seconds more elapsed time.

| 150 attempts on 50 installations                 | HTTP success | HTTP 500 | Sources committed | Committed despite HTTP 500 |
| ------------------------------------------------ | -----------: | -------: | ----------------: | -------------------------: |
| `shared50` submitted together                    |          129 |       21 |               149 |                         20 |
| `limited50` up to 30 in flight                   |           75 |       75 |                88 |                         13 |
| `steady50` one every 500 ms, up to six in flight |          150 |        0 |               150 |                          0 |

The two failed runs had Worker exceptions. We stopped the trials, checked persisted state twice and kept the partial audits separate. Neither included injected rate limits. The missing 10,000-post site in the simultaneous burst makes a timing comparison especially misleading. Incomplete traces prevent attributing failures to a specific operation or concluding that 30 in flight is worse. The paced run spread measured starts across 74.5 seconds. Two read-only status polls timed out during that run. The driver continued polling and collected all 235 importer traces.

**An HTTP failure can follow a successful commit.** A retry should reconcile the repository and revision in D1 before submitting more work. A global limit on new verifications and a per-owner budget for connect and manual sync would address the work that bypasses the automated six-second gate.

## Simulated GitHub pressure

| Run         | All calls | Peak/s | Peak/min | Background peak/min | Token POSTs total / peak per min | Peak per installation/min, all calls / token reads | Most token reads by one installation over the run |
| ----------- | --------: | -----: | -------: | ------------------: | -------------------------------: | -------------------------------------------------: | ------------------------------------------------: |
| `single10`  |       267 |    120 |      160 |                  88 |                          60 / 40 |                                              9 / 6 |                                                22 |
| `shared10`  |       243 |    107 |      199 |                  92 |                          36 / 31 |                                            22 / 12 |                                                30 |
| `shared25`  |       591 |    242 |      383 |                  92 |                         114 / 86 |                                            19 / 10 |                                                30 |
| `limited25` |       565 |    114 |      348 |                  71 |                          88 / 69 |                                            24 / 12 |                                                30 |
| `steady50`  |     1,034 |     26 |      486 |                  96 |                         107 / 57 |                                            22 / 12 |                                                30 |
| `hot`       |        56 |     28 |       44 |                  19 |                            2 / 2 |                                            44 / 28 |                                                36 |
| `faults`    |       135 |     60 |      110 |                  50 |                          18 / 17 |                                            22 / 12 |                                                15 |

Peaks are independent rolling one-second or 60-second maxima. Background covers queue and recovery handlers. All calls include the [App-authenticated installation lookup](https://docs.github.com/en/rest/apps/apps#get-a-repository-installation-for-the-authenticated-app) and [token creation](https://docs.github.com/en/rest/apps/apps#create-an-installation-access-token-for-an-app). Token reads count only repository and Pages GETs authenticated by an installation token. An installation can reuse a token inside a warm Worker.

For the 30-repository pair both runs made 69 checks and 138 token reads. Sharing installations coincided with **40% fewer token POSTs** and **9% fewer total calls**, while the busiest installation saw twice as many reads in one minute. The shorter shared run also concentrated traffic. Token reuse depends on isolate placement and lifetime.

[GitHub's REST limits](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api) give installation tokens at least 5,000 requests per hour per installation. The largest observed total was 36 reads on one installation, 0.72% of that minimum. With one successful automated check every six seconds and two such reads per check, the theoretical sustained rate is 1,200 reads/hour per owner. This excludes manual work and other app features. The current code paces by author ID, which maps one-to-one to a personal installation in this test.

Secondary limits include 100 concurrent requests across REST and GraphQL and 900 REST points per minute on a single endpoint. Among completed trials, each GET endpoint peaked at 143 requests per minute in the paced run. Token creation peaked at 86 POSTs per minute in the 75-repository burst. At the usual five points per POST that would be 430 points on that endpoint. GitHub can assign undisclosed costs and apply other limits. The fixture records starts, with no real network latency or live quota headers. Its aggregate requests per second cannot tell us actual request concurrency.

**Token creation is the immediate burst risk.** The 75-repository burst generated 56 token POSTs in a rolling second. The paced 150-repository run peaked at five in a second. [GitHub recommends](https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api) leaving at least a second between requests when issuing many mutating requests. Treat that as guidance even when the point estimate looks comfortable. Reuse valid tokens, combine concurrent requests for the same installation and pace token issuance across Workers. Track actual rate-limit headers during a limited rollout.

## Do the protections work?

**The D1 gate held.** We measured 289 intervals between consecutive automated reservations on the same installation. Every interval was at least six seconds. The tightest pair was 6.031 seconds apart. In that run one pair of installation lookups started only 5.990 seconds apart. D1 reserves work before the Comments RPC and the upstream lookup. A fixed reservation interval allows small variations in actual arrival times.

### Nine repositories competing for one installation

The `hot` run connected eight 100-post sites and one 1,000-post site together. They took 247.9 seconds to finish. Nine sends produced 27 deliveries, including 18 redeliveries. Only five deliveries found eligible work. The other 22 requested a retry, including four already on the fourth and final attempt. Four minute ticks finished the four remaining sites. There were no simulated upstream errors. The 28 token reads in the busiest minute included 18 from the initial connections.

This is a recovery and efficiency problem. Several messages can compete for the same six-second slot and consume their retries together. Coalesce waiting work into one delayed wakeup per owner, schedule it for the next eligible time and keep periodic recovery for lost wakeups.

### Injected errors and recovery

The `faults` run used six owners, each with 100, 100 and 1,000 posts. We delayed the first messages by 15 seconds so all siblings existed before the first automated repository GET failed for each of three owners. The other three owners provided a healthy comparison. All 18 sites finished in 261.4 seconds.

| Simulated response                  | Returned by Comments | D1 pause (s) | Sources paused | Early calls in scope | Manual probes blocked | First successful reservation for failed repo after deadline (s) |
| ----------------------------------- | -------------------: | -----------: | -------------: | -------------------: | --------------------: | --------------------------------------------------------------: |
| 403, remaining zero, reset in ~90 s |                  429 |       91.178 |            3/3 |                    0 |                   3/3 |                                                           122.3 |
| 429, retry after 75 s               |                  429 |       75.131 |            3/3 |                    0 |                   3/3 |                                                           145.1 |
| 503, retry after 75 s               |                  503 |       75.173 |            1/3 |                    0 |                   2/2 |                                                            19.1 |

All three D1 deadlines covered the requested delay. The two rate limits paused every existing repository for the affected owner and Community origin. Their first siblings restarted 60.1 and 22.5 seconds after the deadlines. Older eligible siblings, the shared pacing gate and the recovery cadence delayed each originally failing repository further. During the 503, siblings continued with seven calls. New connections were blocked even for that owner because the connect guard checks for any active source cooldown.

All eight manual probes returned HTTP 429 locally with zero fixture calls. They comprised a sync of each failed site, a sibling sync for each rate limit and a new connection for each affected owner. Seven, nine and eight sites belonging to healthy owners completed during the respective windows. These windows overlap. The test leaves first-ever connection failures unverified. The current pause is stored on existing source rows, so an owner without a source row has nowhere to persist it. It also leaves simultaneous in-flight calls and app-wide throttling untested.

## Worker and storage costs

| Run         | Total CPU (s) | Queue CPU (s) | D1 rows read | D1 rows written | R2 PUTs | Deliveries | Recovery ticks |
| ----------- | ------------: | ------------: | -----------: | --------------: | ------: | ---------: | -------------: |
| `single10`  |          45.9 |          38.3 |      188,606 |         336,003 |     892 |         39 |              0 |
| `shared10`  |          77.0 |          69.3 |      188,717 |         336,003 |     892 |         39 |              0 |
| `shared25`  |         161.4 |         143.2 |      349,950 |         623,913 |   1,807 |         84 |              0 |
| `limited25` |         167.6 |         152.7 |      350,022 |         623,913 |   1,807 |         84 |              0 |
| `steady50`  |         205.2 |         188.1 |      619,396 |       1,103,763 |   3,332 |        159 |              0 |
| `hot`       |           4.4 |           1.2 |       16,959 |          28,782 |     127 |         27 |              4 |
| `faults`    |          25.5 |          16.2 |       64,712 |         115,187 |     634 |         19 |              4 |

CPU sums importer Worker tail traces once per invocation, including instrumentation, synthetic Pages generation, recovery and probes. It excludes status polls and the private verification Worker. D1 counts cover importer statements including indexes and triggers. They exclude benchmark guards, telemetry, fault injection, status and audits.

**CPU is sensitive to the [fixture cache](rich-pages.ts).** The 20,000-post per-isolate cache can evict and regenerate a whole manifest during an import. In the 30-repository comparison the control generated 60 manifests representing 42,000 posts. The shared run generated 112 representing 85,000 posts. That difference confounds the CPU comparison. D1 writes and R2 PUTs were identical for matched publications.

## Measurement details

- The [staging entry](mixed.ts) calls the production connection, [oldest-first consumer and recovery code](../worker/blogs.ts). Each isolated deployment had its own queue, D1 database, private R2 bucket and verification Worker. Cloudflare reported a two-batch cap, two messages per batch, a one-second batch timeout and three retries. Two batches overlapped in each completed run. A batch can process two messages concurrently.
- The driver invoked the real recovery handler at elapsed minute boundaries throughout the fault test and when a healthy workload ran out of wakeups with work pending. Automatic cron was disabled. Multiple completions in a tick share its finish timestamp, an upper bound on readiness. Timing excludes pre-handler network and guard time. Each workload ran once and some overlapped in the same account. Timing differences are descriptive.
- The [fixture](rich-pages.ts) uses Markdown rendered offline, about 10.6 kB per stored body on average, with image references in 60% of articles. No reader or image downloads were included. The private Worker used the Comments verifier and Octokit with an intercepted transport and synthetic credentials.
- The [summarizer](summarize-mixed.mjs) checks trace joins, copy totals, repository completions and simulated calls. The [cooldown assessment](assess-cooldowns.mjs) compares persisted deadlines with fixture timestamps. Separate audits checked each repository's indexed count, unique body references, media count, failures and leases, then matched private R2 object counts, pack counts and bytes. Completed runs covered 387 repository imports and 198,000 posts. The two partial runs are excluded from these totals.
