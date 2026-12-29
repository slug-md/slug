// Build dist/pages and dist/solid from the same sample before running this script.
import assert from 'node:assert/strict'
import {chromium, type Browser, type CDPSession, type Page} from '@playwright/test'
import {basePath, rounds, routeDelayMs, serve, newSample, measureBytes, medians} from './bench-browser'

const rates = (process.env.RATES ?? '1,4').split(',').map(Number)
const intentMs = Number(process.env.INTENT_MS ?? 0)
assert(Number.isSafeInteger(intentMs) && intentMs >= 0)
assert(rates.every(rate => Number.isFinite(rate) && rate >= 1))
const routes = {home: '/', listing: '/posts/', article: '/posts/welcome'}
const inputs = {vinext: 'pages', solid: 'solid'}
type Variant = keyof typeof inputs
type Route = keyof typeof routes
const viewport = {width: 1280, height: 900}

async function metrics(cdp: CDPSession) {
  const {metrics} = await cdp.send('Performance.getMetrics')
  return Object.fromEntries(metrics.map(m => [m.name, m.value]))
}

async function navigate(page: Page, back: boolean) {
  return page.evaluate(
    async ({back, link, path}) => {
      const target = document.querySelector<HTMLAnchorElement>(link)
      if (!back && !target) throw new Error('Missing listing link ' + link)
      const start = performance.now()
      if (back) history.back()
      else target!.click()
      // Sample at animation frames, after the route and its visible content agree.
      do {
        await new Promise(requestAnimationFrame)
        const node = document.querySelector<HTMLElement>(back ? link : '[data-route="post-detail"] h1')
        if (location.pathname === path && node && node.getBoundingClientRect().height > 0) {
          return performance.now() - start
        }
      } while (performance.now() - start < 8000)
      throw new Error('Navigation failed to reach ' + path)
    },
    {back, link: '[data-post-row="welcome"] h2 a', path: basePath + (back ? routes.listing : routes.article)},
  )
}

async function sample(browser: Browser, origin: string, variant: Variant, route: Route, rate: number) {
  const {context, page, responses, errors} = await newSample(browser, origin, viewport)
  try {
    const cdp = await context.newCDPSession(page)
    await cdp.send('Emulation.setCPUThrottlingRate', {rate})
    await cdp.send('Performance.enable')
    const start = await metrics(cdp)
    const response = await page.goto(origin + basePath + routes[route])
    assert.equal(response?.status(), 200, response?.url())
    const readyMs = await page.evaluate(
      async selector => {
        while (!document.querySelector(selector)) {
          if (performance.now() > 8000) throw new Error('No hydration marker ' + selector)
          await new Promise(requestAnimationFrame)
        }
        return performance.now()
      },
      variant === 'solid' ? 'html[data-solid-ready]' : 'button[aria-keyshortcuts]',
    )
    await page.waitForTimeout(150 + routeDelayMs)
    const end = await metrics(cdp)
    const startup = responses.slice()
    await cdp.send('HeapProfiler.collectGarbage')
    const heapMiB = (await cdp.send('Runtime.getHeapUsage')).usedSize / 1048576
    assert(await page.locator('main').isVisible())
    if (route === 'article') assert(await page.locator('[data-article-stem="welcome"] h1').isVisible())
    const navigation: Record<string, number> = {}
    if (route === 'listing') {
      page.on('request', request => {
        if (request.resourceType() === 'document' && request.frame() === page.mainFrame())
          errors.push('Document navigation ' + request.url())
      })
      // Optional pointer dwell is outside the click-to-frame interval.
      if (intentMs) {
        await page.locator('[data-post-row="welcome"] h2 a').hover()
        await page.waitForTimeout(intentMs)
      }
      navigation.openMs = await navigate(page, false)
      navigation.backMs = await navigate(page, true)
      navigation.repeatMs = await navigate(page, false)
      navigation.repeatBackMs = await navigate(page, true)
      await page.waitForTimeout(150)
    }
    assert.deepEqual(errors, [])
    const bytes = await measureBytes(startup)
    const subsequent = await measureBytes(responses.slice(startup.length))
    return {
      taskMs: (end.TaskDuration - start.TaskDuration) * 1000,
      scriptMs: (end.ScriptDuration - start.ScriptDuration) * 1000,
      readyMs,
      heapMiB,
      ...bytes,
      ...navigation,
      navigationBytes: subsequent.total,
      navigationResponses: subsequent.responses,
    }
  } finally {
    await context.close()
  }
}

type Row = Record<string, number>
const browser = await chromium.launch()
const servers: Awaited<ReturnType<typeof serve>>[] = []
try {
  const vinext = await serve(inputs.vinext)
  servers.push(vinext)
  const solid = await serve(inputs.solid)
  servers.push(solid)
  const results = []
  for (const rate of rates) {
    for (const route of Object.keys(routes) as Route[]) {
      if ((routeDelayMs || intentMs) && route !== 'listing') continue
      const rows: Record<Variant, Row[]> = {vinext: [], solid: []}
      const order: Variant[] = ['vinext', 'solid']
      for (let i = -1; i < rounds; i++) {
        for (const variant of i % 2 ? [...order].reverse() : order) {
          const row = await sample(browser, (variant === 'vinext' ? vinext : solid).origin, variant, route, rate)
          if (i >= 0) rows[variant].push(row)
        }
      }
      const median = {vinext: medians(rows.vinext), solid: medians(rows.solid)}
      results.push({rate, route, median, rows})
      console.error(rate + 'x ' + route, median)
    }
  }
  console.log(
    JSON.stringify(
      {
        browser: browser.version(),
        node: process.version,
        basePath,
        viewport,
        rounds,
        rates,
        routeDelayMs,
        intentMs,
        results,
      },
      null,
      2,
    ),
  )
} finally {
  await Promise.all([browser.close(), ...servers.map(server => server.close())])
}
