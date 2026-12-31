// Run against the local --test-db fixture, including the synthetic discussion.
import assert from 'node:assert/strict'
import {chromium} from '@playwright/test'
import {measureBytes, medians, newSample, rounds} from '../../../scripts/bench-browser'

const origin = 'http://127.0.0.1:' + (process.env.PORT ?? 4310)
const viewport = {width: 1280, height: 900}
const link = 'h2 a[href^="/discussions/ac120f3e-43ca-446d-964c-000000000001/"]'
const browser = await chromium.launch()
try {
  const rows = []
  for (let i = -1; i < rounds; i++) {
    const {context, page, errors, responses} = await newSample(browser, origin, viewport)
    try {
      const cdp = await context.newCDPSession(page)
      assert.equal((await page.goto(origin))?.status(), 200)
      await page.locator(link).waitFor({state: 'visible'})
      await page.waitForTimeout(400)
      const startup = responses.slice()
      const bytes = await measureBytes(startup)
      await cdp.send('HeapProfiler.collectGarbage')
      const heapMiB = (await cdp.send('Runtime.getHeapUsage')).usedSize / 1048576
      // Use the same clock across a native document load and a router transition.
      const start = await page.evaluate(selector => {
        const target = document.querySelector<HTMLAnchorElement>(selector)!
        const before = performance.timeOrigin + performance.now()
        target.click()
        return before
      }, link)
      await page.waitForURL('**/discussions/**', {waitUntil: 'commit'})
      const openMs = await page.evaluate(async before => {
        do {
          await new Promise(requestAnimationFrame)
          if (document.querySelector('#comments')?.getBoundingClientRect().height)
            return performance.timeOrigin + performance.now() - before
        } while (performance.timeOrigin + performance.now() - before < 8000)
        throw new Error('Missing discussion')
      }, start)
      await page.waitForTimeout(400)
      const navigation = await measureBytes(responses.slice(startup.length))
      assert.deepEqual(errors, [])
      if (i >= 0) rows.push({...bytes, heapMiB, openMs, navigationBytes: navigation.total})
    } finally {
      await context.close()
    }
  }
  console.log(JSON.stringify({browser: browser.version(), viewport, rounds, median: medians(rows), rows}, null, 2))
} finally {
  await browser.close()
}
