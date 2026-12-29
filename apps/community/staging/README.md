# Cloudflare staging

This environment serves the Community UI and synthetic articles on its own workers.dev hostname. The public entry point is read-only. Login, article media, Comments, deployment hints and cron are disabled. The benchmark build adds a short-lived operator endpoint. Neither build binds production services or GitHub credentials. The [results](results.md) describe the measured setup.

## Deploy an isolated benchmark

Run from the workspace root with Wrangler authenticated to the staging account. These commands create resources and deploy to the fixed names below. Use a clean staging index for each full trial. The scripts never reset existing data. Running the harness consumes Cloudflare resources.

```sh
pnpm --filter community exec wrangler whoami
pnpm --filter community exec wrangler d1 create slug-community-staging --update-config=false
pnpm --filter community exec wrangler d1 create slug-community-staging-bodies --update-config=false
export SLUG_BENCH_TOKEN=$(openssl rand -hex 32)
pnpm --filter community exec wrangler d1 list --json | node apps/community/staging/config.mjs --benchmark
pnpm --filter community exec wrangler d1 migrations apply DB -c staging/stage.generated.json --remote
pnpm --filter community exec wrangler d1 execute DB -c staging/stage.generated.json --remote --file=staging/schema.sql
pnpm --filter community exec wrangler d1 execute BODIES -c staging/stage.generated.json --remote --file=staging/bodies.sql
pnpm --filter community exec wrangler deploy -c staging/fixture.generated.json
pnpm --filter community exec vite build --mode staging
pnpm --filter community exec wrangler deploy -c out/staging/server/wrangler.json
```

By default a second D1 database holds short, sanitized fixture bodies. For a trial with R2 already enabled, provision a private `slug-community-staging-articles` bucket instead of the bodies database, skip the `BODIES` SQL command and pass `--r2` to **both** config generation commands. Keep the chosen store paired with its own index throughout. The benchmark does not enable billing or subscribe to services.

The generator writes ignored configuration files with staging IDs and the token digest. Keep the token private, use a fresh value for each deployment and never send it to a custom host. The private fixture receives only synthetic owner and repository names. It runs the real Comments Pages verification and Octokit code, including token caching, with an in-process transport restricted to fixture URLs. Its separate tail handler stores only the benchmark path, CPU time, wall time and outcome. It never saves request headers or bodies.

## Collect results

Set `SLUG_STAGE_ORIGIN` to the staging workers.dev origin printed by Wrangler. Wait for deployment propagation. The runner checks both sources for progress and readiness after each invocation. It refuses to start a fresh connect over existing sources. It does not retry ambiguous writes.

```sh
export SLUG_STAGE_ORIGIN=https://slug-community-staging.YOUR-SUBDOMAIN.workers.dev
node apps/community/staging/run.mjs 100 1000 10000 > /tmp/community-run.ndjson
pnpm --filter community exec wrangler d1 execute DB -c staging/stage.generated.json --remote --command "SELECT * FROM staging_cpu" --json > /tmp/community-traces.json
node apps/community/staging/summarize.mjs /tmp/community-traces.json /tmp/community-run.ndjson
```

Tail delivery is asynchronous. Repeat the query if a trace is still pending. For repeated trials, pass one NDJSON file per trial to the summarizer after the trace file. To resume a known step after inspecting the source state, use an argument such as `10000/tick`. Do not replay a successful connect or edit.

The two concurrent connects run in a single Worker invocation. Subsequent requests call the production scheduler back-to-back. The runner forces the two completed sources due for a poll and then an edit plus a new article per blog. Other sources must remain idle. `cold` counts generated fixture archives within a measured invocation. Warmups are excluded. Use the trace CPU and wall times for comparisons. Worker clocks can pause during synchronous work. The response's `ms` field is only a diagnostic. D1 writes use `meta.rows_written`, including index and trigger effects. Body storage is tracked separately. Setup, forced scheduling, progress probes and telemetry writes are outside the import write counters.

## Return to read-only staging

Run these steps after testing, even if a trial failed. The final build excludes the measurement handler, fixture binding, token digest and tail subscription. The fixture Worker has no public routes or schedules.

```sh
unset SLUG_BENCH_TOKEN
pnpm --filter community exec wrangler d1 list --json | node apps/community/staging/config.mjs
pnpm --filter community exec vite build --mode staging
pnpm --filter community exec wrangler deploy -c out/staging/server/wrangler.json
curl -fsS "$SLUG_STAGE_ORIGIN/robots.txt"
curl -fsS "$SLUG_STAGE_ORIGIN/articles" -o /dev/null
```
