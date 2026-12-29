import {expect, test, type Page} from '@playwright/test'
import {ports} from '../../../scripts/worktree-ports'

test.skip(process.env.SLUG_TEST_RENDERER !== 'solid', 'Solid archive pagination')
const root = `http://127.0.0.1:${ports.docsTest}/journal/`
const next = '[data-pagination] a[rel="next"]'
const more = 'button[data-load-more]'
const current = '[data-pagination] [aria-current="page"]'
const posts = '[data-post-row]'
const events = '[data-archive-post], [data-archive-translation]'
const entries = Array.from({length: 54}, (_, i) => 'entry-' + (i + 1))
const archives = [
  {tab: 'home', url: root, path: '/journal/__slug_pages/home/', rows: events, second: 'Entry 25'},
  {tab: 'posts', url: root + 'posts/', path: '/journal/__slug_pages/section/posts/', rows: posts, second: 'Entry 26'},
]

function entryNames(page: Page, rows: string) {
  return page
    .locator(rows)
    .evaluateAll(nodes =>
      nodes.map(
        node =>
          node.getAttribute('data-post-row') ??
          node.getAttribute('data-archive-post') ??
          node.getAttribute('data-archive-translation')!,
      ),
    )
}

test.describe('static archives', () => {
  test.use({javaScriptEnabled: false, viewport: {width: 320, height: 720}})

  for (const {tab, url, rows, path} of archives) {
    test(tab + ' links every entry once and can return to the first page without scripts', async ({page}) => {
      await page.goto(url)
      const seen: string[] = []
      const previous = page.locator('[data-pagination] a[rel="prev"]')
      await expect(previous).toHaveCount(0)
      if (tab === 'posts') {
        await expect(page.locator('[data-pagination] :disabled')).toHaveText('Previous')
        await expect(page.locator(next)).toHaveText('Next')
      }
      for (const n of [1, 2, 3]) {
        if (n > 1) await page.locator(next).click()
        if (tab === 'posts') await expect(page.locator(current)).toHaveText(String(n))
        else await expect(page.locator(current)).toHaveCount(0)
        if (n > 1) expect(new URL(page.url()).pathname).toBe(path + n)
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
        const slice = await entryNames(page, rows)
        if (n < 3) expect(slice).toHaveLength(25)
        seen.push(...slice)
      }
      expect(seen).toEqual(tab === 'home' ? ['%41', ...entries] : entries)
      await expect(page.locator(next)).toHaveCount(0)
      if (tab === 'posts') {
        await expect(page.locator('[data-pagination] :disabled')).toHaveText('Next')
        await expect(previous).toHaveText('Previous')
        await expect(page.locator('[data-post-row="entry-54"] a[hreflang="zh-CN"]')).toHaveAttribute(
          'href',
          '/journal/posts/%2541',
        )
      }
      await previous.click()
      expect(new URL(page.url()).pathname).toBe(path + '2')
      await previous.click()
      expect(new URL(page.url()).pathname).toBe(new URL(url).pathname)
    })
  }
})

