// Run in apps/community with the JSON from "wrangler d1 list --json" on stdin.
// No production resources, schedules, GitHub credentials or custom domains.
import {createHash} from 'node:crypto'
import {readFileSync, writeFileSync} from 'node:fs'
const databases = JSON.parse(readFileSync(0, 'utf8'))
const trial = process.argv.find(arg => arg.startsWith('--trial='))?.slice(8) ?? '1'
if (!['1', '2', '3'].includes(trial)) throw Error('Expected --trial=1, --trial=2 or --trial=3')
const run = process.argv.includes('--benchmark')
const sustained = process.argv.find(arg => arg.startsWith('--sustained'))
const publishers = sustained?.match(/^--sustained=(10|25|50)$/)?.[1]
const scheduling = process.argv.find(arg => arg.startsWith('--scheduler'))
const scheduler = scheduling?.match(/^--scheduler=(direct|oldest)$/)?.[1]
const parallelism = process.argv.find(arg => arg.startsWith('--concurrency'))
const concurrency = Number(parallelism?.match(/^--concurrency=([124])$/)?.[1])
if ((scheduling || parallelism) && (!publishers || !scheduler || !concurrency))
  throw Error('Use --sustained with --scheduler=direct or oldest and --concurrency=1, 2 or 4')
if (sustained && (!publishers || !run))
  throw Error('Use --benchmark with --sustained=10, --sustained=25 or --sustained=50')
const mix = process.argv.find(arg => arg.startsWith('--mixed'))
const scenario = mix?.match(
  /^--mixed=(shared10|shared25|shared50|limited25|limited50|steady50|hot|single10|faults)$/,
)?.[1]
if (mix && (!run || !scenario || sustained || scheduling || parallelism || trial !== '1'))
  throw Error(
    'Use --benchmark --mixed=shared10, shared25, shared50, limited25, limited50, steady50, hot, single10 or faults',
  )
const queued = !!scenario || !!publishers || process.argv.includes('--queue')
const paired = !!scenario || !!publishers || process.argv.includes('--paired')
if (paired && !queued) throw Error('--paired requires --queue')
let name = 'slug-community-staging'
if (scenario) name += '-x' + scenario
else if (publishers) {
  const group = scheduler ? '-m' + scheduler[0] + concurrency + '-' : '-s'
  name += group + publishers + (trial === '1' ? '' : '-t' + trial)
} else if (queued) name += '-q' + (Number(trial) + (paired ? 3 : 0))
else if (trial !== '1') name += '-t' + trial
const fixture = name + '-fixture'
const r2 = !!scenario || !!publishers || process.argv.includes('--r2')
const packed = !!scenario || !!publishers || process.argv.includes('--packed')
if (queued && !packed) throw Error('--queue requires --packed')
if (packed && !r2) throw Error('--packed requires --r2')
function binding(binding, suffix = '') {
  const database_name = name + suffix
  const database_id = databases.find(db => db.name === database_name)?.uuid
  if (!database_id) throw Error('Missing ' + database_name)
  return {binding, database_name, database_id}
}
const db = {...binding('DB', packed ? '-packed' : r2 ? '-r2' : ''), migrations_dir: '../migrations'}
const base = {compatibility_date: '2026-12-01', compatibility_flags: ['nodejs_compat'], preview_urls: false}
function emit(file, config) {
  writeFileSync(new URL(file + '.generated.json', import.meta.url), JSON.stringify({...base, ...config}, null, 2))
}
const token = process.env.SLUG_BENCH_TOKEN
if (run && !/^[0-9a-f]{64}$/.test(token ?? '')) throw Error('Set SLUG_BENCH_TOKEN to a fresh 32-byte hex token')
emit('fixture', {name: fixture, main: 'fixture.ts', workers_dev: false, d1_databases: [db]})
emit('stage', {
  name,
  main: scenario ? 'mixed.ts' : publishers ? 'sustained.ts' : run ? 'measure.ts' : 'entry.ts',
  workers_dev: true,
  ...(!scenario && !publishers && {assets: {binding: 'ASSETS', run_worker_first: true}}),
  d1_databases: r2 ? [db] : [db, binding('BODIES', '-bodies')],
  ...(r2 && {r2_buckets: [{binding: 'ARTICLES', bucket_name: name + (packed ? '-packed-articles' : '-articles')}]}),
  ...(queued &&
    run && {
      queues: {
        producers: [{binding: 'IMPORTS', queue: name + '-imports'}],
        consumers: [
          {
            queue: name + '-imports',
            max_batch_size: paired ? 2 : 1,
            max_batch_timeout: paired ? 1 : 0,
            max_concurrency: scenario ? 2 : scheduler ? concurrency : paired ? 1 : 2,
            max_retries: 3,
            retry_delay: 60,
          },
        ],
      },
    }),
  // Explicitly detach the previous tail subscription on read-only deploys.
  tail_consumers: run ? [{service: fixture}] : [],
  ...(run && {
    vars: {
      BENCH_HASH: createHash('sha256').update(token).digest('hex'),
      PACKED: packed,
      ...(scenario && {SCENARIO: scenario}),
      ...(publishers && {PUBLISHERS: Number(publishers)}),
      ...(scheduler && {SCHEDULER: scheduler, CONCURRENCY: concurrency}),
    },
    services: [{binding: 'FIXTURES', service: fixture}],
  }),
})
