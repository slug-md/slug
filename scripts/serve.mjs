import {spawnSync} from 'node:child_process'
import {ports} from './worktree-ports.ts'

const [service, ...args] = process.argv.slice(2)
const comments = service === 'comments'
const preview = service === 'preview'
const command = ['--filter', preview ? 'blog' : service, preview ? 'preview' : 'dev']

if (!args.some(arg => arg === '--port' || arg.startsWith('--port=') || arg === '-p')) {
  command.push('--port', String((preview && process.env.PORT) || ports[service]))
}
if (comments) {
  // Compile the same allowed loopback parent into the UI and local Worker.
  process.env.SLUG_PREVIEW_PORT = String(ports.blog)
  command.push('--local', '--infer-origin-from-routes=false', '--define', `SLUG_PREVIEW_PORT:${ports.blog}`)
} else if (service === 'blog' && ports.blog !== 5173) {
  command.push('--strictPort')
}

const pnpm = process.env.npm_execpath || 'pnpm'
const runner = /\.[cm]?js$/.test(pnpm) ? [process.execPath, pnpm] : [pnpm]
const result = spawnSync(runner[0], [...runner.slice(1), ...command, ...args], {stdio: 'inherit'})
if (result.error) throw result.error
process.exitCode = result.status ?? 1