test.describe('touch pagination', () => {
  test.use({hasTouch: true, viewport: {width: 390, height: 844}})

  for (const {tab, url, path, rows, second} of archives) {
    test(tab + ' stays painted during a slow tap and preserves the reading position', async ({page}) => {
      const errors: string[] = []
      page.on('pageerror', error => errors.push(error.message))
      await page.emulateMedia({colorScheme: 'light', reducedMotion: 'reduce'})
      await page.addInitScript(() => localStorage.setItem('slug.theme.mode', 'dark'))
      const gate = Promise.withResolvers<void>()
      const payload = '**' + path + '2.txt'
      let reads = 0
      await page.route(payload, async route => {
        reads++
        await gate.promise
        await route.continue()
      })
      const requested = page.waitForRequest(payload)
      await page.goto(url)
      await expect(page.locator('html')).toHaveAttribute('data-solid-ready', 'true')
      const target = page.locator(tab === 'home' ? more : next)
      await expect(target).toHaveText(tab === 'home' ? 'Show more activity' : 'Next')
      await target.scrollIntoViewIfNeeded()
      const before = await page.evaluate(() => window.scrollY)
      expect(before).toBeGreaterThan(100)
      const sample = await page.evaluateHandle(selector => {
        const shell = document.querySelector('[data-shell-grid]')
        const root = document.documentElement
        const color = getComputedStyle(root).backgroundColor
        let bad = 0
        function inspect() {
          const row = document.querySelector<HTMLElement>(selector)
          if (
            !shell?.isConnected ||
            getComputedStyle(shell).display !== 'grid' ||
            !row?.offsetHeight ||
            !row.checkVisibility({checkOpacity: true, checkVisibilityCSS: true}) ||
            getComputedStyle(root).backgroundColor !== color ||
            root.dataset.colorMode !== 'dark'
          )
            bad++
          frame = requestAnimationFrame(inspect)
        }
        let frame = requestAnimationFrame(inspect)
        return () => {
          cancelAnimationFrame(frame)
          return bad
        }
      }, rows)
      try {
        // The visible continuation should start warming even without a hover.
        await requested
        await target.tap()
        if (tab === 'home') await expect(target).toBeDisabled()
        await page.evaluate(async () => {
          for (let i = 0; i < 10; i++) await new Promise(requestAnimationFrame)
        })
        await expect(page.locator(rows)).toHaveCount(25)
        await expect(page).toHaveURL(url)
        await expect(target).toBeInViewport()
      } finally {
        gate.resolve()
      }
      if (tab === 'home') {
        await expect(page.locator(rows)).toHaveCount(50)
        await expect(page.locator(rows).nth(25)).toContainText(second)
        await expect(page).toHaveURL(url)
        await expect.poll(() => page.evaluate(() => window.scrollY)).toBeCloseTo(before, 0)
      } else {
        await expect(page.locator(current)).toHaveText('2')
        await expect(page.locator(rows).first()).toContainText(second)
        await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
          'href',
          'https://octo.github.io' + path + '2',
        )
        await page.goBack()
        await expect(page.locator(current)).toHaveText('1')
        await expect.poll(() => page.evaluate(() => window.scrollY)).toBeCloseTo(before, 0)
        await page.goForward()
        await expect(page.locator(current)).toHaveText('2')
      }
      expect(reads).toBe(1)
      await expect(page.locator(`a[data-nav-tab="${tab}"]`)).toHaveAttribute('aria-current', /page|location/)
      expect(await sample.evaluate(stop => stop())).toBe(0)
      expect(errors).toEqual([])
    })
  }
})

async function choose(page: Page, menu: string, option: string) {
  await page.getByRole('search').getByRole('button', {name: menu, exact: true}).click()
  await page.getByRole('menuitemradio', {name: option, exact: true}).click()
}

test('Posts filters and sorts the whole collection while keeping translated versions together', async ({page}) => {
  await page.goto(root + 'posts/')
  const rows = page.locator(posts)
  await expect(page.locator('[data-nav-tab="posts"]')).toContainText('54')
  await choose(page, 'Tags', 'Valley (26)')
  await expect(rows).toHaveCount(25)
  await expect(rows.first()).toContainText('Entry 29')
  await page.locator('[data-pagination] button[data-next]').click()
  await expect(rows).toHaveCount(1)
  await expect(rows.first()).toContainText('Entry 54')
  await choose(page, 'Sort', 'Oldest first')
  await expect(rows).toHaveCount(25)
  await expect(rows.first()).toContainText('Entry 54')
  await page.getByRole('button', {name: 'Clear filters'}).click()
  await choose(page, 'Year', '2023 (26)')
  await expect(rows.first()).toContainText('Entry 29')
  await page.locator('[data-pagination] button[data-next]').click()
  await page.getByRole('combobox').selectOption('zh-Hans')
  await expect(rows.locator('h2 a')).toHaveText('散步')
  await expect(rows.locator('h2 a')).toHaveAttribute('href', '/journal/posts/%2541')
})

