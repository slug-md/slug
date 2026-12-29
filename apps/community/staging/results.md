# Community concurrent import measurements

Measured on Cloudflare on 29 December 2026 UTC. Each trial ran two blogs of the stated size together. All values below are for the **pair**. The [runbook](README.md) describes how to reproduce the experiment.

## Initial publication

Time is the sum of Cloudflare wall times from connect until every indexed body was ready. CPU is the sum of Community invocation CPU times. Intervals show the minimum and maximum of three trials. Peak CPU is the largest **single** invocation across all three trials.

| Posts per blog | Active time, median (range) |      CPU, median (range) | Peak CPU | Community D1 writes | Body D1 writes | GitHub requests, simulated | Scheduler ticks |
| -------------: | --------------------------: | -----------------------: | -------: | ------------------: | -------------: | -------------------------: | --------------: |
|            100 |       1.035 s (0.824–1.291) |         132 ms (112–212) |   167 ms |               3,196 |            200 |                      14–15 |               1 |
|          1,000 |       6.524 s (6.489–8.562) |       747 ms (706–1,172) | 1,080 ms |              31,998 |          2,002 |                         14 |               1 |
|         10,000 |    85.384 s (65.309–92.854) | 13,099 ms (7,759–13,859) | 1,482 ms |             320,124 |         20,002 |                         68 |              10 |

Both blogs connect in parallel and copy eight bodies each. The normal scheduler runs two imports in parallel and copies up to 1,024 more bodies per blog per minute. The harness drove it immediately over authenticated HTTP, omitting the wait between ticks. With an otherwise empty queue, the first two cases finish on the next tick. After connect, the largest case would normally take roughly 9–10 minutes plus the final tick (4.9–7.0 seconds here). That is a projection from the tick count, assuming no backlog or failures. No live cron was enabled.

There were 204, 2,004 and 20,028 simulated Pages file reads respectively, including manifests, parts and bodies. Those reads do not consume GitHub REST quota. The two larger cases each include cleanup of two superseded bodies from the preceding size. This adds two rows to each D1 counter. D1 counts [index writes](https://developers.cloudflare.com/d1/platform/pricing/) and trigger effects. Setup, telemetry, manual scheduling and trial resets are excluded. Across the 63 measured invocations both databases recorded 1,133,322 importer writes. Other operations also contribute to the Cloudflare bill.

## Subsequent checks

Each edit changed the first article and added one article **per blog**. These values are medians over the same three trials.

| Posts per blog | Unchanged wall / CPU | Edit wall / CPU | Unchanged / edit Community writes | Unchanged / edit body writes | Simulated GitHub calls, unchanged / edit |
| -------------: | -------------------: | --------------: | --------------------------------: | ---------------------------: | ---------------------------------------: |
|            100 |            78 / 3 ms |     122 / 12 ms |                            6 / 74 |                        0 / 4 |                                    6 / 6 |
|          1,000 |            92 / 5 ms |     193 / 64 ms |                            6 / 74 |                        0 / 4 |                                6–8 / 6–7 |
|         10,000 |           104 / 4 ms |    893 / 687 ms |                            6 / 74 |                        0 / 4 |                                    6 / 6 |

Unchanged checks read only the two roots. Changed snapshots require comparing the full metadata set even though only four bodies change. This explains the growing CPU time with flat write counts. The first 1,000-post poll hit a fresh isolate, generated both synthetic archives and took 525 ms wall and 190 ms CPU. It remains in the three-trial median. The warm repeats took 80 and 92 ms wall and 5 ms CPU each.

## Scope and limits

- The deployed Vinext Community Worker used real remote D1. Cloudflare reported R2 disabled for this account. A second D1 database stored sanitized text instead. In-memory source files were short, two-topic articles without media. The 10,000-post case used multipart manifests. Real Pages latency, large or complex articles, media and R2 can change these numbers considerably.
- The [Tail Worker](https://developers.cloudflare.com/workers/observability/logs/tail-workers/) recorded the Community Worker's CPU, wall time and outcome for each invocation. This includes the counters and readiness probe. It excludes separate fixture and telemetry Worker CPU. Cloudflare's [paid default](https://developers.cloudflare.com/workers/platform/limits/) is 30 seconds of CPU per HTTP invocation or sub-hourly cron invocation. Compare that limit with the peak column. All measured requests reached the NRT point of presence. Three trials per size are insufficient for tail latency estimates or a capacity guarantee.
- Every completed step checked both repository IDs, failure counts and the number of indexed and readable posts. All three runs finished. Two requests received Cloudflare 404 responses shortly after the initial deployment. Neither had a Worker trace. Their steps were run after checking progress, and only traced invocations appear in the results.

## GitHub safety

**Zero live GitHub requests were made by the benchmark.** A private Worker ran the Comments Pages verification code with an isolated Octokit transport, disposable signing key and synthetic responses. Successful checks issued one app-authenticated installation lookup, two installation-token GETs for repository and Pages, and sometimes a token creation POST. The POST count varied with token reuse. A 10,000-post pair required 22 checks across 11 invocations. Budget up to 88 requests in a cold-cache successful run before retries.

GitHub documents a [minimum of 5,000 REST requests per hour per installation](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api). The scheduler selects at most eight sources per minute. At sustained saturation that is 480 checks per hour, 480 app-authenticated lookups, up to 480 token mints and 960 installation-authenticated GETs before retries. If all GETs using installation credentials landed on one installation, that portion alone would use 19.2% of its minimum allowance. App-authenticated requests should be tracked separately. Manual actions, retries and Comments traffic add demand. No personal access token was involved.

The [secondary limits](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api#about-secondary-rate-limits) include 100 simultaneous requests across REST and GraphQL and 900 REST points per minute per endpoint. These ceilings do not guarantee that requests below them will succeed. GitHub [recommends serialization and backoff](https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api). The scheduler can overlap two checks. For live deployment, serialize GitHub verification per installation, monitor rate headers, and share cooldowns across sources using the same credentials. The new cooldown for a connected repository preserves upstream retry delays of up to 24 hours across scheduler, manual sync and OIDC wakeups. It does not impose an account-wide request budget.
