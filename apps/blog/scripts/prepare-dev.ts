import {execFile} from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import {parseArgs, promisify} from 'node:util'
import {createServer} from 'vite'
import {fileURLToPath} from 'node:url'
import {resolveBuildConfig} from './build-config'
import {buildStaticSite} from './build-site'
import {startPagesLikeServer} from './pages-server'
import {normalizeBasePath} from '../src/lib/href'

const root = path.resolve(import.meta.dirname, '..')

// Keep development output independent of the last successful publication.
// The CLI previews a project at its public prefix. The workspace can mount it at /.
export async function prepareDevPublication(
  env: Record<string, string | undefined> = process.env,
  outputDir = path.join(root, '.slug-build', 'dev-pages'),
  runtimeBasePath = env.SLUG_CLI ? undefined : normalizeBasePath(env.SLUG_BASE_PATH),
) {
  const config = resolveBuildConfig(env, 'dev')
  const result = await buildStaticSite(
    {...config, outputDir},
    {
      allowLoopbackComments: true,
      runtimeBasePath,
    },
  )
  return {contentDir: config.contentDir, rootDir: result.summary.outputDir, basePath: result.model.site.encodedBasePath}
}

export async function serveDev(port: number, host = '127.0.0.1') {
  const state = path.join(root, '.slug-build')
  fs.mkdirSync(state, {recursive: true})
  const temp = fs.mkdtempSync(path.join(state, 'dev-'))
  const outputDir = path.join(temp, 'pages')
  const cleanup = () => fs.rmSync(temp, {recursive: true, force: true})
  process.once('exit', cleanup)
  const site = await prepareDevPublication(process.env, outputDir)
  const server = await startPagesLikeServer({...site, port, host, liveReload: true})
  const controller = new AbortController()
  let timer: NodeJS.Timeout | undefined
  let building = false
  let pending = false
  async function rebuild() {
    if (building) {
      pending = true
      return
    }
    building = true
    try {
      // Each SSR bundle has a fresh module URL. Release it with the child
      // process, keeping the original mount point even when slug.yml changes.
      const {stderr} = await promisify(execFile)(
        process.execPath,
        ['--import', 'tsx', fileURLToPath(import.meta.url), '--rebuild', outputDir, '--mount', site.basePath],
        {cwd: root, signal: controller.signal},
      )
      if (stderr.trim()) console.warn(stderr.trim())
      server.reload()
    } catch (error) {
      if (!controller.signal.aborted) console.error('[slug] Keeping the previous build.', error)
    } finally {
      building = false
      if (pending && !controller.signal.aborted) {
        pending = false
        void rebuild()
      }
    }
  }

  // Use Vite's watcher for directory changes and ignore generated trees
  // before traversal. Serve only verified files, never source or credentials.
  const vite = await createServer({
    root,
    configFile: false,
    publicDir: false,
    optimizeDeps: {noDiscovery: true},
    server: {
      middlewareMode: true,
      hmr: false,
      // The Pages server handles reloads. A watcher needs no shared WebSocket port.
      ws: false,
      watch: {ignored: ['**/.slug-build/**', '**/dist/**', '**/dist-drafts/**'], followSymlinks: false},
    },
  }).catch(async error => {
    await server.close()
    throw error
  })
  const directories = [site.contentDir, path.join(root, 'solid'), path.join(root, 'src')]
  vite.watcher.add(site.contentDir)
  vite.watcher.on('all', (_, file) => {
    if (!directories.some(dir => file.startsWith(dir + path.sep))) return
    clearTimeout(timer)
    timer = setTimeout(rebuild, 120)
  })
  console.log('Serving at http://' + host + ':' + port + site.basePath + '/')
  return async () => {
    clearTimeout(timer)
    controller.abort()
    await Promise.all([vite.close(), server.close()])
  }
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const {values} = parseArgs({
    options: {
      port: {type: 'string', short: 'p', default: '5173'},
      host: {type: 'string', default: '127.0.0.1'},
      strictPort: {type: 'boolean'},
      drafts: {type: 'boolean'},
      rebuild: {type: 'string'},
      mount: {type: 'string'},
    },
  })
  if (values.drafts) process.env.SLUG_DRAFTS = 'true'
  if (values.rebuild) {
    await prepareDevPublication(process.env, values.rebuild, values.mount)
  } else {
    const close = await serveDev(Number(values.port), values.host)
    for (const signal of ['SIGINT', 'SIGTERM'])
      process.once(signal, async () => {
        await close()
        process.exit()
      })
  }
}
