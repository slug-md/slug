// Build dist/pages and dist/solid from the same sample before running this script.
import assert from 'node:assert/strict'
import {resolve} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {gzipSync} from 'node:zlib'
import {type Browser, type Response} from '@playwright/test'
import {normalizeBasePath} from '../src/lib/href'
import {startPagesLikeServer} from './pages-server'

export const basePath = normalizeBasePath(process.env.SLUG_BASE_PATH)
export const rounds = Number(process.env.ROUNDS ?? 7)
export const routeDelayMs = Number(process.env.ROUTE_DELAY_MS ?? 0)
assert(Number.isSafeInteger(routeDelayMs) && routeDelayMs >= 0)
assert(Number.isSafeInteger(rounds) && rounds > 0)

export async function serve(directory: string) {
  const rootDir = resolve(process.env.BENCH_DIST ?? resolve(import.meta.dirname, '../dist'), directory)
  const {server, close} = await startPagesLikeServer({basePath, rootDir, port: 0})
  const address = server.address()
  assert(address && typeof address === 'object')
  return {origin: 'http://127.0.0.1:' + address.port, close}
}

// Keep compression outside the timed windows. Count every local response including
// prefetches. Images and other binary files contribute their uncompressed body size.
export async function measureBytes(responses: Response[]) {
  const sizes = {js: 0, css: 0, html: 0, routes: 0, other: 0}
  for (const response of responses) {
    if (response.status() >= 300 && response.status() < 400) continue
    assert.equal(response.status(), 200, response.url())
    const mime = response.headers()['content-type'] ?? ''
    const type = mime.includes('javascript')
      ? 'js'
      : mime.includes('text/html')
        ? 'html'
        : mime.includes('text/css')
          ? 'css'
          : /text\/plain|json|x-component/.test(mime)
            ? 'routes'
            : 'other'
    const body = await response.body()
    sizes[type] += type !== 'other' || mime.includes('svg') ? gzipSync(body, {level: 6}).length : body.length
  }
  return {
    responses: responses.length,
    js: sizes.js,
    css: sizes.css,
    html: sizes.html,
    routes: sizes.routes,
    other: sizes.other,
    total: Object.values(sizes).reduce((sum, value) => sum + value, 0),
  }
}

type Row = Record<string, number>
export function medians(rows: Row[]) {
  return Object.fromEntries(
    Object.keys(rows[0]).map(key => {
      const values = rows.map(row => row[key]).sort((a, b) => a - b)
      const median = (values[Math.floor((values.length - 1) / 2)] + values[Math.floor(values.length / 2)]) / 2
      return [key, Number(median.toFixed(3))]
    }),
  )
}

export async function newSample(
  browser: Browser,
  origin: string,
  viewport: {width: number; height: number},
  touch = false,
) {
  const context = await browser.newContext({
    viewport,
    hasTouch: touch,
    isMobile: touch,
    locale: 'en-US',
    timezoneId: 'UTC',
    serviceWorkers: 'block',
  })
  const errors: string[] = []
  const responses: Response[] = []
  try {
    // Deterministic local-only traffic. Playwright routing disables HTTP caching
    // in both variants. A warm return still benefits from each router's own cache.
    await context.route(
      url => url.origin !== origin,
      request => {
        if (request.request().resourceType() === 'image')
          return request.fulfill({
            contentType: 'image/gif',
            body: Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64'),
          })
        return request.abort()
      },
    )
    const page = await context.newPage()
    // Delay prefetches and click-initiated .txt requests equally. Neither HTML
    // nor bundles are delayed, so this models the cost of a route miss only.
    if (routeDelayMs) {
      await page.route(
        url => url.origin === origin && url.pathname.endsWith('.txt'),
        async route => {
          await delay(routeDelayMs)
          await route.continue()
        },
      )
    }
    page.on('pageerror', e => errors.push(e.message))
    page.on('response', response => {
      if (new URL(response.url()).origin === origin) responses.push(response)
    })
    return {context, page, responses, errors}
  } catch (error) {
    await context.close()
    throw error
  }
}
