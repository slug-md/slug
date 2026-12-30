# Cloudflare staging

The read-only deployment serves Community and synthetic articles at its own workers.dev hostname. Login, Comments, deployment hints and cron are disabled. R2 staging can serve published images. The measurement build reserves the image route for the controlled reads and adds an authenticated benchmark endpoint. Neither build binds production services or GitHub credentials.

See the [R2 results](r2-results.md) and the earlier [short-article results](results.md).

## Deploy an isolated benchmark

Run from the workspace root with Wrangler authenticated to the staging account. These commands provision a **new** index and a private R2 Standard bucket. They never reset existing data. Keep the chosen store paired with its own index. The benchmark consumes Cloudflare resources and assumes [R2 is active](https://developers.cloudflare.com/r2/pricing/).

```sh
pnpm --filter community exec wrangler whoami
pnpm --filter community exec wrangler d1 create slug-community-staging-r2 --location=apac --update-config=false
pnpm --filter community exec wrangler r2 bucket create slug-community-staging-articles --location=apac --storage-class=Standard
export SLUG_BENCH_TOKEN=$(openssl rand -hex 32)
pnpm --filter community exec wrangler d1 list --json | node apps/community/staging/config.mjs --benchmark --r2
pnpm --filter community exec wrangler d1 migrations apply DB -c staging/stage.generated.json --remote
pnpm --filter community exec wrangler d1 execute DB -c staging/stage.generated.json --remote --file=staging/schema.sql
pnpm --filter community exec wrangler deploy -c staging/fixture.generated.json
pnpm --filter community exec vite build --mode staging
pnpm --filter community exec wrangler deploy -c out/staging/server/wrangler.json
```

For independent repeats use `--trial=2` or `--trial=3` in both config generation commands. Replace `slug-community-staging` with `slug-community-staging-t2` or `slug-community-staging-t3` in the resource names and URL. Use a fresh token per trial. Finish building and deploying a trial before overwriting the generated config for the next one. The remote imports can overlap because each trial has a separate Community Worker, verification Worker, D1 and R2. Retire temporary deployments and resources after collecting their traces.

The generator writes ignored configuration files with staging IDs and the token digest. Keep the token private and never send it to a custom host. The private fixture receives only synthetic repository names and owners. It runs Comments Pages verification and Octokit with a local transport that handles the installation lookup, token creation, repository and Pages requests. The tail handler stores only benchmark paths, CPU time, wall time and outcomes.

### Publications

`pnpm exec tsx apps/community/staging/compile-content.mts` rebuilds [the templates](content.ts) with Slug’s Markdown compiler offline. They are checked in so the Worker never needs a compiler. [Rich Pages](rich-pages.ts) assigns titles and canonical URLs, stores manifest files and reconstructs source bodies by hash on demand to fit in the Worker heap. CPU measurements include that reconstruction. The benchmark checks every body hash and uses the normal HTML sanitizer, D1 indexing and R2 storage paths. [Image fixtures](media.ts) are deterministic PNG contour maps generated without downloads.

To reproduce the old short-post experiment, omit `--r2` from both config commands. Create D1 databases `slug-community-staging` and `slug-community-staging-bodies` in place of the R2 index and bucket. After applying migrations and the telemetry schema, execute `pnpm --filter community exec wrangler d1 execute BODIES -c staging/stage.generated.json --remote --file=staging/bodies.sql`. This mode skips the media tests.

## Collect results

Set `SLUG_STAGE_ORIGIN` to the staging workers.dev origin printed by Wrangler. Wait for deployment propagation. The runner checks both sources for progress after each invocation. It refuses to connect over existing sources and never automatically retries an ambiguous write.

```sh
export SLUG_STAGE_ORIGIN=https://slug-community-staging.YOUR-SUBDOMAIN.workers.dev
node apps/community/staging/run.mjs 100 1000 10000 > /tmp/community-run.ndjson
pnpm --filter community exec wrangler d1 execute DB -c staging/stage.generated.json --remote --command "SELECT * FROM staging_cpu" --json > /tmp/community-traces.json
node apps/community/staging/summarize.mjs /tmp/community-traces.json /tmp/community-run.ndjson
```

Tail delivery is asynchronous. Repeat the query if a trace is still pending. For independent databases, summarize each trial with its matching traces or concatenate the arrays of trace rows into one JSON array and pass one NDJSON file per trial. Inspect D1 before resuming interrupted work. `10000/resume` continues a connected, incomplete import and runs the remaining phases. Append results to the matching trial file. Specify `10000/tick`, `10000/poll`, `10000/edit`, `10000/media` or `10000/cached` for a single known step. Do not replay a successful connect or edit.

The two connects run in one invocation. Subsequent requests call the production scheduler back-to-back, without cron waits. The runner makes both completed sources due for an unchanged poll and then an edit plus one new post per blog. Two readers fetch all three images from article 5 on each site and then repeat the six reads. The media phase verifies the actual response bytes and cache behavior. It makes no GitHub requests.

Use trace CPU and wall times for comparisons. Worker clocks can pause during synchronous work. The response's `ms` field is only diagnostic. `cold` counts fixture archives generated during measured invocations. Warmups are excluded. `sourceBytes` counts simulated Pages JSON bytes. `mediaBytes` counts bytes delivered to the readers. `r2Bytes` counts bytes written, including any newly cached images. D1 writes use `meta.rows_written`, including index and trigger effects. Setup, forced scheduling, progress checks and telemetry writes are outside the importer write counters.

## Return to read-only staging

Run after testing, even if a trial failed. This excludes the measurement handler, fixture binding, token digest and tail subscription. The fixture Worker has no public routes or schedules.

```sh
unset SLUG_BENCH_TOKEN
pnpm --filter community exec wrangler d1 list --json | node apps/community/staging/config.mjs --r2
pnpm --filter community exec vite build --mode staging
pnpm --filter community exec wrangler deploy -c out/staging/server/wrangler.json
curl -fsS "$SLUG_STAGE_ORIGIN/robots.txt"
curl -fsS "$SLUG_STAGE_ORIGIN/articles" -o /dev/null
```
