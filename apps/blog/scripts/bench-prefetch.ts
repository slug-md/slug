// Compare real Chromium touch events and a hover-free desktop click. Optionally
// include a frozen, pre-optimization Solid artifact via SOLID_BASELINE_DIR.
import assert from 'node:assert/strict'
import {setTimeout as delay} from 'node:timers/promises'
import {chromium, type Browser} from '@playwright/test'
import {basePath, rounds, routeDelayMs, serve, newSample, measureBytes, medians} from './bench-browser'

const phone = {width: 390, height: 844}
const desktop = {width: 1280, height: 900}
const settled = 250 + routeDelayMs
const first = {from: '/posts/', to: '/posts/reading-list', link: '[data-post-row="reading-list"] h2 a'}
const welcome = {from: '/posts/', to: '/posts/welcome', link: '[data-post-row="welcome"] h2 a'}
interface Scenario {
  name: string
  from: string
  to: string
  link: string
  scroll?: number
  early?: boolean
  desktop?: boolean
  press?: number
}
interface Timing {
  clickMs: number
  inputMs: number
  holdMs: number
  start: number
}
const scenarios: Scenario[] = [
  {name: 'first', ...first},
  {name: 'scroll', ...welcome, scroll: settled},
  {name: 'early', ...first, early: true},
  {name: 'press', ...welcome, scroll: 20, press: 70},
  {name: 'tab', from: '/', to: '/posts', link: 'a[data-nav-tab="posts"]'},
  {name: 'desktop', ...welcome, desktop: true},
]

async function sample(browser: Browser, origin: string, vinext: boolean, scenario: Scenario) {
  const touch = !scenario.desktop
  const {context, page, responses, errors} = await newSample(browser, origin, touch ? phone : desktop, touch)
  try {
    const cdp = await context.newCDPSession(page)
    const doc = await page.goto(origin + basePath + scenario.from)
    assert.equal(doc?.status(), 200)
    page.on('request', r => {
      if (r.resourceType() === 'document' && r.frame() === page.mainFrame()) errors.push('Reload ' + r.url())
    })
    const ready = await page.evaluate(
      async selector => {
        while (!document.querySelector(selector)) {
          if (performance.now() > 8000) throw new Error('Hydration timed out')
          await new Promise(requestAnimationFrame)
        }
        return performance.now()
      },
      vinext ? 'button[aria-keyshortcuts]' : 'html[data-solid-ready]',
    )
    await delay(scenario.early ? 20 : settled)
    const initial = responses.length
    if (scenario.scroll) {
      await page.evaluate(link => {
        const a = document.querySelector(link)!
        if (a.getBoundingClientRect().top < innerHeight) throw new Error('Expected an offscreen link')
        a.scrollIntoView({block: 'center', behavior: 'instant'})
      }, scenario.link)
      await delay(scenario.scroll)
    }
    const point = await page.evaluate(
      ({link, to}) => {
        const target = document.querySelector<HTMLAnchorElement>(link)!
        const rect = target.getClientRects()[0]
        const x = Math.floor(rect.left + rect.width / 2)
        const y = Math.floor(rect.top + rect.height / 2)
        if (!target.contains(document.elementFromPoint(x, y))) throw new Error('Target is not tappable ' + link)
        // Both timestamps come from the page clock. Exclude Playwright actionability
        // checks and transport time. Wait for the URL AND the new page content.
        const result = new Promise<Timing>((resolve, reject) => {
          const timeout = setTimeout(() => reject(new Error('Missing activation or navigation to ' + to)), 8000)
          let down = 0
          document.addEventListener(
            'pointerdown',
            () => {
              down = performance.now()
            },
            {capture: true, once: true},
          )
          document.addEventListener(
            'click',
            async () => {
              const click = performance.now()
              do {
                await new Promise(requestAnimationFrame)
                const selector = to.endsWith('/posts') ? '[data-route="posts-index"]' : '[data-route="post-detail"] h1'
                const content = document.querySelector(selector)
                if (location.pathname.replace(/\/$/, '') === to && content && content.getBoundingClientRect().height) {
                  clearTimeout(timeout)
                  const frame = performance.now()
                  resolve({
                    clickMs: frame - click,
                    inputMs: frame - (down || click),
                    holdMs: down ? click - down : 0,
                    start: down || click,
                  })
                  return
                }
              } while (performance.now() - click < 8000)
            },
            {capture: true, once: true},
          )
        })
        Object.assign(window, {benchmark: result})
        return {x, y}
      },
      {link: scenario.link, to: basePath + scenario.to},
    )
    const before = responses.length
    if (scenario.press) {
      await cdp.send('Input.dispatchTouchEvent', {type: 'touchStart', touchPoints: [point]})
      await delay(scenario.press)
      await cdp.send('Input.dispatchTouchEvent', {type: 'touchEnd', touchPoints: []})
    } else if (touch) await page.touchscreen.tap(point.x, point.y)
    else await page.evaluate(link => document.querySelector<HTMLElement>(link)!.click(), scenario.link)
    const timing = await page.evaluate(() => (window as Window & {benchmark?: Promise<Timing>}).benchmark!)
    // Include late prefetches and any work initiated by the destination.
    await delay(settled)
    assert.deepEqual(errors, [])
    const startup = await measureBytes(responses.slice(0, initial))
    const scroll = await measureBytes(responses.slice(initial, before))
    const navigation = await measureBytes(responses.slice(before))
    return {
      inputMs: timing.inputMs,
      clickMs: timing.clickMs,
      holdMs: timing.holdMs,
      leadMs: timing.start - ready,
      startupBytes: startup.total,
      startupJS: startup.js,
      startupRoutes: startup.routes,
      beforeBytes: startup.total + scroll.total,
      beforeRoutes: startup.routes + scroll.routes,
      navigationBytes: navigation.total,
      totalBytes: startup.total + scroll.total + navigation.total,
      beforeResponses: before,
      responses: responses.length,
    }
  } finally {
    await context.close()
  }
}

const browser = await chromium.launch()
const servers = new Map<string, Awaited<ReturnType<typeof serve>>>()
try {
  servers.set('vinext', await serve('pages'))
  if (process.env.SOLID_BASELINE_DIR) servers.set('baseline', await serve(process.env.SOLID_BASELINE_DIR))
  servers.set('solid', await serve('solid'))
  const order = [...servers.keys()]
  const results = []
  for (const scenario of scenarios) {
    const rows: Record<string, Awaited<ReturnType<typeof sample>>[]> = {}
    for (const variant of order) rows[variant] = []
    for (let i = -1; i < rounds; i++) {
      // Discard one warmup per variant, then rotate who goes first.
      const start = i % order.length
      for (const variant of [...order.slice(start), ...order.slice(0, start)]) {
        const row = await sample(browser, servers.get(variant)!.origin, variant === 'vinext', scenario)
        if (i >= 0) rows[variant].push(row)
      }
    }
    const median = Object.fromEntries(order.map(variant => [variant, medians(rows[variant])]))
    results.push({scenario, median, rows})
    console.error(
      scenario.name,
      order.map(key => [key, median[key].inputMs, median[key].totalBytes]),
    )
  }
  console.log(
    JSON.stringify(
      {
        browser: browser.version(),
        node: process.version,
        basePath,
        phone,
        desktop,
        rounds,
        routeDelayMs,
        settled,
        results,
      },
      null,
      2,
    ),
  )
} finally {
  await Promise.all([browser.close(), ...[...servers.values()].map(s => s.close())])
}
