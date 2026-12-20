import fs from 'node:fs'
import path from 'node:path'
import {parseArgs} from 'node:util'
import {fileURLToPath} from 'node:url'
import {startPagesLikeServer} from './pages-server'

export async function servePreview(stateDir: string, port: number, host = '127.0.0.1', workspace = false) {
  const appRoot = path.resolve(import.meta.dirname, '..')
  const file = path.join(stateDir, 'preview.json')
  const preview = fs.existsSync(file)
    ? (JSON.parse(fs.readFileSync(file, 'utf8')) as {configuredDir?: string; rootDir: string; basePath: string})
    : undefined
  if (!workspace && !preview) throw new Error('Run slug build before starting the preview.')
  const override = workspace ? process.env.SLUG_OUTPUT_DIR?.trim() : undefined
  const rootDir =
    override && path.resolve(override) !== preview?.configuredDir
      ? path.resolve(override)
      : (preview?.rootDir ?? path.join(appRoot, 'dist/pages'))
  const basePath = ((workspace ? process.env.SLUG_BASE_PATH : undefined) ?? preview?.basePath ?? '').replace(
    /^\/+|\/+$/g,
    '',
  )
  const required = workspace ? ['index.html'] : ['index.html', 'feed.xml', '.nojekyll']
  if (!required.every(name => fs.lstatSync(path.join(rootDir, name), {throwIfNoEntry: false})?.isFile()))
    throw new Error('Missing build at ' + rootDir + '. Build the site before starting the preview.')
  const {server, close} = await startPagesLikeServer({
    rootDir,
    basePath: basePath ? '/' + basePath : '',
    port,
    host,
  })
  const address = server.address()
  if (address && typeof address !== 'string')
    console.log(
      'Serving ' + rootDir + ' at http://' + host + ':' + address.port + '/' + (basePath ? basePath + '/' : ''),
    )
  return close
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const {values} = parseArgs({
    options: {
      host: {type: 'string', short: 'H', default: '127.0.0.1'},
      port: {type: 'string', short: 'p', default: process.env.PORT || '3000'},
    },
  })
  await servePreview(path.resolve(import.meta.dirname, '../.slug-build'), Number(values.port), values.host, true)
}
