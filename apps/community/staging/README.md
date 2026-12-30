# Cloudflare staging

The read-only deployment serves Community and synthetic articles at its own workers.dev hostname. Login, Comments, deployment hints and cron are disabled. R2 staging can serve published images. The measurement build reserves the image route for the controlled reads and adds an authenticated benchmark endpoint. Neither build binds production services or GitHub credentials.

See the [mixed workload and rate-limit results](mixed-results.md), [oldest-first scheduling and concurrency results](oldest-results.md), [sustained import results](sustained-results.md), [Queues comparison](queue-results.md), [batched R2 comparison](packed-results.md), [original R2 results](r2-results.md) and the earlier [short-article results](results.md).

## Measure mixed publication sizes and rate limits

The [mixed benchmark](mixed-results.md) uses [oldest-first selection](../worker/blogs.ts), a maximum of two consumer batches and up to two messages per batch. It connects immutable sites with 100, 1,000 or 10,000 posts. Each [synthetic repository](mix.ts) gets a unique ID. Repositories of the same personal owner share an installation and can reuse an installation token within one warm verification Worker. The [verification fixture](verification.ts) timestamps requests and intercepts both App and installation authentication. Use only synthetic data and keep both Workers isolated from real services.

| Scenario                           | Workload                                                                         |
| ---------------------------------- | -------------------------------------------------------------------------------- |
| `shared10`, `shared25`, `shared50` | Three repositories per installation, submitted together                          |
| `single10`                         | Same size mix as `shared10` with 30 separate installations                       |
| `limited25`, `limited50`           | Same publications, at most 30 simultaneous connect requests                      |
| `steady50`                         | 150 repositories, one new connect every 500 ms with at most six in flight        |
| `hot`                              | One installation with eight 100-post repositories and one 1,000-post repository  |
| `faults`                           | Six installations with three repositories each, three injected upstream failures |

Start with `shared10`. Both `shared50` and `limited50` generated HTTP 500s in staging. Use `steady50` for paced arrivals. Each run uses paid resources. Create a fresh isolated deployment for each scenario. The following commands run from the workspace root.

```sh
scenario=shared10
name="slug-community-staging-x$scenario"
pnpm --filter community exec wrangler queues create "$name-imports"
pnpm --filter community exec wrangler d1 create "$name-packed" --location=apac --update-config=false
pnpm --filter community exec wrangler r2 bucket create "$name-packed-articles" --location=apac --storage-class=Standard
export SLUG_BENCH_TOKEN=$(openssl rand -hex 32)
pnpm --filter community exec wrangler d1 list --json | node apps/community/staging/config.mjs --benchmark --mixed="$scenario"
pnpm --filter community exec wrangler d1 migrations apply DB -c staging/stage.generated.json --remote
pnpm --filter community exec wrangler d1 execute DB -c staging/stage.generated.json --remote --file=staging/schema.sql
pnpm --filter community exec wrangler deploy -c staging/fixture.generated.json
pnpm --filter community exec vite build --mode staging
pnpm --filter community exec wrangler deploy -c out/staging/server/wrangler.json
export SLUG_STAGE_ORIGIN=https://$name.YOUR-SUBDOMAIN.workers.dev
node apps/community/staging/run-mixed.mjs > "/tmp/$name.json"
node apps/community/staging/summarize-mixed.mjs "/tmp/$name.json" > "/tmp/$name-metrics.json"
unset SLUG_BENCH_TOKEN SLUG_STAGE_ORIGIN
```

As with the sustained tests, the [measurement entry](mixed.ts) needs no static assets. Wait for the hostname to propagate. The [driver](run-mixed.mjs) posts authenticated requests and polls D1 through the Worker. The deployment has no automatic cron. The driver calls the production recovery handler at one-minute boundaries throughout the fault scenario and when other workloads have pending sources with no remaining deliveries or leases.

