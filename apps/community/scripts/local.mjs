import {spawnSync} from 'node:child_process'

const args = process.argv.slice(2)
const test = args.includes('--test-db')
const mode = test ? 'e2e' : 'demo'
const local = ['--local', '--persist-to', '.wrangler/' + mode]

function run(binary, ...command) {
  const result = spawnSync(binary, command, {
    stdio: command[0] === 'd1' ? ['ignore', 'inherit', 'inherit'] : 'inherit',
  })
  if (result.error) throw result.error
  if (result.status !== 0) process.exit(result.status ?? 1)
}

function d1(...command) {
  run('wrangler', 'd1', ...command, '--config', 'worker/local.jsonc', ...local)
}

run('vite', 'build', '--mode', mode)
d1('migrations', 'apply', 'DB')
d1('execute', 'DB', '--file=scripts/demo.sql')
if (test) d1('execute', 'DB', '--file=e2e/fixtures.sql')
run(
  'wrangler',
  'dev',
  '--config',
  'out/' + mode + '/server/wrangler.json',
  '--ip',
  '127.0.0.1',
  '--inspector-port',
  '0',
  ...local,
  ...args.filter(arg => arg !== '--test-db'),
)
