import {expect, test} from '@playwright/test'
import {expectHydration} from '../../../scripts/expect-hydration'

const listing = '/journal/posts/'
const article = listing + '2023-retro'
const link = '[data-post-row="2023-retro"] h2 a'

test('hydrates the original theme toggle and handles a theme change', {tag: '@smoke'}, async ({page}) => {
  const toggle = page.locator('[data-theme-toggle]')
  await expectHydration(page, listing, toggle)
  await expect(toggle).toHaveAttribute('data-theme-mode', 'auto')
  await toggle.click()
  await expect(page.locator('html')).toHaveAttribute('data-color-mode', 'light')
})

for (const touch of [false, true]) {
  test.describe(touch ? 'phone tap' : 'desktop click', () => {
    if (touch) test.use({hasTouch: true, viewport: {width: 390, height: 844}})
    for (const mode of ['dark', 'light'] as const) {
      test(
        'keeps the styled shell and content visible in ' +
          mode +
          ' mode during a slow navigation and history traversal',
        async ({page}) => {
          const failures: string[] = []
          page.on('pageerror', error => failures.push(error.message))
          await page.emulateMedia({colorScheme: mode === 'dark' ? 'light' : 'dark', reducedMotion: 'reduce'})
          await page.addInitScript(value => localStorage.setItem('slug.theme.mode', value), mode)
          const gate = Promise.withResolvers<void>()
          await page.route('**/posts/2023-retro.txt', async route => {
            await gate.promise
            await route.continue()
          })
          const requested = page.waitForRequest('**/posts/2023-retro.txt')
          await page.goto(listing)
          await expect(page.locator('html')).toHaveAttribute('data-solid-ready', 'true')
          await page.evaluate(() => {
            const theme = document.querySelector('[data-theme-artwork] svg')
            const bg = getComputedStyle(document.documentElement).backgroundColor
            const state = {frames: 0, bad: [] as string[]}
            Object.assign(window, {sampled: state})
            function inspect() {
              state.frames++
              const current = document.querySelector<HTMLElement>('main [data-route]')
              const shell = document.querySelector<HTMLElement>('[data-shell-grid]')
              if (
                !current ||
                !current.innerText.trim() ||
                !current.offsetHeight ||
                !current.checkVisibility({checkOpacity: true, checkVisibilityCSS: true})
              )
                state.bad.push('missing content')
              if (!shell || getComputedStyle(shell).display !== 'grid' || !theme?.isConnected)
                state.bad.push('unmounted or unstyled shell')
              if (getComputedStyle(document.documentElement).backgroundColor !== bg) state.bad.push('wrong theme')
              requestAnimationFrame(inspect)
            }
            inspect()
          })
          page.on('request', r => {
            if (r.resourceType() === 'document' && r.frame() === page.mainFrame()) failures.push(r.url())
          })
          if (touch) await page.locator(link).tap()
          else await page.locator(link).evaluate(a => (a as HTMLElement).click())
          await requested
          try {
            await page.evaluate(async () => {
              for (let i = 0; i < 10; i++) await new Promise(requestAnimationFrame)
            })
            await expect(page.locator('[data-route="posts-index"]')).toBeVisible()
          } finally {
            gate.resolve()
          }
          await expect(page.locator('main h1')).toContainText('Retro from 2023')
          await expect(page.locator('main')).toBeFocused()
          await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
            'href',
            'https://octo.github.io' + article,
          )
          await page.goBack()
          await expect(page.locator(link)).toBeVisible()
          await page.goForward()
          await expect(page.locator('main h1')).toContainText('Retro from 2023')
          await expect(page.locator('html')).toHaveAttribute('data-color-mode', mode)
          const sampled = await page.evaluate(
            () => (window as Window & {sampled?: {frames: number; bad: string[]}}).sampled,
          )
          expect(sampled?.frames).toBeGreaterThan(10)
          expect(sampled?.bad).toEqual([])
          expect(failures).toEqual([])
        },
      )
    }
  })
}

test('a superseded navigation cannot replace a newer article', async ({page}) => {
  const gate = Promise.withResolvers<void>()
  await page.route('**/posts/2023-retro.txt', async route => {
    await gate.promise
    await route.continue()
  })
  const request = page.waitForRequest('**/posts/2023-retro.txt')
  await page.goto(listing)
  await expect(page.locator('html')).toHaveAttribute('data-solid-ready', 'true')
  await page.locator(link).evaluate(a => (a as HTMLElement).click())
  await request
  const completed = page.waitForResponse('**/posts/2023-retro.txt')
  try {
    await page.locator('[data-post-row="future-post"] h2 a').evaluate(a => (a as HTMLElement).click())
    await expect(page.locator('main h1')).toContainText('Future Dispatch')
  } finally {
    gate.resolve()
  }
  await (await completed).finished()
  await page.evaluate(async () => {
    for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame)
  })
  await expect(page).toHaveURL(/\/posts\/future-post$/)
  await expect(page.locator('main h1')).toContainText('Future Dispatch')
})

test('a mismatched navigation payload falls back to the full static page', {tag: '@smoke'}, async ({page}) => {
  await page.route('**/posts/2023-retro.txt', route => route.fulfill({json: {version: 'outdated'}}))
  await page.goto(listing)
  await expect(page.locator('html')).toHaveAttribute('data-solid-ready', 'true')
  await page.locator(link).evaluate(a => (a as HTMLElement).click())
  await expect(page).toHaveURL(/\/posts\/2023-retro$/)
  await expect(page.locator('main h1')).toContainText('Retro from 2023')
})

test('restores the listing scroll position and preserves a literal percent on a routed article', async ({page}) => {
  await page.setViewportSize({width: 900, height: 520})
  await page.goto(listing)
  await expect(page.locator('html')).toHaveAttribute('data-solid-ready', 'true')
  const href = listing + '%252F'
  const target = page.locator('[data-post-row] h2 a[href="' + href + '"]')
  // Solid Router records the position on the native scroll event. WebKit
  // can dispatch it after a programmatic click made in the same frame.
  const scroll = await page.evaluate(async () => {
    const scrolled = new Promise<void>(resolve => window.addEventListener('scroll', () => resolve(), {once: true}))
    window.scrollTo(0, 340)
    await scrolled
    return window.scrollY
  })
  expect(scroll).toBeGreaterThan(100)
  await target.evaluate(a => (a as HTMLElement).click())
  await expect(page.locator('[data-route="post-detail"] article')).toHaveAttribute('data-article-stem', '%2F')
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', 'https://octo.github.io' + href)
  await page.goBack()
  await expect(page.locator(link)).toBeVisible()
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeCloseTo(scroll, 0)
})
