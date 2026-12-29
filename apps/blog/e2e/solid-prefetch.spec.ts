import {expect, test, type Page} from '@playwright/test'

test.skip(process.env.SLUG_TEST_RENDERER !== 'solid', 'Solid navigation payloads')
test.use({hasTouch: true, viewport: {width: 390, height: 844}})

const listing = '/journal/posts/'
const first = '[data-post-row="future-post"] h2 a'
const payload = listing + 'future-post.txt'

async function visit(page: Page) {
  const requests: string[] = []
  page.on('request', request => {
    const path = new URL(request.url()).pathname
    if (path.endsWith('.txt') || (request.resourceType() === 'document' && path !== listing)) requests.push(path)
  })
  await page.goto(listing)
  await expect(page.locator('html')).toHaveAttribute('data-solid-ready', 'true')
  return requests
}

// Give the viewport observer and its dwell timer time to fire before asserting silence.
async function quietWindow(page: Page) {
  await page.evaluate(async () => {
    await new Promise(requestAnimationFrame)
    await new Promise(resolve => setTimeout(resolve, 250))
  })
}

test('a title entering the phone viewport starts one fetch shared by a pending tap', async ({page}) => {
  await page.setViewportSize({width: 390, height: 340})
  const gate = Promise.withResolvers<void>()
  await page.route('**' + payload, async route => {
    await gate.promise
    await route.continue()
  })
  const target = page.locator(first)
  try {
    const requests = await visit(page)
    await expect(target).not.toBeInViewport()
    await quietWindow(page)
    expect(requests).toEqual([])
    await target.evaluate(link => {
      link.scrollIntoView({block: 'end'})
      window.scrollBy(0, 32)
    })
    await expect.poll(() => requests).toEqual([payload])
    await target.tap()
    await expect(page.locator('[data-route="posts-index"]')).toBeVisible()
    gate.resolve()
    await expect(page.locator('main h1')).toContainText('Future Dispatch')
    expect(requests).toEqual([payload])
  } finally {
    gate.resolve()
  }
})

test('a tall viewport prefetches at most three distinct articles', async ({page}) => {
  await page.setViewportSize({width: 1280, height: 2200})
  const requests = await visit(page)
  const links = page.locator('[data-post-row] h2 a')
  await expect(links.nth(5)).toBeInViewport()
  await expect.poll(() => requests.length).toBe(3)
  await quietWindow(page)
  const articles = await links.evaluateAll(nodes => nodes.map(node => node.getAttribute('href') + '.txt'))
  expect(requests).toHaveLength(3)
  expect(new Set(requests).size).toBe(3)
  expect(articles).toEqual(expect.arrayContaining(requests))
})

for (const connection of [{saveData: true}, {effectiveType: '2g'}]) {
  test('a tap still loads its article without speculation on ' + JSON.stringify(connection), async ({page}) => {
    await page.addInitScript(value => Object.defineProperty(navigator, 'connection', {value}), connection)
    const requests = await visit(page)
    const target = page.locator(first)
    await expect(target).toBeInViewport()
    await quietWindow(page)
    expect(requests).toEqual([])
    await target.tap()
    await expect(page.locator('main h1')).toContainText('Future Dispatch')
    expect(requests).toEqual([payload])
  })
}

test('failed prefetch leaves the listing intact and a tap retries the route', async ({page}) => {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**' + payload, route => route.fulfill({status: 503, body: 'Unavailable'}), {times: 1})
  const failed = page.waitForResponse('**' + payload)
  const requests = await visit(page)
  await (await failed).finished()
  await quietWindow(page)
  await expect(page).toHaveURL(listing)
  expect(requests.filter(path => path === payload)).toHaveLength(1)
  await page.locator(first).tap()
  await expect(page.locator('main h1')).toContainText('Future Dispatch')
  expect(requests.filter(path => path === payload)).toHaveLength(2)
  expect(requests.every(path => path.endsWith('.txt'))).toBe(true)
  expect(errors).toEqual([])
})

test('a hidden document waits for visibility before warming its first article', async ({page}) => {
  await page.addInitScript(() => Object.defineProperty(document, 'hidden', {value: true, configurable: true}))
  const requests = await visit(page)
  await quietWindow(page)
  expect(requests).toEqual([])
  await page.evaluate(() => {
    Reflect.deleteProperty(document, 'hidden')
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await expect.poll(() => requests.includes(payload)).toBe(true)
})

test('the byte budget spans viewport changes and allows a smaller article to fit', async ({page}) => {
  const article = listing + '2023-retro'
  // Simulate large posts using only the byte hints. Keep the shared search and
  // date fixtures small, with the same HTML and real article responses.
  await page.route('**' + listing, async route => {
    const response = await route.fetch()
    const body = (await response.text()).replace(/"prefetch":(\{[^}]+\})/, (_, data: string) => {
      const hints = JSON.parse(data) as Record<string, number>
      for (const path of Object.keys(hints)) hints[path] = path === article ? 22 * 1024 : 26 * 1024
      return '"prefetch":' + JSON.stringify(hints)
    })
    await route.fulfill({response, body})
  })
  const requests = await visit(page)
  await expect.poll(() => requests).toEqual([payload])
  await page.setViewportSize({width: 1280, height: 3600})
  await expect.poll(() => requests).toEqual([payload, article + '.txt'])
  await quietWindow(page)
  expect(requests).toEqual([payload, article + '.txt'])
})

test('Home warms the first posts tab and new listings get their own budget', async ({page}) => {
  const requests: string[] = []
  page.on('request', r => {
    const url = new URL(r.url())
    if (url.pathname.endsWith('.txt')) requests.push(url.pathname)
  })
  await page.goto('/journal/')
  await expect.poll(() => requests).toEqual(['/journal/posts.txt'])
  await page.locator('a[data-nav-tab="posts"]').tap()
  await expect(page.locator(first)).toBeVisible()
  await expect.poll(() => requests.includes(payload)).toBe(true)
  expect(requests.filter(path => path === '/journal/posts.txt')).toHaveLength(1)
})
