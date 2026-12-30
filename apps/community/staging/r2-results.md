# Community imports with R2 and rendered Markdown

Cloudflare staging, 29–30 December 2026 UTC. Each row represents **two concurrent blogs** of the stated size. Times are medians of three trials. Ranges are the observed minimum and maximum. [Reproduction instructions](README.md) and [previous short-post measurements](results.md) are in this directory.

## Time until both blogs are readable

| Posts per blog |      Active wall time, s |        Total CPU, s | Peak CPU, s | Scheduled passes |
| -------------: | -----------------------: | ------------------: | ----------: | ---------------: |
|            100 |       11.40 (9.93–11.60) |    0.96 (0.52–1.04) |        0.76 |                1 |
|          1,000 |      95.13 (90.93–96.74) |    4.20 (3.63–5.84) |        1.23 |                5 |
|         10,000 | 893.14 (880.45–1,059.05) | 37.40 (32.91–59.54) |        1.69 |            50–51 |

Active time sums Cloudflare's [Worker wall times](https://developers.cloudflare.com/workers/observability/logs/tail-workers/) for the connection and each scheduler invocation. CPU is the total time spent executing Community Worker code across those invocations. Peak is the highest single measured invocation in any of the three trials. The [Workers Paid default CPU limit](https://developers.cloudflare.com/workers/platform/limits/) for an HTTP request or a one-minute scheduled invocation is 30 seconds. Neither network waiting nor time between cron ticks counts toward that CPU limit.

The harness drove the scheduler immediately via HTTP. Normal scheduling runs at most once per minute. Each connection copies eight bodies. Further passes copy up to 1,024 bodies, stopping after a group reaches 2 MiB or 30 seconds per blog. With these bodies, a full pass typically advanced each blog by about 200 posts. With no competing queue or failures, expect one, five or 50–51 minute ticks respectively after connect. The longest case would typically finish about 49–51 minutes after connecting, plus the last pass. This is a projection. The actual cron was disabled.

## Import work

| Posts per blog | Community D1 rows written | R2 PUTs | R2 body bytes | Simulated Pages files | Simulated GitHub calls |
| -------------: | ------------------------: | ------: | ------------: | --------------------: | ---------------------: |
|            100 |                     3,196 |     200 |     2,116,460 |                   204 |                     14 |
|          1,000 |                    32,054 |   2,000 |    21,170,580 |                 2,012 |                  38–39 |
|         10,000 |           320,684–320,691 |  20,000 |   211,765,780 |         20,114–20,115 |                308–311 |

D1 writes include trigger and secondary-index work as reported by `meta.rows_written`. The 1,000- and 10,000-post imports also cleaned up two superseded records from the preceding edit. The timing includes benchmark counters and the progress query. Setup, forced scheduling, progress reads and telemetry storage are excluded from the write counts. R2 bytes are UTF-8 bytes of the sanitized objects. Image files load separately.

## Unchanged and edited publications

| Posts per blog | Unchanged wall / CPU, ms | Edit wall / CPU, ms | Unchanged / edit D1 writes | Unchanged / edit GitHub calls |
| -------------: | -----------------------: | ------------------: | -------------------------: | ----------------------------: |
|            100 |                  545 / 6 |            794 / 23 |                     6 / 74 |                     6–7 / 6–7 |
|          1,000 |                  547 / 9 |            922 / 75 |                     6 / 74 |                         6 / 6 |
|         10,000 |                  545 / 3 |         2,054 / 754 |                     6 / 74 |                     6–8 / 6–7 |

An unchanged check verifies the two GitHub Pages sites and reads two manifest roots. A changed publication requires comparing the full metadata set. The edit changes the first article and adds one short article per blog, with four new R2 objects in total. The larger publication therefore costs more CPU even though the write count stays flat.

## First and cached image reads

| Posts per blog | First wall / CPU, ms | Cached wall / CPU, ms | R2 GETs, first / cached | R2 PUTs, first / cached |
| -------------: | -------------------: | --------------------: | ----------------------: | ----------------------: |
|            100 |             850 / 23 |               281 / 5 |                  12 / 6 |                   6 / 0 |
|          1,000 |             692 / 14 |               283 / 5 |                  12 / 6 |                   6 / 0 |
|         10,000 |             624 / 12 |               287 / 4 |                  12 / 6 |                   6 / 0 |

