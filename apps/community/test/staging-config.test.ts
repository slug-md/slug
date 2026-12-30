import {spawnSync} from 'node:child_process'
import {copyFileSync, mkdtempSync, readFileSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {expect, it} from 'vitest'

// The generator writes beside itself. Never replace a developer's staging settings.
function generate(name: string, args: string[], sustained = true) {
  const cwd = mkdtempSync(join(tmpdir(), 'slug-config-'))
  try {
    copyFileSync(new URL('../staging/config.mjs', import.meta.url), join(cwd, 'config.mjs'))
    const result = spawnSync(
      process.execPath,
      ['config.mjs', '--benchmark', ...(sustained ? ['--sustained=50'] : []), ...args],
      {
        cwd,
        env: {NODE_ENV: 'test', SLUG_BENCH_TOKEN: 'a'.repeat(64)},
        encoding: 'utf8',
        input: JSON.stringify([{name: name + '-packed', uuid: 'test-db'}]),
      },
    )
    if (result.status !== 0) throw Error(result.stderr)
    return JSON.parse(readFileSync(join(cwd, 'stage.generated.json'), 'utf8'))
  } finally {
    rmSync(cwd, {recursive: true, force: true})
  }
}

it.each([
  ['direct', 1, 'md1-50', 1],
  ['oldest', 2, 'mo2-50', 1],
  ['oldest', 4, 'mo4-50-t2', 2],
] as const)('isolates the %s benchmark with a cap of %i', (policy, cap, suffix, trial) => {
  const name = 'slug-community-staging-' + suffix
  const config = generate(name, ['--scheduler=' + policy, '--concurrency=' + cap, '--trial=' + trial])
  expect(config).toMatchObject({
    name,
    main: 'sustained.ts',
    services: [{binding: 'FIXTURES', service: name + '-fixture'}],
    tail_consumers: [{service: name + '-fixture'}],
    d1_databases: [{database_name: name + '-packed', database_id: 'test-db'}],
    r2_buckets: [{bucket_name: name + '-packed-articles'}],
    queues: {
      producers: [{queue: name + '-imports'}],
      consumers: [{queue: name + '-imports', max_concurrency: cap, max_batch_size: 2, max_batch_timeout: 1}],
    },
    vars: {SCHEDULER: policy, CONCURRENCY: cap, PUBLISHERS: 50},
  })
  expect(config).not.toHaveProperty('triggers')
})

it('rejects incomplete settings instead of silently reusing the original queue', () => {
  const name = 'slug-community-staging-s50'
  expect(() => generate(name, ['--scheduler=oldest'])).toThrow('Use --sustained')
  expect(() => generate(name, ['--concurrency=2'])).toThrow('Use --sustained')
  expect(() => generate(name, ['--scheduler=oldest', '--concurrency=3'])).toThrow('Use --sustained')
  expect(generate(name, []).queues.consumers[0].max_concurrency).toBe(1)
})

it('isolates the mixed benchmarks at two consumers and rejects incompatible settings', () => {
  for (const scenario of ['shared10', 'limited25', 'steady50', 'faults', 'hot']) {
    const name = 'slug-community-staging-x' + scenario
    const config = generate(name, ['--mixed=' + scenario], false)
    expect(config).toMatchObject({
      name,
      main: 'mixed.ts',
      vars: {SCENARIO: scenario, PACKED: true},
      services: [{binding: 'FIXTURES', service: name + '-fixture'}],
      queues: {consumers: [{queue: name + '-imports', max_concurrency: 2, max_batch_size: 2, max_retries: 3}]},
    })
    expect(config).not.toHaveProperty('triggers')
  }
  expect(() => generate('unused', ['--mixed=shared50'])).toThrow('Use --benchmark --mixed')
  expect(() => generate('unused', ['--mixed=unknown'], false)).toThrow('Use --benchmark --mixed')
})