test('search from a continuation finds off-page body text and still loads excerpts in batches', async ({page}) => {
  await page.goto(root + '__slug_pages/section/posts/2')
  const rows = page.locator(posts)
  const input = page.getByRole('searchbox')
  await expect(rows.first()).toContainText('Entry 26')
  await input.fill('limestone')
  await expect(rows).toHaveCount(1)
  await expect(rows.locator('h2')).toHaveText('Entry 53')
  await expect(rows.locator('mark')).toHaveText('limestone')
  await input.fill('meadow')
  await expect(page.getByRole('status')).toContainText('54 results')
  await expect(rows).toHaveCount(10)
  await expect(page.locator('[data-pagination]')).toHaveCount(0)
  await page.getByRole('button', {name: 'Show more'}).click()
  await expect(rows).toHaveCount(20)
})

test('Home appends in place, focuses the first new link and restores the expanded timeline on Back', async ({page}) => {
  await page.goto(root)
  const rows = page.locator(events)
  const button = page.getByRole('button', {name: 'Show more activity'})
  await expect(button).toBeVisible()
  await expect(page.locator(current)).toHaveCount(0)
  const first = await rows.first().elementHandle()
  await button.focus()
  await button.press('Enter')
  await expect(rows).toHaveCount(50)
  await expect(page.locator('[data-archive-post="entry-25"] a')).toBeFocused()
  await button.click()
  await expect(rows).toHaveCount(55)
  expect(await first.evaluate(node => node.isConnected)).toBe(true)
  await expect(page.locator(more)).toHaveCount(0)
  await expect(page.locator('[data-archive-timeline] h3')).toHaveCount(3)
  expect(await entryNames(page, events)).toEqual(['%41', ...entries])
  await expect(page).toHaveURL(root)
  // Use enough distinct intent prefetches to evict the initial route. Back
  // should still restore the same expanded view, even after a long visit.
  await page.mouse.move(0, 0)
  for (let n = 30; n <= 42; n++) {
    const requested = page.waitForRequest('**/posts/entry-' + n + '.txt')
    await page.locator(`[data-archive-post="entry-${n}"] a`).evaluate(link => link.focus({preventScroll: true}))
    await requested
  }
  const title = page.locator('[data-archive-post="entry-52"] a')
  await title.evaluate(el => el.scrollIntoView({block: 'center'}))
  const scroll = await page.evaluate(() => scrollY)
  await title.click()
  await expect(page.locator('[data-route="post-detail"]')).toBeVisible()
  await page.goBack()
  await expect(rows).toHaveCount(55)
  await expect.poll(() => page.evaluate(() => scrollY)).toBeCloseTo(scroll, 0)
})

test('a late activity batch cannot overwrite the selected year', async ({page}) => {
  const path = '**/__slug_pages/home/2.txt'
  const gate = Promise.withResolvers<void>()
  await page.route(path, async route => {
    await gate.promise
    await route.continue()
  })
  const response = page.waitForResponse(path)
  await page.goto(root)
  try {
    await page.locator(more).click()
    await expect(page.locator(more)).toBeDisabled()
    await page.locator('[data-archive-year="2023"]').click()
    await expect(page.locator(events).first()).toContainText('Entry 29')
  } finally {
    gate.resolve()
  }
  await (await response).finished()
  await page.locator(more).click()
  await expect(page.locator(events)).toHaveCount(26)
  await page.locator('[data-archive-reset]').click()
  await expect(page.locator(events)).toHaveCount(25)
})

test('Home keeps prior activity when a continuation fails and lets the reader retry', async ({page}) => {
  const path = '**/__slug_pages/home/2.txt'
  await page.route(path, route => route.fulfill({status: 503}))
  await page.goto(root)
  const button = page.locator(more)
  await button.click()
  await expect(button).toHaveText('Retry')
  await expect(page.locator(events)).toHaveCount(25)
  await page.unroute(path)
  await button.click()
  await expect(page.locator(events)).toHaveCount(50)
  await expect(button).toHaveText('Show more activity')
  await expect(page).toHaveURL(root)
})

