import fs from 'node:fs'
import path from 'node:path'
import {parseArgs} from 'node:util'
import {startPagesLikeServer} from './pages-server'

const {values} = parseArgs({
  options: {
    host: {type: 'string', short: 'H', default: '127.0.0.1'},
    port: {type: 'string', short: 'p', default: process.env.PORT || '3000'},
  },
})
const appRoot = path.resolve(import.meta.dirname, '..')
const file = path.join(appRoot, '.slug-build', 'preview.json')
const preview = fs.existsSync(file)
  ? (JSON.parse(fs.readFileSync(file, 'utf8')) as {rootDir: string; basePath: string})
  : undefined
const rootDir = path.resolve(
  process.env.SLUG_OUTPUT_DIR?.trim() || preview?.rootDir || path.join(appRoot, 'dist/pages'),
)
const basePath = (process.env.SLUG_BASE_PATH ?? preview?.basePath ?? '').replace(/^\/+|\/+$/g, '')
if (!fs.existsSync(path.join(rootDir, 'index.html')))
  throw new Error('Run pnpm --filter blog build:site before starting the preview.')
const {server} = await startPagesLikeServer({
  rootDir,
  basePath: basePath ? '/' + basePath : '',
  port: Number(values.port),
  host: values.host,
})
const address = server.address()
if (address && typeof address !== 'string')
  console.log(
    'Serving ' + rootDir + ' at http://' + values.host + ':' + address.port + '/' + (basePath ? basePath + '/' : ''),
  )
