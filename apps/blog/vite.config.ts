import {execFile} from 'node:child_process'
import path from 'node:path'
import vinext from 'vinext'
import {defineConfig, type Plugin} from 'vite'

const APP_ROOT = import.meta.dirname
const SAMPLE_CONTENT_DIR = path.join(APP_ROOT, 'fixtures', 'sample-content')
const PREPARE_DEV_SCRIPT = path.join(APP_ROOT, 'scripts', 'prepare-dev.ts')

const concurrency = process.env.SLUG_PRERENDER_CONCURRENCY ? Number(process.env.SLUG_PRERENDER_CONCURRENCY) : 1

function runPrepareDevSubprocess(): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(
      process.execPath,
      ['--import', 'tsx', PREPARE_DEV_SCRIPT],
      {cwd: APP_ROOT, env: process.env},
      (err, _stdout, stderr) => {
        if (stderr.trim()) {
          for (const line of stderr.trim().split('\n')) {
            console.warn(line)
          }
        }
        if (err) {
          reject(new Error(stderr.trim() || err.message))
        } else {
          resolve()
        }
      },
    )
  })
}

function slugContentWatchPlugin(): Plugin {
  return {
    name: 'slug-content-watch',
    apply: 'serve',
    configureServer(server) {
      const contentDir = path.resolve(process.env.SLUG_CONTENT_DIR?.trim() || SAMPLE_CONTENT_DIR)
      server.watcher.add(contentDir)

      let timer: ReturnType<typeof setTimeout> | null = null
      let running = false
      let rerunQueued = false

      const isRelevantContentFile = (changedPath: string): boolean => {
        const resolved = path.resolve(changedPath)
        if (resolved !== contentDir && !resolved.startsWith(`${contentDir}${path.sep}`)) {
          return false
        }
        const rel = path.relative(contentDir, resolved)
        const parts = rel.split(path.sep)
        if (parts.some(p => p === '.git' || p === 'node_modules' || p === '.slug-build' || p === 'dist')) {
          return false
        }
        return true
      }

      const runRebuild = async () => {
        if (running) {
          rerunQueued = true
          return
        }
        running = true
        try {
          await runPrepareDevSubprocess()
          server.ws.send({type: 'full-reload'})
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err)
          console.error(`[slug] Content reload failed:\n${message}`)
          server.ws.send({
            type: 'error',
            err: {
              message,
              stack: err instanceof Error ? (err.stack ?? '') : '',
              plugin: 'slug-content-watch',
            },
          })
        } finally {
          running = false
          if (rerunQueued) {
            rerunQueued = false
            void runRebuild()
          }
        }
      }

      const scheduleRebuild = (changedPath: string) => {
        if (!isRelevantContentFile(changedPath)) return
        if (timer) clearTimeout(timer)
        timer = setTimeout(() => {
          timer = null
          void runRebuild()
        }, 120)
      }

      server.watcher.on('add', scheduleRebuild)
      server.watcher.on('change', scheduleRebuild)
      server.watcher.on('unlink', scheduleRebuild)
    },
  }
}

export default defineConfig(({command}) => ({
  // Use the packaged CLI's pinned copy even when Primer resolves a newer transitive version.
  resolve: {dedupe: process.env.SLUG_CLI ? ['@github/mini-throttle'] : []},
  publicDir: command === 'serve' ? '.slug-build/dev-public' : false,
  plugins: [slugContentWatchPlugin(), vinext({prerender: {routes: '*', concurrency}})],
}))