test('Home retains full calendar counts, appends year activity and filters by day', async ({page}) => {
  await page.goto(root)
  const rows = page.locator(events)
  await expect(page.locator('html')).toHaveAttribute('data-solid-ready', 'true')
  await page.locator('[data-archive-year="2026"]').click()
  await expect(page.locator('[data-calendar-heading]')).toHaveText('0 posts in 2026 · 1 translation')
  await expect(page.locator('[data-calendar-date="2026-01-01"]')).toHaveAttribute('data-calendar-translations', '1')
  await page.locator('[data-archive-year="2023"]').click()
  await expect(page.locator('[data-calendar-heading]')).toHaveText('26 posts in 2023')
  await expect(rows).toHaveCount(25)
  await expect(rows.first()).toContainText('Entry 29')
  await page.locator(more).click()
  await expect(rows).toHaveCount(26)
  await expect(rows.first()).toContainText('Entry 29')
  await expect(rows.last()).toContainText('Entry 54')
  await expect(page.locator(more)).toHaveCount(0)
  const day = page.locator('[data-calendar-date="2023-01-02"]')
  await expect(day).toHaveAttribute('data-calendar-count', '1')
  await day.click()
  await expect(rows).toHaveCount(2)
  await expect(rows.first()).toContainText('Entry 53')
  await expect(page.locator(more)).toHaveCount(0)
  await page.locator('[data-archive-reset]').click()
  await expect(rows).toHaveCount(25)
  await expect(page.locator(more)).toBeVisible()
})

test('an incompatible section index keeps the static rows and allows a retry', async ({page}) => {
  const url = '**/__slug_pages/section/posts/all.json*'
  const requests: string[] = []
  page.on('request', r => {
    if (r.url().includes('/all.json')) requests.push(r.url())
  })
  await page.route(url, route => route.fulfill({json: {version: 'old', items: []}}), {times: 1})
  await page.goto(root + 'posts/')
  await expect(page.getByRole('searchbox')).toBeVisible()
  expect(requests).toEqual([])
  await choose(page, 'Sort', 'Oldest first')
  await expect(page.getByRole('status')).toContainText('Archive unavailable')
  await expect(page.locator(posts).first()).toContainText('Entry 1')
  await page.getByRole('button', {name: 'Retry'}).click()
  await expect(page.locator(posts).first()).toContainText('Entry 54')
  expect(requests).toHaveLength(2)
  await choose(page, 'Tags', 'Valley (26)')
  await expect(page.locator('[data-pagination] button[data-next]')).toBeVisible()
  expect(requests).toHaveLength(2)
})

test('a slow year cannot replace a newer calendar selection', async ({page}) => {
  const slow = '**/__slug_pages/home/2023.json*'
  const gate = Promise.withResolvers<void>()
  const started = page.waitForRequest(slow)
  await page.route(slow, async route => {
    await gate.promise
    await route.continue()
  })
  await page.goto(root)
  await expect(page.locator('html')).toHaveAttribute('data-solid-ready', 'true')
  try {
    await page.locator('[data-archive-year="2023"]').click()
    await started
    await expect(page.locator(events)).toHaveCount(25)
    await page.locator('[data-archive-year="2025"]').click()
    await expect(page.locator('[data-calendar-heading]')).toHaveText('28 posts in 2025')
  } finally {
    gate.resolve()
  }
  await page.locator(more).click()
  await expect(page.locator(events)).toHaveCount(28)
  await expect(page.locator(events).last()).toContainText('Entry 28')
})

test('keyboard navigation retains the chosen page and scroll position after visiting an article', async ({page}) => {
  await page.goto(root + 'posts/')
  await expect(page.locator('html')).toHaveAttribute('data-solid-ready', 'true')
  const second = page.getByRole('link', {name: 'Page 2', exact: true})
  await second.focus()
  await second.press('Enter')
  await expect(page.locator(current)).toHaveText('2')
  await expect(page.locator('#posts-heading')).toBeFocused()
  await expect(page.locator('#posts-heading')).toBeInViewport()
  const title = page.locator('[data-post-row="entry-48"] h2 a')
  await title.evaluate(el => el.scrollIntoView({block: 'center'}))
  const scroll = await page.evaluate(() => scrollY)
  await title.click()
  await expect(page.locator('[data-route="post-detail"]')).toBeVisible()
  await page.goBack()
  await expect(page.locator(current)).toHaveText('2')
  await expect.poll(() => page.evaluate(() => scrollY)).toBeCloseTo(scroll, 0)
})
