import assert from 'node:assert/strict'
import {resolve} from 'node:path'
import {normalizeBasePath} from '../src/lib/href'
import {startPagesLikeServer} from './pages-server'
export {rounds, routeDelayMs, newSample, measureBytes, medians} from '../../../scripts/bench-browser'

export const basePath = normalizeBasePath(process.env.SLUG_BASE_PATH)

// Save a previous artifact outside dist/pages before rebuilding. Neither
// baseline needs to be installed in this checkout.
export async function servePublications() {
  const servers = new Map<string, Awaited<ReturnType<typeof serve>>>()
  try {
    if (process.env.VINEXT_BASELINE_DIR) servers.set('vinext', await serve(process.env.VINEXT_BASELINE_DIR))
    if (process.env.SOLID_BASELINE_DIR) servers.set('baseline', await serve(process.env.SOLID_BASELINE_DIR))
    servers.set('solid', await serve('pages'))
    return servers
  } catch (error) {
    await Promise.all([...servers.values()].map(server => server.close()))
    throw error
  }
}

async function serve(directory: string) {
  const rootDir = resolve(process.env.BENCH_DIST ?? resolve(import.meta.dirname, '../dist'), directory)
  const {server, close} = await startPagesLikeServer({basePath, rootDir, port: 0})
  const address = server.address()
  assert(address && typeof address === 'object')
  return {origin: 'http://127.0.0.1:' + address.port, close}
}