The fault scenario delays the first sends by 15 seconds. The first automated repository GET for writers 1–3 respectively returns a primary-limit 403 with a reset timestamp, a secondary-limit 429 with `Retry-After`, and a 503 with `Retry-After`. The driver takes a D1 snapshot and probes manual sync and connect during cooldown. The [assessment](assess-cooldowns.mjs) checks scope, deadlines, rejected probes, observed fixture calls and the first successful recovery reservation. A driver interruption loses this snapshot. Use a fresh fault run.

Never replay an ambiguous write automatically. Compare `staging_mixed_actions`, `staging_imports`, `staging_cpu` and `blog_sources`. A repository can commit before its HTTP response or its trace is recorded. Only use `--resume` on a stopped, healthy non-fault deployment with complete producer records. Exclude interrupted runs from the main timing comparison. The [summarizer](summarize-mixed.mjs) rejects missing traces, duplicated completions and incomplete copies. Compare the final D1 indexes and private R2 key counts and bytes with the measured totals. On completion or failure detach the consumer, remove both disposable Workers and the matching queue, then clear only the synthetic bucket and database. Restore the original local staging configuration.

## Run sustained concurrent imports

Use a fresh deployment per cohort. Each publisher connects a 100-post blog and adds another 100 posts through **Sync now** after each completed release until all 500 posts are readable. Each runs independently, so a fast publisher can finish several releases while others wait. The driver does not invoke cron. It checks status roughly once per second and waits for the real Queue and the matching Cloudflare CPU traces.

The example uses 10 publishers with oldest-first scheduling and a consumer cap of two. For the full comparison cross `n=10,25,50` with `policy=direct,oldest` and `cap=1,2,4`. Each invocation still handles up to two messages. The [direct control](direct.ts) follows the repository and revision in each delivery, as in commit `27124b2`. The [current consumer](../worker/blogs.ts) claims the oldest eligible work in D1. Run these commands from the workspace root with Wrangler authenticated and R2 enabled. Use the actual staging account subdomain in the final commands. Each run consumes Cloudflare resources. Keep the token private and use a new one per deployment.

```sh
n=10
policy=oldest
cap=2
case "$policy" in
  direct) prefix=d ;;
  oldest) prefix=o ;;
  *) exit 1 ;;
esac
name="slug-community-staging-m$prefix$cap-$n"
pnpm --filter community exec wrangler queues create "$name-imports"
pnpm --filter community exec wrangler d1 create "$name-packed" --location=apac --update-config=false
pnpm --filter community exec wrangler r2 bucket create "$name-packed-articles" --location=apac --storage-class=Standard
export SLUG_BENCH_TOKEN=$(openssl rand -hex 32)
pnpm --filter community exec wrangler d1 list --json | node apps/community/staging/config.mjs --benchmark --sustained="$n" --scheduler="$policy" --concurrency="$cap"
pnpm --filter community exec wrangler d1 migrations apply DB -c staging/stage.generated.json --remote
pnpm --filter community exec wrangler d1 execute DB -c staging/stage.generated.json --remote --file=staging/schema.sql
pnpm --filter community exec wrangler deploy -c staging/fixture.generated.json
pnpm --filter community exec vite build --mode staging
pnpm --filter community exec wrangler deploy -c out/staging/server/wrangler.json
export SLUG_STAGE_ORIGIN=https://$name.YOUR-SUBDOMAIN.workers.dev
node apps/community/staging/run-sustained.mjs > "/tmp/stream-$name.json"
node apps/community/staging/summarize-sustained.mjs "/tmp/stream-$name.json" > "/tmp/metrics-$name.json"
```

Finish building and deploying one cohort before replacing its generated configuration. For an independent repeat, append `-t2` or `-t3` to `name` before creating resources and pass `--trial=2` or `--trial=3` to the generator. To reproduce the original direct runs, omit both scheduler and concurrency flags and use `name=slug-community-staging-s$n`.