For each size, two readers opened three images each. The six responses contained 713,624 bytes. The first read made six cache probes and six article-body reads, fetched six simulated Pages images, checked the published digests and wrote six image objects to R2. Repeating the read made six R2 GETs and no publisher requests. The harness checked every response’s status, type, cache directives and SHA-256. These are server-side delivery times for the whole batch. Browser network transfer, layout and decoding were outside the measurement.

## Interpretation

- For the 10,000-post pair, the previous short-body D1 setup took 85.38 seconds of active time, 13.10 seconds of CPU, ten scheduled passes, 320,124 D1 writes and 68 simulated GitHub calls. The new workload took about 10.5 times the wall time and 2.9 times the CPU. This comparison changes article size, markup, images, storage and trial overlap together. It cannot establish an R2-only slowdown.
- Worker CPU accounted for 3.7–5.6% of total active time for the largest pair. The maximum per invocation used 5.6% of the default CPU budget. The biggest opportunity is reducing time blocked on I/O during initial copy. A useful next experiment would measure individual R2 PUT, D1 and sanitizer durations, then compare small groups of articles stored together while preserving withdrawal and revision checks.
- The production scheduler verifies ownership and Pages at every continuation. At 10,000 posts, 102–103 checks made 306–309 GETs plus two token POSTs. Consequently the number of passes matters for GitHub quota. At one scheduled pass per minute the pair normally requires six GETs per minute during import. GitHub’s [rate limits](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api) also apply to other clients using those credentials. Real token reuse and retries will vary.

## Verification

The three D1 indexes each held 22,206 readable articles, including the six new posts. Every source had one edit, zero failures and no remaining lease. Each private bucket held 22,208 bodies and 18 cached images immediately after measurement. Two superseded bodies from the last edit were awaiting the next cleanup pass. The final staging smoke test also checked a rendered table, quoted text, syntax highlighting, a JavaScript asset and both image hashes in [a sample article](https://slug-community-staging.lonr.workers.dev/articles/e0c5d715-f51e-4a28-ac26-b80f395205bb/planning-a-photo-walk-from-a-handful-of-notes-walk-00002). That extra read was outside the benchmark.

## Test design

- All three trials used separate Workers, private Standard buckets and D1 indexes with Asia-Pacific location hints. The trials overlapped. Each Worker ran the same two-source scheduler and copied up to three bodies per source concurrently. All measured requests entered at NRT. A small sample from one region cannot predict global tail latency.
- Slug compiled the [Markdown templates](compile-content.mts) offline. Short notes, medium articles and longer essays contained 321, 810 and 1,642 whitespace-delimited words respectively, in a 40/40/20 mix. They include headings, lists, links, quotations, tables and syntax-highlighted code. Three texts are reused with numbered headings, distinct URLs and timestamps. They are synthetic.
- Forty percent of posts have no images, 30% have one, 20% have two and 10% have three. The workload reuses three generated PNG maps of 50,138, 108,610 and 198,064 bytes. The longest template has no images. Each post has two topics. Article copies pass through the normal HTML sanitizer and image URL rewriter.
- GitHub and Pages were simulated. All GitHub counts include actual Octokit request construction, installation lookup, repository and Pages lookups, and token creation on cache misses. No live GitHub API calls were made. Timings include local source serialization and omit external publisher latency and the separate verification and telemetry Workers’ CPU.
- The runner prewarmed the source manifests. One 100-post connect generated two fresh archives even after warmup. That sample is included. All large imports used warm archives. The first driver expected two checks even on a final pass with just one unfinished source. It stopped after recording the successful last copy. We validated readiness, allowed a single final check and resumed at the unchanged phase without repeating any imports. Cloudflare returned two untraced 404s shortly after the temporary hostnames were created. One affected a warmup and the other the first image batch. Both steps were run successfully after checking their state.
- R2 has a usage-based subscription. [Standard includes](https://developers.cloudflare.com/r2/pricing/) 10 GB-month of storage, one million Class A operations and ten million Class B operations per month account-wide. The 215 measured invocations recorded 66,690 R2 PUTs, 12 LISTs, 162 GETs and 12 deleted objects, 711,771,714 bytes written, 1,068,536 D1 rows written and 1,200 simulated GitHub requests. These totals include the edit and media phases. They exclude warmups, setup, external verification, telemetry and teardown.
