import fs from 'node:fs'
import path from 'node:path'
import {parseArgs} from 'node:util'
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
) {
  const config = resolveBuildConfig(env, 'dev')
  const result = await buildStaticSite(
    {...config, outputDir},
    {
      allowLoopbackComments: true,
      runtimeBasePath: env.SLUG_CLI ? undefined : normalizeBasePath(env.SLUG_BASE_PATH),
    },
  )
  return {contentDir: config.contentDir, rootDir: result.summary.outputDir, basePath: result.model.site.encodedBasePath}
}

export async function serveDev(port: number, host = '127.0.0.1') {
  const state = path.join(root, '.slug-build')
  fs.mkdirSync(state, {recursive: true})
  const temp = fs.mkdtempSync(path.join(state, 'dev-'))
  const build = () => prepareDevPublication(process.env, path.join(temp, 'pages'))
  const cleanup = () => fs.rmSync(temp, {recursive: true, force: true})
  process.once('exit', cleanup)
  const site = await build()
  const server = await startPagesLikeServer({...site, port, host, liveReload: true})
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
      const next = await build()
      if (site.basePath !== next.basePath) {
        console.warn('[slug] The base path changed. Restart the dev server to use ' + next.basePath + '/')
      }
      server.reload()
    } catch (error) {
      console.error('[slug] Keeping the previous build.', error)
    } finally {
      building = false
      if (pending) {
        pending = false
        void rebuild()
      }
    }
  }

  const directories = [site.contentDir, path.join(root, 'solid'), path.join(root, 'src')]
  const watchers = directories.map(dir =>
    fs.watch(dir, {recursive: true}, (_, name) => {
      if (
        !name ||
        name.split(path.sep).some(part => ['.git', 'node_modules', '.slug-build', 'dist', 'dist-drafts'].includes(part))
      )
        return
      clearTimeout(timer)
      timer = setTimeout(rebuild, 120)
    }),
  )
  console.log('Serving at http://' + host + ':' + port + site.basePath + '/')
  return async () => {
    clearTimeout(timer)
    for (const watcher of watchers) watcher.close()
    await server.close()
  }
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const {values} = parseArgs({
    options: {
      port: {type: 'string', short: 'p', default: '5173'},
      host: {type: 'string', default: '127.0.0.1'},
      strictPort: {type: 'boolean'},
      drafts: {type: 'boolean'},
    },
  })
  if (values.drafts) process.env.SLUG_DRAFTS = 'true'
  const close = await serveDev(Number(values.port), values.host)
  for (const signal of ['SIGINT', 'SIGTERM'])
    process.once(signal, async () => {
      await close()
      process.exit()
    })
}