The [sustained entry point](sustained.ts) handles only authenticated POSTs. To skip the unused static client upload, remove the generated `assets` property from a copy of the sustained server configuration in the same directory and deploy that copy. There is no live GitHub binding. The [verification fixture](verification.ts) timestamps each simulated request, including token creation. The [publisher](rich-pages.ts) retains one snapshot per writer. The benchmark imports article markup and image references. It never opens a reader or downloads an image.

Wait for the new hostname to propagate. The [driver](run-sustained.mjs) checks the route repeatedly before the opening burst. It can retry explicit routing failures. A conditional D1 write guards each publisher and round. If a start response is ambiguous, inspect `staging_publishers`, `staging_imports`, `blog_sources` and `staging_cpu` before resuming. Use `--resume` only after stopping the original driver and confirming no incomplete producer claim remains. A paused driver changes the workload, so exclude interrupted runs from timing comparisons.

The [summarizer](summarize-sustained.mjs) reports per-publisher and per-release metrics, every backlog transition and per-invocation CPU. The publisher is determined at claim time. `readyToClaimMs` runs from the matching producer's send attempt to the successful D1 claim. `transportWaitMs` measures the delivered message's time in Queues. These can refer to different publishers. `peakBatchConcurrency` measures overlapping imports, ending at the last import completion within each batch. Check the final source counts, attempt counts, traces and private R2 contents before teardown. Detach the consumer, remove both disposable Workers and their queue, then clear only the matching synthetic bucket and database. Restore the local read-only staging configuration. The retained read-only site uses separate resources.

## Deploy an isolated benchmark

