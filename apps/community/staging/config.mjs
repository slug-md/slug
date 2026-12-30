// Run in apps/community with the JSON from "wrangler d1 list --json" on stdin.
// No production resources, schedules, GitHub credentials or custom domains.
import {createHash} from 'node:crypto'
import {readFileSync, writeFileSync} from 'node:fs'
const databases = JSON.parse(readFileSync(0, 'utf8'))
const trial = process.argv.find(arg => arg.startsWith('--trial='))?.slice(8) ?? '1'
if (!['1', '2', '3'].includes(trial)) throw Error('Expected --trial=1, --trial=2 or --trial=3')
const queued = process.argv.includes('--queue')
const paired = process.argv.includes('--paired')
if (paired && !queued) throw Error('--paired requires --queue')
const name =
  'slug-community-staging' + (queued ? '-q' + (Number(trial) + (paired ? 3 : 0)) : trial === '1' ? '' : '-t' + trial)
const fixture = name + '-fixture'
const run = process.argv.includes('--benchmark')
const r2 = process.argv.includes('--r2')
const packed = process.argv.includes('--packed')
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
  main: run ? 'measure.ts' : 'entry.ts',
  workers_dev: true,
  assets: {binding: 'ASSETS', run_worker_first: true},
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
            max_concurrency: paired ? 1 : 2,
            max_retries: 3,
            retry_delay: 60,
          },
        ],
      },
    }),
  // Explicitly detach the previous tail subscription on read-only deploys.
  tail_consumers: run ? [{service: fixture}] : [],
  ...(run && {
    vars: {BENCH_HASH: createHash('sha256').update(token).digest('hex'), PACKED: packed},
    services: [{binding: 'FIXTURES', service: fixture}],
  }),
})
