# Community imports with batched R2 writes

Cloudflare staging, 30 December 2026 UTC. Two blogs imported concurrently in each trial. At 10,000 posts **per blog**, the median time spent in active imports fell from 14 min 53 s to 1 min 53 s. The most reliable gains were fewer R2 writes and fewer verification requests. Worker CPU varied considerably.

## What we took from Wildebeest

Cloudflare’s [Wildebeest repository](https://github.com/cloudflare/wildebeest/blob/main/README.md) is archived and unsupported. The [architecture article](https://blog.cloudflare.com/welcome-to-wildebeest-the-fediverse-on-cloudflare/) describes a Mastodon-compatible service on Pages Functions, with D1 for relational data, Queues for federation, Durable Objects for consistent cache invalidation, Images for media and Access for authentication.

- Wildebeest’s [delivery code](https://github.com/cloudflare/wildebeest/blob/main/backend/src/activitypub/deliver.ts#L41-L79) batches up to 100 outbound deliveries at a time and a [separate Worker](https://github.com/cloudflare/wildebeest/blob/main/consumer/src/index.ts#L21-L52) processes them. Community already separates interactive connection from background imports. Here the expensive repeated operation was storing one private object per post. We applied the batching idea to storage. The R2 layout is specific to Slug.
- Keep D1 responsible for source leases, revisions, reader access and withdrawal. A stale cache could expose a withdrawn post. A Durable Object would add another coordination step to a path already guarded by D1 transactions. Keep the existing Comments authentication binding and on-demand images verified against each publisher’s digest.
- A useful next experiment is a [Queue message](https://developers.cloudflare.com/queues/) per **unfinished source** to avoid the wait for the next minute tick. Keep cron for periodic pulls and recovery. Cloudflare’s [at-least-once delivery](https://developers.cloudflare.com/queues/reference/delivery-guarantees/) calls for an idempotent claim, revision checks, per-source cooldowns and [individual retries](https://developers.cloudflare.com/queues/configuration/batching-retries/). Limit consumer concurrency and measure peak GitHub requests per minute before rollout. Shorter intervals can concentrate the same number of calls into a smaller window. This experiment used the existing scheduler.

## Import results

The control comes from the [previous three R2 trials](r2-results.md) at commit `ef8e3a3`. The new trials used the same realistic Markdown templates, source hashes, image mix, two-source scheduler, private R2 Standard buckets and D1. GitHub and publisher Pages were simulated. All figures below are for **both blogs together**. Active time and CPU are medians across three trials per configuration. Peak CPU is the maximum for one invocation across the three trials.

| Posts per blog | Active seconds, original → batched | Speedup | Total CPU seconds, original → batched | Peak CPU seconds, original → batched | Scheduled passes, original → batched |
| -------------: | ---------------------------------: | ------: | ------------------------------------: | -----------------------------------: | -----------------------------------: |
|            100 |                     11.401 → 2.945 |   3.87× |                         0.961 → 0.577 |                        0.760 → 0.787 |                                1 → 1 |
|          1,000 |                    95.130 → 10.700 |   8.89× |                         4.199 → 3.440 |                        1.233 → 6.650 |                                5 → 1 |
|         10,000 |                  893.139 → 113.028 |   7.90× |                       37.401 → 34.243 |                        1.692 → 8.117 |                           50–51 → 10 |

The runner drove each pass immediately over HTTP. Active time sums [Worker wall times](https://developers.cloudflare.com/workers/observability/logs/tail-workers/) for connection and all continuations. Real scheduling adds up to one minute before the first tick, then one minute between tick starts. With ten ticks, no contention or failures and a 7–10 second final pass, the 10,000-post case would take roughly **9–10 minutes plus the last pass** after connection. Real publisher latency could increase the number of passes.

| Posts per blog | R2 PUTs, original → batched | Body bytes in either run | D1 rows written, original → batched | Simulated GitHub requests, original → batched |
| -------------: | --------------------------: | -----------------------: | ----------------------------------: | --------------------------------------------: |
|            100 |                    200 → 22 |                2,116,460 |                       3,196 → 3,196 |                                       14 → 15 |
|          1,000 |                  2,000 → 78 |               21,170,580 |                     32,054 → 31,998 |                                    38–39 → 14 |
|         10,000 |                20,000 → 642 |              211,765,780 |           320,684–320,691 → 320,124 |                                  308–311 → 68 |

D1 writes include trigger and secondary-index effects. The same article rows and topic memberships are still needed. Fewer passes save a small number of scheduling writes. The 10,000-post pair used 66 verification GETs and two installation-token POSTs. The 100-post pair still needed 12 GETs and incurred one additional token cache miss. No live GitHub API traffic was generated by the importer.

### Variation and limits

| Posts per blog | Batched active seconds by trial | Batched CPU seconds by trial |
| -------------: | ------------------------------: | ---------------------------: |
|            100 |             4.213, 2.945, 2.395 |          1.061, 0.478, 0.577 |
|          1,000 |          14.118, 10.431, 10.700 |          6.844, 3.440, 3.420 |
|         10,000 |        149.711, 113.028, 99.110 |       72.014, 31.733, 34.243 |

The **mean** CPU for the largest pair rose from 43.281 to 45.997 seconds, while the median fell 8.4%. This sample does not establish a CPU saving. The largest invocation used 27% of the [30-second default CPU budget](https://developers.cloudflare.com/workers/platform/limits/) for paid HTTP Workers and one-minute schedules. The measurements cover the Community Worker, including simulated publisher serialization. They exclude verification and telemetry Workers. All measured requests entered at NRT. Trials overlapped on separate deployments with Asia-Pacific storage hints. The control ran earlier. The comparison changes both the storage layout and the continuation budget.

## How the importer changed

1. Each connection still stores the first eight copies individually. The [importer](../worker/publication.ts) validates the source digest, canonical URL and HTML for every article. The scheduler still runs two sources with up to three downloads each. It stops starting groups after 30 seconds per source.
2. During a large continuation, the [storage code](../worker/article-store.ts) groups up to 32 sanitized JSON bodies or 512 KiB in a private object. D1 retains separate byte offsets and lengths for each article. With two sources the source-byte budget rises from 2 to 12 MiB per blog. It scales down with the copy allocation when more sources share the tick. The importer checks budgets after each group of three. A single large body goes into its own object.
3. The existing revision guard commits the keys atomically. The reader uses [R2 ranged GETs](https://developers.cloudflare.com/r2/api/workers/workers-api-reference/#ranged-reads). Each image cache uses the complete article key. D1 withdrawal blocks access immediately. Cleanup erases released ranges with an ETag condition, preserves siblings and deletes an empty object. Erasing one article can require reading and rewriting up to 512 KiB. Vacated space stays allocated until the last sibling goes.
4. Manual syncs and retries use the previous small budget. A hard runtime stop leaves an expired lease, which now also causes a smaller retry. Existing D1 tables, single-object copies and publisher files remain compatible. See [rollout and rollback](../README.md#reading-full-articles).

## Updates, images and reads

Each unchanged poll wrote six D1 rows with no body writes. Editing one early post and adding another on each blog wrote 74 D1 rows and four individual objects. Both scenarios used six simulated GitHub calls at every size. The edit case does not measure subsequent erasure inside a packed object.

| Posts per blog | Unchanged ms, original → batched | Edit and add ms | Six first image reads ms | Six cached image reads ms |
| -------------: | -------------------------------: | --------------: | -----------------------: | ------------------------: |
|            100 |                        545 → 384 |       794 → 874 |                850 → 517 |                 281 → 183 |
|          1,000 |                        547 → 388 |       922 → 770 |                692 → 405 |                 283 → 173 |
|         10,000 |                        545 → 392 |   2,054 → 1,411 |                624 → 845 |                 287 → 195 |

The media control uses post 5 from each blog, an individual object in both configurations. The six images totaled 713,624 bytes. Their first reads required 12 R2 GETs and six PUTs. The repeat required six GETs and zero PUTs. The mixed timings for these unchanged paths illustrate run-to-run variability. A separate [packed article](https://slug-community-staging.lonr.workers.dev/articles/9c14629d-add4-4e3c-889b-9d09184ca567/planning-a-photo-walk-from-a-handful-of-notes-walk-00012) passed a rendered HTML check and both its images passed SHA-256 verification on first and repeat reads.

On the final read-only deployment, the [reader probe](read-articles.mts) compared 36 matched pairs over HTTP. Median time to receive the complete HTML was **256.5 ms for individual objects and 247 ms for ranges**. Packed reads were faster in 21 pairs, tied in one and slower in 14. The median within-pair difference was −13.5 ms. The longer post numbers added seven bytes of decoded HTML per pair. This small single-region sample showed no clear read penalty. It measures the client network path and server rendering together, excluding browser layout and subresources.

## Validation

- [Reproduction instructions](README.md) cover both formats. The 81 measured invocations had successful Cloudflare traces, with nine warmups excluded. Two HTTP 404s during temporary hostname propagation affected one warmup and one unchanged poll. Both were resumed after checking state. No connect or edit was repeated.
- Each D1 index held 22,206 readable articles with distinct keys, six edited titles, zero recorded failures and no active lease. Immediately after measurement each private bucket had 694 packs, 56 individual article objects including two superseded copies waiting for cleanup, and 18 cached images.
- Across all sizes and phases the new trials recorded 2,316 R2 PUTs, 162 GETs, 12 LISTs, 12 deleted objects, 711,771,714 bytes written, 1,066,674 D1 rows written and 399 simulated GitHub requests. The original runs wrote the same bytes with 66,690 PUTs. Setup, telemetry, external probes and teardown are excluded.
- The timed trials used serial cleanup. The final code also bounds cleanup to four independent operations at a time, handles a read racing physical erasure and backs off on an expired lease. These follow-up changes were covered locally. The staging reader probe used the final code. Both temporary repeats were removed and the main deployment returned to read-only mode.