Run from the workspace root with Wrangler authenticated to the staging account. These commands provision a **new** index and a private R2 Standard bucket. They never reset existing data. Keep the chosen store paired with its own index. The benchmark consumes Cloudflare resources and assumes [R2 is active](https://developers.cloudflare.com/r2/pricing/).

```sh
pnpm --filter community exec wrangler whoami
pnpm --filter community exec wrangler d1 create slug-community-staging-packed --location=apac --update-config=false
pnpm --filter community exec wrangler r2 bucket create slug-community-staging-packed-articles --location=apac --storage-class=Standard
export SLUG_BENCH_TOKEN=$(openssl rand -hex 32)
pnpm --filter community exec wrangler d1 list --json | node apps/community/staging/config.mjs --benchmark --r2 --packed
pnpm --filter community exec wrangler d1 migrations apply DB -c staging/stage.generated.json --remote
pnpm --filter community exec wrangler d1 execute DB -c staging/stage.generated.json --remote --file=staging/schema.sql
pnpm --filter community exec wrangler deploy -c staging/fixture.generated.json
pnpm --filter community exec vite build --mode staging
pnpm --filter community exec wrangler deploy -c out/staging/server/wrangler.json
```

For independent repeats use `--trial=2` or `--trial=3` in both config generation commands. Replace `slug-community-staging` with `slug-community-staging-t2` or `slug-community-staging-t3` in the resource names and URL. Use a fresh token per trial. Finish building and deploying a trial before overwriting the generated config for the next one. The remote imports can overlap because each trial has a separate Community Worker, verification Worker, D1 and R2. Retire temporary deployments and resources after collecting their traces.

The generator writes ignored configuration files with staging IDs and the token digest. Keep the token private and never send it to a custom host. The private fixture receives only synthetic repository names and owners. It runs Comments Pages verification and Octokit with a local transport that handles the installation lookup, token creation, repository and Pages requests. The tail handler stores only benchmark paths, CPU time, wall time and outcomes.

## Run a real Queue trial

This earlier two-publisher harness retains direct delivery so its measurements stay comparable. Use a fresh deployment for each test. Add `--queue` to the two config commands above to select one message per consumer invocation and up to two concurrent invocations. Add `--paired` as well for up to two messages processed in parallel in one invocation. The two configurations use separate resource names. For trials 1, 2 and 3 the single-message names end in `-q1`, `-q2` and `-q3`. The paired names end in `-q4`, `-q5` and `-q6`.

For example, run the following from the workspace root for the first paired trial. The private verification Worker has no network path to GitHub. The runner requires the matching queue hostname. Cron is disabled during these measurements to isolate the Queue. The harness rejects the manual tick endpoint and calls the real periodic scheduler only for the subsequent unchanged and edit checks.

```sh
name=slug-community-staging-q4
pnpm --filter community exec wrangler queues create "$name-imports"
pnpm --filter community exec wrangler d1 create "$name-packed" --location=apac --update-config=false
pnpm --filter community exec wrangler r2 bucket create "$name-packed-articles" --location=apac --storage-class=Standard
export SLUG_BENCH_TOKEN=$(openssl rand -hex 32)
pnpm --filter community exec wrangler d1 list --json | node apps/community/staging/config.mjs --benchmark --r2 --packed --queue --paired --trial=1
pnpm --filter community exec wrangler d1 migrations apply DB -c staging/stage.generated.json --remote
pnpm --filter community exec wrangler d1 execute DB -c staging/stage.generated.json --remote --file=staging/schema.sql
pnpm --filter community exec wrangler deploy -c staging/fixture.generated.json
pnpm --filter community exec vite build --mode staging
pnpm --filter community exec wrangler deploy -c out/staging/server/wrangler.json
export SLUG_STAGE_ORIGIN=https://slug-community-staging-q4.YOUR-SUBDOMAIN.workers.dev
node apps/community/staging/run.mjs --queue 100 1000 10000 > /tmp/community-run.ndjson
```

Collect traces and summarize using the commands below. Each message records its own counters in `staging_imports`. The consumer logs a random path once per invocation for the tail Worker. The summarizer joins the two, counts CPU and wall time once per invocation and validates the number of messages, body files and completed sources. A retry, incomplete batch or missing trace requires investigation. `elapsedMs` spans connection start to the last consumer finishing its import. `activeMs` merges overlapping import intervals. `wallMs` sums Worker trace durations, which can overlap. `peakCallsPerMinute` estimates the busiest rolling minute by assigning the simulated requests to the start of each invocation.

Status probes use authenticated POSTs every two seconds and never advance the scheduler. The runner separates forced hourly checks by 6.5 seconds so the pacing gate stays active. These pauses and progress probes are outside measured phases. For an interrupted initial import, append `--queue 10000/resume` output to the original run only after confirming the connect row is present and consumer rows have yet to be emitted. Confirm D1 state and traces before resuming later phases. Keep the `--queue` flag on all runner commands. After verifying the results, remove the temporary consumer, benchmark and fixture Workers, queue and disposable data stores. For a retained read-only trial, regenerate with the same flags except `--benchmark` and follow the read-only deployment steps. Verify that the temporary consumer is detached.

### Publications

`pnpm exec tsx apps/community/staging/compile-content.mts` rebuilds [the templates](content.ts) with Slug’s Markdown compiler offline. They are checked in so the Worker never needs a compiler. [Rich Pages](rich-pages.ts) assigns titles and canonical URLs, stores manifest files and reconstructs source bodies by hash on demand to fit in the Worker heap. CPU measurements include that reconstruction. The benchmark checks every body hash and uses the normal HTML sanitizer, D1 indexing and R2 storage paths. [Image fixtures](media.ts) are deterministic PNG contour maps generated without downloads.

To run a single-object R2 control, omit `--packed` from both config commands. Use `slug-community-staging-r2` for D1 and `slug-community-staging-articles` for R2, with trial suffixes as above. This restores the 2 MiB limit and individual writes. The control and packed trials use the same Worker names, so run them separately.

To reproduce the old short-post experiment, omit both `--r2` and `--packed` from both config commands. Create D1 databases `slug-community-staging` and `slug-community-staging-bodies` in place of the R2 index and bucket. After applying migrations and the telemetry schema, execute `pnpm --filter community exec wrangler d1 execute BODIES -c staging/stage.generated.json --remote --file=staging/bodies.sql`. This mode skips the media tests.

## Collect results

Set `SLUG_STAGE_ORIGIN` to the staging workers.dev origin printed by Wrangler. Wait for deployment propagation. The runner checks both sources for progress after each invocation. It refuses to connect over existing sources and never automatically retries an ambiguous write.

```sh
export SLUG_STAGE_ORIGIN=https://slug-community-staging.YOUR-SUBDOMAIN.workers.dev
node apps/community/staging/run.mjs 100 1000 10000 > /tmp/community-run.ndjson
pnpm --filter community exec wrangler d1 execute DB -c staging/stage.generated.json --remote --command "SELECT * FROM staging_cpu" --json > /tmp/community-traces.json
node apps/community/staging/summarize.mjs /tmp/community-traces.json /tmp/community-run.ndjson
```

Tail delivery is asynchronous. Repeat the query if a trace is still pending. For independent databases, summarize each trial with its matching traces or concatenate the arrays of trace rows into one JSON array and pass one NDJSON file per trial. Inspect D1 before resuming interrupted work. `10000/resume` continues a connected, incomplete import and runs the remaining phases. Append results to the matching trial file. Specify `10000/tick`, `10000/poll`, `10000/edit`, `10000/media` or `10000/cached` for a single known step. Do not replay a successful connect or edit.

The two connects run in one invocation. In the cron-only control, subsequent requests call the production scheduler back-to-back, without cron waits. In Queue mode, real consumer deliveries finish the imports. The runner makes both completed sources due for an unchanged poll and then an edit plus one new post per blog. Two readers fetch all three images from article 5 on each site and then repeat the six reads. The media phase verifies the actual response bytes and cache behavior. It makes no GitHub requests.

Use trace CPU and wall times for comparisons. Worker clocks can pause during synchronous work. The response's `ms` field is only diagnostic. `cold` counts fixture archives generated during measured invocations. Warmups are excluded. `sourceBytes` counts simulated Pages JSON bytes. `mediaBytes` counts bytes delivered to the readers. `r2Bytes` counts bytes written, including any newly cached images. `bodyFiles` counts fetched article files. The summarizer compares that count with changes in D1 readiness, checks that each packed write accounts for 2–32 bodies on average and reports `r2PackPuts` as a subset of `r2Puts`. D1 writes use `meta.rows_written`, including index and trigger effects. Setup, forced scheduling, progress checks and telemetry writes are outside the importer write counters.

## Return to read-only staging

Run after testing, even if a trial failed. This excludes the measurement handler, fixture binding, token digest and tail subscription. The fixture Worker has no public routes or schedules.

```sh
unset SLUG_BENCH_TOKEN
pnpm --filter community exec wrangler d1 list --json | node apps/community/staging/config.mjs --r2 --packed
pnpm --filter community exec vite build --mode staging
pnpm --filter community exec wrangler deploy -c out/staging/server/wrangler.json
curl -fsS "$SLUG_STAGE_ORIGIN/robots.txt"
curl -fsS "$SLUG_STAGE_ORIGIN/articles" -o /dev/null
```

## Check article read latency

After a complete packed run, use the read-only deployment and the same D1 index. The [reader probe](read-articles.mts) pairs each individually stored post 1–6 with the packed post at eleven times its index. Both posts in a pair have the same template and image count. The probe warms the listing, fetches 72 distinct HTML documents sequentially and alternates which storage format goes first. It validates the article and canonical URL. Use `elapsedMs` for client time through the last HTML byte. `bytes` is the decoded HTML length. The probe excludes assets, image requests and browser rendering.

```sh
pnpm --filter community exec wrangler d1 execute DB -c staging/stage.generated.json --remote --json \
  --command "SELECT id, title, canonical_url, instr(body_key,'#')>0 AS packed FROM blog_articles WHERE CAST(substr(canonical_url,instr(canonical_url,'/posts/')+7) AS INTEGER) IN (1,2,3,4,5,6,11,22,33,44,55,66)" \
  | pnpm exec tsx apps/community/staging/read-articles.mts > /tmp/community-reads.ndjson
```
