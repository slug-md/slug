import {expect, test, type Page} from '@playwright/test'
import {ports} from '../../../scripts/worktree-ports'

const mixed = `http://127.0.0.1:${ports.sectionsTest}/journal`

async function choose(page: Page, menu: string, option: string) {
  const button = page.getByRole('search').getByRole('button', {name: menu, exact: true})
  await button.click()
  await page
    .getByRole('menuitemradio')
    .filter({has: page.getByText(option, {exact: true})})
    .click()
  await expect(page.getByRole('menu')).toHaveCount(0)
  await expect(button).toHaveAccessibleDescription(option)
}

async function expectCounts(page: Page, menu: string, counts: Record<string, number>) {
  await page.getByRole('search').getByRole('button', {name: menu, exact: true}).click()
  for (const [label, count] of Object.entries(counts)) {
    const option = page.getByRole('menuitemradio', {name: `${label} (${count})`, exact: true})
    await expect(option).toBeVisible()
    if (count === 0 && label !== 'All' && !(await option.isChecked())) await expect(option).toBeDisabled()
    else await expect(option).toBeEnabled()
  }
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menu')).toHaveCount(0)
}

function trackSearchRequests(page: Page) {
  const requests: string[] = []
  page.on('request', request => {
    if (request.url().includes('__slug_search')) requests.push(request.url())
  })
  return requests
}

async function expectPreloadOnly(requests: string[], scope: 'section' | 'global') {
  await expect.poll(() => requests.some(url => url.endsWith('.pf_meta'))).toBe(true)
  await expect.poll(() => requests.some(url => url.endsWith('.pf_filter'))).toBe(scope === 'section')
  expect(requests.some(url => /\.pf_(index|fragment)$/.test(url))).toBe(false)
}

test('projects combine search, type and language and reset to the original portfolio', async ({page}) => {
  const requests = trackSearchRequests(page)
  await page.goto(mixed + '/projects/')
  const input = page.getByRole('searchbox', {name: 'Search Projects'})
  const titles = page.locator('[data-project-row] h2')
  const original = ['Field report', 'Uses', 'Café tools', 'Reference']
  await expect(titles).toHaveText(original)
  await expect(input).toHaveAttribute('placeholder', 'Find a project…')
  await expect(input).toHaveAttribute('spellcheck', 'false')
  await expectCounts(page, 'Type', {All: 4, Repositories: 2, Pages: 2, Forks: 1, 'Live demo': 1, 'External links': 1})
  await expectCounts(page, 'Language', {All: 4, TypeScript: 1, Rust: 1})
  await expectCounts(page, 'Tags', {All: 4, primer: 2, blog: 2})

  const topics = page.getByRole('button', {name: 'primer', exact: true})
  await topics.first().click()
  await expect(titles).toHaveText(['Field report', 'Café tools'])
  await expect(page.getByRole('button', {name: 'primer', pressed: true})).toHaveCount(2)
  await topics.last().click()
  await expect(titles).toHaveText(original)

  await choose(page, 'Sort', 'Stars')
  await expect(titles).toHaveText(['Field report', 'Café tools', 'Uses', 'Reference'])
  await choose(page, 'Type', 'Repositories')
  await expect(titles).toHaveText(['Field report', 'Café tools'])
  await choose(page, 'Language', 'Rust')
  await input.fill('  CAFE\u0301   PRIMER  ')
  await expect(titles).toHaveText(['Café tools'])
  await expect(page.getByRole('status')).toContainText('1 result')
  await expectCounts(page, 'Type', {All: 1, Repositories: 1, Forks: 1, Pages: 0})
  await expectCounts(page, 'Tags', {All: 1, primer: 1, blog: 1})
  await input.fill('Field report')
  await expect(titles).toHaveCount(0)
  await expect(page.getByRole('status')).toContainText('0 results')
  await expect(page.getByText('Try a different search or clear your filters.')).toBeVisible()
  await page.getByRole('button', {name: 'Clear filters'}).click()
  await expect(input).toBeFocused()
  await expect(input).toHaveValue('')
  await expect(titles).toHaveText(original)

  await choose(page, 'Type', 'External links')
  await expect(titles).toHaveText(['Reference'])
  await choose(page, 'Type', 'Forks')
  await expect(titles).toHaveText(['Café tools'])
  await choose(page, 'Type', 'Live demo')
  await input.fill('awesome-project-01')
  await expect(titles).toHaveText(['Field report'])
  expect(requests).toHaveLength(0)
  await titles.getByRole('link').click()
  await expect(page).toHaveURL(mixed + '/projects/story')
})

test('narrow project menus support keyboard selection and Escape without overflowing', async ({page}) => {
  await page.setViewportSize({width: 320, height: 850})
  await page.goto(mixed + '/projects/')
  const input = page.getByRole('searchbox')
  const type = page.getByRole('button', {name: 'Type', exact: true})
  await input.press('Tab')
  await expect(type).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('menuitemradio', {name: 'All'})).toBeChecked()
  await page.keyboard.press('Escape')
  await expect(type).toBeFocused()
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  const all = page.getByRole('menuitemradio', {name: 'All'})
  // Let Primer finish positioning the menu and setting focus before navigating it.
  await all.click({trial: true})
  await expect(all).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(page.getByRole('menuitemradio', {name: 'Rust'})).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-project-row] h2')).toHaveText(['Café tools'])
  await expect(page.getByRole('button', {name: 'Language'})).toBeFocused()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
})

test('post filters combine tags, year, sort and text while keeping encoded article links', async ({page}) => {
  await page.goto('/journal/posts/')
  const titles = page.locator('[data-post-row] h2')
  const input = page.getByRole('searchbox', {name: 'Search Posts'})
  await expect(titles.first()).toHaveText('Future Dispatch')
  await expectCounts(page, 'Year', {All: 10, 2027: 1, 2026: 4, 2025: 4, 2023: 1})
  await choose(page, 'Year', '2025')
  await expect(titles).toHaveCount(4)
  await expectCounts(page, 'Tags', {All: 4, Daily: 2, Archive: 0, Mermaid: 0})
  await page.getByRole('button', {name: 'Daily'}).first().click()
  await expect(titles).toHaveText(['Evening Note', 'Morning Note'])
  await expectCounts(page, 'Year', {All: 2, 2025: 2, 2026: 0})
  await choose(page, 'Sort', 'Oldest first')
  await expect(titles).toHaveText(['Morning Note', 'Evening Note'])
  await input.fill('later update')
  await expect(titles).toHaveText(['Evening Note'])
  await page.getByRole('button', {name: 'Clear filters'}).click()
  await expect(titles).toHaveCount(10)
  await input.fill('Mermaid 猫')
  await expect(titles).toHaveCount(1)
  await expect(titles.getByRole('link')).toHaveAttribute('href', '/journal/posts/%E7%8C%AB%20100%25#:~:text=%E7%8C%AB')
})

test('the Tags menu and row buttons share one selection with the same emphasis as hover', async ({page}) => {
  await page.goto('/journal/posts/')
  const menu = page.getByRole('button', {name: 'Tags', exact: true})
  const rows = page.locator('[data-post-row]')
  const tag = (name: string) => rows.getByRole('button', {name, exact: true})

  await choose(page, 'Tags', 'Daily')
  await expect(rows).toHaveCount(2)
  await expect(rows.getByRole('button', {name: 'Daily', pressed: true})).toHaveCount(2)
  await choose(page, 'Tags', 'Unicode')
  await expect(rows).toHaveCount(1)
  await expect(tag('Unicode')).toHaveAttribute('aria-pressed', 'true')
  const mermaid = tag('Mermaid')
  const colors = () =>
    mermaid.evaluate(node => {
      const {color, backgroundColor} = getComputedStyle(node)
      return {color, backgroundColor}
    })
  await page.mouse.move(0, 0)
  const idle = await colors()
  await mermaid.hover()
  const hovered = await colors()
  expect(hovered.backgroundColor).not.toBe(idle.backgroundColor)
  expect(hovered.color).not.toBe(idle.color)
  await mermaid.click()
  await page.mouse.move(0, 0)
  await expect(mermaid).toHaveAttribute('aria-pressed', 'true')
  await expect(mermaid.locator('svg')).toHaveCount(0)
  expect(await colors()).toEqual(hovered)
  await expect(tag('Unicode')).toHaveAttribute('aria-pressed', 'false')
  await menu.click()
  await expect(page.getByRole('menuitemradio', {checked: true})).toHaveAccessibleName('Mermaid (1)')
  await page.keyboard.press('Escape')

  await mermaid.press('Enter')
  await expect(rows).toHaveCount(10)
  await expect(mermaid).toBeFocused()
  await expect(rows.getByRole('button', {pressed: true})).toHaveCount(0)
  await expect(page.getByRole('button', {name: 'Clear filters'})).toHaveCount(0)
})

test('docs can browse a folder and narrow full-text results in the same lazy index', async ({page}) => {
  const requests = trackSearchRequests(page)
  await page.goto(mixed + '/docs/')
  const input = page.getByRole('searchbox')
  const results = page.getByRole('search').getByRole('link')
  await expect(input).toBeVisible()
  await expectCounts(page, 'Folder', {All: 8, Guides: 4, '参考 100%': 3})
  expect(requests).toHaveLength(0)
  await choose(page, 'Folder', 'Guides')
  await expect(results).toHaveCount(4)
  await expectCounts(page, 'Folder', {All: 8, Guides: 4, '参考 100%': 3})
  await input.fill('查找示例')
  await expect(page.getByRole('status')).toContainText('0 results')
  await expectCounts(page, 'Folder', {All: 1, Guides: 0, '参考 100%': 1})
  await choose(page, 'Folder', '参考 100%')
  await expect(results).toHaveAttribute(
    'href',
    '/journal/docs/%E5%8F%82%E8%80%83%20100%25/%2541#:~:text=' + encodeURIComponent('查找示例'),
  )
  await page.getByRole('button', {name: 'Clear filters'}).click()
  await expect(input).toHaveValue('')
  await expect(results).toHaveCount(0)
  await input.fill('first steps')
  await expect(results).toContainText('Setup')
  expect(requests.filter(url => url.endsWith('/pagefind.js'))).toHaveLength(1)
})

test('posts preload once on focus and combine article hits with local filters', async ({page}) => {
  const requests = trackSearchRequests(page)
  await page.goto('/journal/posts/')
  const rows = page.locator('[data-post-row]')
  const input = page.getByRole('searchbox')
  await choose(page, 'Year', '2026')
  await choose(page, 'Tags', 'Mermaid')
  await expect(rows).toHaveCount(1)
  expect(requests).toHaveLength(0)
  await input.focus()
  await expectPreloadOnly(requests, 'section')
  await expect(rows).toHaveCount(1)
  await expect(rows.locator('mark')).toHaveCount(0)
  await input.blur()
  await input.fill('alert callout')
  await expect(rows.locator('mark')).toHaveText(['alert', 'callout'])
  await expectCounts(page, 'Tags', {All: 1, Unicode: 1, Mermaid: 1, Daily: 0})
  await expect(rows.getByRole('link')).toHaveAttribute(
    'href',
    '/journal/posts/%E7%8C%AB%20100%25#:~:text=alert%20callout',
  )
  const tag = rows.getByRole('button', {name: 'Unicode'})
  await tag.press('Enter')
  await expect(page.getByRole('status')).toContainText('1 result · Unicode')
  await expect(tag).toHaveAttribute('aria-pressed', 'true')
  await expect(tag).toBeFocused()
  await expectCounts(page, 'Year', {All: 1, 2026: 1, 2025: 0})
  await input.fill('later update')
  await expect(page.getByRole('status')).toContainText('0 results')
  await expectCounts(page, 'Year', {All: 0, 2026: 0, 2025: 0})
  await page.getByRole('button', {name: 'Clear filters'}).click()
  await expect(rows).toHaveCount(10)
  await expect(rows.locator('mark')).toHaveCount(0)
  expect(requests.filter(url => url.endsWith('/pagefind.js'))).toHaveLength(1)
  const filters = requests.filter(url => url.endsWith('.pf_filter'))
  expect(new Set(filters).size).toBe(filters.length)
})

for (const scope of ['posts', 'site'] as const) {
  test(`Mermaid stays painted and interactive after following a ${scope} search match`, async ({page}) => {
    const global = scope === 'site'
    const theme = global ? 'dark' : 'light'
    await page.emulateMedia({colorScheme: theme})
    await page.setViewportSize(global ? {width: 390, height: 800} : {width: 1164, height: 800})
    // Reproduce Mermaid 11's load-time scan without shipping a second renderer.
    // Parsing an existing SVG as Mermaid source replaces its contents on error.
    await page.addInitScript(() => {
      window.addEventListener('DOMContentLoaded', () => {
        for (const node of document.querySelectorAll('.mermaid')) {
          if (!node.getAttribute('data-processed')) node.textContent = 'Syntax error in text'
        }
      })
    })
    await page.goto('/journal/posts/')
    if (global) await page.getByRole('button', {name: 'Search this site'}).click()
    const search = page.getByRole(global ? 'dialog' : 'main')
    await search.getByRole('searchbox').fill('alert callout')
    await search.locator('a[href$="#:~:text=alert%20callout"]').click()

    const figure = page.locator('figure[data-mermaid-diagram]')
    await expect(figure).toHaveAttribute('data-mermaid-interactive', 'true')
    const stage = figure.locator('.mermaid-diagram-stage')
    await expect(stage).toHaveCSS('transform', 'none')
    const svg = stage.locator(`.mermaid-diagram-${theme} > svg`)
    await expect(svg).toBeVisible()
    await expect(svg).toContainText('Static Pages')
    // A blank SVG can have the right bounds and working controls. Check its painted
    // pixels against the same region with only the SVG hidden.
    const painted = await stage.screenshot()
    const empty = await stage.screenshot({style: '.mermaid-diagram-stage svg {visibility: hidden !important}'})
    expect(painted.equals(empty)).toBe(false)
    await figure.getByRole('button', {name: 'Zoom in'}).click()
    await expect(figure).toHaveAttribute('data-mermaid-zoom', '1.33')
    await figure.getByRole('button', {name: 'Reset zoom'}).click()
    await expect(stage).toHaveCSS('transform', 'none')
  })
}

test('notes count the full collection across pages while switching tags or years', async ({page}) => {
  const requests = trackSearchRequests(page)
  await page.goto(mixed + '/notes/')
  const input = page.getByRole('searchbox')
  const rows = page.locator('[data-post-row]')
  await expect(input).toBeVisible()
  expect(requests).toHaveLength(0)
  await input.focus()
  await expectPreloadOnly(requests, 'section')
  await input.fill('mountains')
  await expect(rows).toHaveCount(10)
  // A post in another collection also matches this word and has the Hiking tag.
  await expectCounts(page, 'Tags', {All: 12, Hiking: 6, Walking: 6})
  await page.getByRole('button', {name: 'Show more'}).click()
  await expect(rows).toHaveCount(12)
  await expectCounts(page, 'Year', {All: 12, 2025: 4, 2026: 8})
  await choose(page, 'Tags', 'Hiking')
  await expect(rows).toHaveCount(6)
  await choose(page, 'Year', '2026')
  await expect(rows).toHaveCount(4)
  await expectCounts(page, 'Tags', {All: 8, Hiking: 4, Walking: 4})
  await expectCounts(page, 'Year', {All: 6, 2026: 4, 2025: 2})
  await choose(page, 'Year', '2025')
  await expect(rows).toHaveCount(2)
  await input.fill('"longest piece"')
  await expect(rows).toHaveCount(1)
  await expectCounts(page, 'Tags', {All: 1, Hiking: 1, Walking: 0})
  await page.getByRole('button', {name: 'Clear filters'}).click()
  await expectCounts(page, 'Tags', {All: 12, Hiking: 6, Walking: 6})
})

test('article search defaults to relevance and respects explicit sort choices', async ({page}) => {
  await page.goto(mixed + '/notes/')
  const titles = page.locator('[data-post-row] h2')
  const input = page.getByRole('searchbox')
  const sort = page.getByRole('button', {name: 'Sort', exact: true})
  await expect(titles.first()).toHaveText('Note 12')
  await expect(sort).toHaveAccessibleDescription('Newest first')
  await sort.click()
  await expect(page.getByRole('menuitemradio', {name: 'Best match'})).toHaveCount(0)
  await expect(page.getByRole('menu').locator('[data-component="CounterLabel"]')).toHaveCount(0)
  await page.keyboard.press('Escape')

  // Only Note 4 mentions "longest" twice. It also contains the exact phrase.
  await input.fill('longest')
  await expect(sort).toHaveAccessibleDescription('Best match')
  await expect(titles.first()).toHaveText('Note 4')
  await choose(page, 'Sort', 'Newest first')
  await expect(titles.first()).toHaveText('Note 12')
  await input.fill('longest piece')
  await expect(page.getByRole('status')).toHaveText('12 results · Newest first')
  await expect(titles.first()).toHaveText('Note 12')
  await choose(page, 'Sort', 'Best match')
  await expect(titles.first()).toHaveText('Note 4')
  await input.clear()
  await expect(sort).toHaveAccessibleDescription('Newest first')
  await expect(titles.first()).toHaveText('Note 12')

  await choose(page, 'Sort', 'Oldest first')
  await input.fill('longest piece')
  await expect(page.getByRole('status')).toHaveText('12 results · Oldest first')
  await expect(titles.first()).toHaveText('Note 1')
  await page.getByRole('button', {name: 'Clear filters'}).click()
  await expect(titles.first()).toHaveText('Note 12')
  await input.fill('longest piece')
  await expect(titles.first()).toHaveText('Note 4')
})

test('search scopes and orders article matches before loading excerpts in batches', async ({page}) => {
  await page.goto(mixed + '/notes/')
  const rows = page.locator('[data-post-row]')
  const titles = rows.locator('h2')
  const input = page.getByRole('searchbox')
  await expect(rows).toHaveCount(12)
  await choose(page, 'Sort', 'Newest first')
  await input.fill('first steps')
  await expect(page.getByRole('status')).toContainText('12 results')
  await expect(rows).toHaveCount(10)
  await expect(titles.first()).toHaveText('Note 12')
  await page.getByRole('button', {name: 'Show more'}).click()
  await expect(rows).toHaveCount(12)
  await choose(page, 'Sort', 'Title')
  await expect(rows).toHaveCount(10)
  await expect(titles.first()).toHaveText('Note 1')
  await expect(titles.last()).toHaveText('Note 10')
  await input.fill('first steps nonsense')
  await input.fill('mountains')
  await expect(rows.locator('mark')).toHaveCount(10)
  await expect(rows.locator('mark').first()).toContainText('mountains')
  await input.clear()
  await expect(rows).toHaveCount(12)
})

for (const scope of ['posts', 'site'] as const) {
  test(`${scope} prioritizes a phrase in a later callout and keeps broader matches`, async ({page}) => {
    await page.goto(mixed + '/notes/')
    if (scope === 'site') await page.getByRole('button', {name: 'Search this site'}).click()
    const search = page.getByRole(scope === 'site' ? 'dialog' : 'main')
    const input = search.getByRole('searchbox')
    const links = search.locator('a[href*="/notes/piece-"]')
    const target = '/journal/notes/piece-4#reading-queue:~:text=longest%20piece'
    await input.fill('longest piece')
    await expect(search.getByRole('status')).toContainText('12 results')
    await expect(links.first()).toHaveAttribute('href', target)
    await expect(search.locator('mark').first()).toHaveText('longest')
    await expect(search.locator('mark').nth(1)).toHaveText('piece')
    if (scope === 'site') {
      const groups = search.getByRole('group')
      await expect(groups).toHaveCount(10)
      await expect(groups.first()).toHaveAccessibleName('Note 4')
      await expect(groups.first().getByRole('link')).toHaveCount(2)
      await expect(links.first()).toContainText('Reading queue')
      await expect(links.nth(1)).toContainText('Introduction')
      await expect(links.nth(1)).not.toContainText('Note 4')
      await input.press('ArrowDown')
      await expect(links.first()).toBeFocused()
      await page.keyboard.press('ArrowDown')
      await expect(links.nth(1)).toBeFocused()
      await page.keyboard.press('ArrowDown')
      await expect(groups.nth(1).getByRole('link').first()).toBeFocused()
      await page.keyboard.press('ArrowUp')
      await expect(links.nth(1)).toBeFocused()
      await search.getByRole('button', {name: 'Show more'}).click()
      await expect(groups).toHaveCount(12)
      await expect(links).toHaveCount(13)
      await input.press('Enter')
    } else {
      await expect(links).toHaveCount(10)
      await expect(search.locator('[data-post-row]').first().locator('p')).toHaveCount(1)
      await search.getByRole('button', {name: 'Show more'}).click()
      await expect(links).toHaveCount(12)
      const paths = await links.evaluateAll(nodes => nodes.map(node => (node as HTMLAnchorElement).pathname))
      expect(new Set(paths).size).toBe(12)
      await choose(page, 'Sort', 'Title')
      await expect(links.first()).toContainText('Note 1')
      await input.fill('"longest piece"')
      await expect(links).toHaveCount(1)
      await expect(links.first()).toHaveAttribute('href', target)
      await links.first().click()
    }
    await expect(page).toHaveURL(/\/notes\/piece-4#reading-queue(:~:text=longest%20piece)?$/)
    await expect(page.locator('.markdown-alert')).toContainText('the longest piece')
  })
}

test('docs choose the strongest section and provide context for ambiguous words', async ({page}) => {
  await page.setViewportSize({width: 375, height: 800})
  await page.goto(mixed + '/docs/')
  const search = page.getByRole('search')
  const input = search.getByRole('searchbox')
  const group = search.getByRole('group', {name: 'Testing'})
  const links = group.getByRole('link')
  const target = '/journal/docs/guides/tools/test#troubleshooting:~:text='
  await input.fill('otherwise cache')
  await expect(links).toHaveCount(3)
  await expectCounts(page, 'Folder', {All: 1, Guides: 1, '参考 100%': 0})
  await expect(links.first()).toHaveAttribute('href', target + 'Otherwise,-the%20short')
  await expect(links.first()).toContainText('Troubleshooting')
  await expect(links.nth(1)).toContainText('Introduction')
  await expect(links.nth(1)).toHaveAttribute(
    'href',
    '/journal/docs/guides/tools/test#:~:text=Review%20the-,cache,-first',
  )
  await expect(links.last()).toContainText('Maintenance')
  await expect(links.last().locator('mark')).toHaveText('cache')
  expect(await search.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  await input.fill('cache trying')
  await expect(links.first()).toHaveAttribute('href', target + 'Clear%20the-,cache,-before%20trying')
  await expect(links.last()).toHaveAttribute(
    'href',
    '/journal/docs/guides/tools/test#maintenance:~:text=Archive%20the-,cache,-after%20each',
  )
  await links.last().click()
  await expect(page).toHaveURL(/\/docs\/guides\/tools\/test#maintenance(:~:text=.*)?$/)
  await expect(page.locator('h2#maintenance')).toBeVisible()
})

test('section and global search request the same versioned Pagefind entry across documents', async ({page}) => {
  // Observe both fetches even when the browser would normally reuse its HTTP cache.
  const entries: string[] = []
  await page.route('**/__slug_search/pagefind-entry.json*', route => {
    entries.push(route.request().url())
    return route.continue()
  })
  await page.goto(mixed + '/notes/')
  const tag = await page.locator('html').getAttribute('data-search-cache-tag')
  expect(tag).toMatch(/^[0-9a-f]{16}$/)
  const url = mixed + '/__slug_search/pagefind-entry.json?ts=' + tag
  await page.getByRole('searchbox').focus()
  await expect.poll(() => entries).toEqual([url])

  await page.goto(mixed + '/docs/')
  await page.getByRole('button', {name: 'Search this site'}).click()
  await expect.poll(() => entries).toEqual([url, url])
})

test('an open search recovers when a deployment replaces its index chunks', async ({page}) => {
  const requests = trackSearchRequests(page)
  await page.goto('/journal/posts/')
  await page.getByRole('button', {name: 'Search this site'}).click()
  const dialog = page.getByRole('dialog')
  await expectPreloadOnly(requests, 'global')

  // Switch only the search assets to another real publication under the same
  // Pages prefix. The old metadata points to a text index that no longer exists.
  const missing: string[] = []
  await page.route('**/__slug_search/**', async route => {
    const url = new URL(route.request().url())
    const response = await route.fetch({url: new URL(url.pathname + url.search, mixed).href})
    if (response.status() === 404) missing.push(url.pathname)
    await route.fulfill({response})
  })
  await dialog.getByRole('searchbox').fill('first steps')
  await expect(dialog.getByRole('status')).toHaveText('13 results')
  expect(missing.some(path => path.endsWith('.pf_index'))).toBe(true)
  await expect(dialog.locator('a[href*="/notes/"]').first()).toBeVisible()
  await expect(dialog.getByRole('searchbox')).toHaveValue('first steps')
  const entries = requests.filter(url => url.includes('/pagefind-entry.json'))
  expect(entries).toHaveLength(2)
  expect(entries[1]).not.toBe(entries[0])
  await dialog.getByRole('searchbox').fill('nonexistentphrase')
  await expect(dialog.getByRole('status')).toHaveText('0 results')
  expect(requests.filter(url => url.includes('/pagefind-entry.json'))).toEqual(entries)
})

for (const extension of ['pf_meta', 'pf_filter']) {
  test(`search refreshes a missing ${extension} chunk and preserves the selected tag`, async ({page}) => {
    const requests = trackSearchRequests(page)
    if (extension === 'pf_filter') {
      // Exercise Pagefind's fallback when a worker cannot be created.
      await page.addInitScript(() => Object.defineProperty(window, 'Worker', {value: undefined}))
    }
    await page.route('**/*.' + extension, route => route.fulfill({status: 404}), {times: 1})
    await page.goto('/journal/posts/')
    await choose(page, 'Tags', 'Daily')
    await page.getByRole('searchbox').fill('evening')
    await expect(page.getByRole('status')).toHaveText('1 result · Daily')
    await expectCounts(page, 'Tags', {All: 1, Daily: 1, Archive: 0})
    expect(requests.filter(url => url.includes('/pagefind-entry.json'))).toHaveLength(2)
  })
}

test('Show more recovers a missing fragment and rebuilds the visible results', async ({page}) => {
  const requests = trackSearchRequests(page)
  await page.goto(mixed + '/notes/')
  await choose(page, 'Sort', 'Oldest first')
  await page.getByRole('searchbox').fill('mountains')
  const rows = page.locator('[data-post-row] h2')
  await expect(rows).toHaveCount(10)
  await page.route('**/*.pf_fragment', route => route.fulfill({status: 404}), {times: 1})
  await page.getByRole('button', {name: 'Show more'}).click()
  await expect(rows).toHaveText(Array.from({length: 12}, (_, i) => 'Note ' + (i + 1)))
  await expectCounts(page, 'Tags', {All: 12, Hiking: 6, Walking: 6})
  expect(requests.filter(url => url.includes('/pagefind-entry.json'))).toHaveLength(2)
})

test('a persistent chunk 404 stops after one refresh and allows a manual retry', async ({page}) => {
  const requests = trackSearchRequests(page)
  await page.route('**/*.pf_index', route => route.fulfill({status: 404}))
  await page.goto(mixed + '/docs/')
  await page.getByRole('searchbox').fill('testing')
  const retry = page.getByRole('button', {name: 'Retry'})
  await expect(retry).toBeVisible()
  expect(requests.filter(url => url.includes('/pagefind-entry.json'))).toHaveLength(2)
  await page.unroute('**/*.pf_index')
  await retry.click()
  await expect(page.getByRole('search').getByRole('group', {name: 'Testing'})).toBeVisible()
})

test('a failed preload stays silent and the first query can recover', async ({page}) => {
  await page.route('**/__slug_search/pagefind.js', route => route.abort(), {times: 1})
  await page.goto('/journal/posts/')
  const input = page.getByRole('searchbox')
  const failed = page.waitForEvent('requestfailed', request => request.url().endsWith('/pagefind.js'))
  await input.focus()
  await failed
  await expect(page.getByRole('button', {name: 'Retry'})).toHaveCount(0)
  await expect(page.locator('[data-post-row]')).toHaveCount(10)
  await input.fill('alert callout')
  await expect(page.locator('[data-post-row] mark')).toHaveText(['alert', 'callout'])
})

test('a failed filter preload is retried on the first search without reloading Pagefind', async ({page}) => {
  const requests = trackSearchRequests(page)
  await page.route('**/__slug_search/filter/*', route => route.abort(), {times: 1})
  await page.goto('/journal/posts/')
  const input = page.getByRole('searchbox')
  const failed = page.waitForEvent('requestfailed', request => request.url().endsWith('.pf_filter'))
  await input.focus()
  const filterUrl = (await failed).url()
  await expect(page.getByRole('button', {name: 'Retry'})).toHaveCount(0)
  await expect(page.locator('[data-post-row]')).toHaveCount(10)
  await input.fill('evening')
  await expect(page.getByRole('status')).toHaveText('1 result')
  await expectCounts(page, 'Tags', {All: 1, Daily: 1, Archive: 0})
  await expectCounts(page, 'Year', {All: 1, 2025: 1, 2026: 0})
  expect(requests.filter(url => url === filterUrl)).toHaveLength(2)
  expect(requests.filter(url => url.includes('/pagefind.js'))).toHaveLength(1)
})

test('a failed search keeps metadata matches readable and can retry the full search', async ({page}) => {
  const moduleUrl = '**/__slug_search/pagefind.js*'
  await page.route(moduleUrl, route => route.abort())
  await page.goto('/journal/posts/')
  const input = page.getByRole('searchbox')
  await input.fill('evening')
  await expect(page.getByRole('status')).toContainText('Search unavailable')
  await expect(page.locator('[data-post-row] h2')).toHaveText('Evening Note')
  await expectCounts(page, 'Tags', {All: 1, Daily: 1, Archive: 0})
  await page.unroute(moduleUrl)
  await page.getByRole('button', {name: 'Retry'}).click()
  await expect(page.getByRole('status')).toHaveText('1 result')
  await input.fill('alert callout')
  await expect(page.locator('[data-post-row] mark')).toHaveText(['alert', 'callout'])
})

test('articles keep their highlighted snippets until the next lookup completes', async ({page}) => {
  await page.setViewportSize({width: 375, height: 820})
  await page.goto('/journal/posts/')
  const input = page.getByRole('searchbox')
  const rows = page.locator('[data-post-row]')
  await input.fill('alert callout')
  await expect(rows.locator('mark')).toHaveText(['alert', 'callout'])
  const before = await rows.locator('p').boundingBox()
  const pending = Promise.withResolvers<void>()
  const request = page.waitForRequest('**/__slug_search/fragment/*')
  await page.route(
    '**/__slug_search/fragment/*',
    async route => {
      await pending.promise
      await route.continue()
    },
    {times: 1},
  )
  await input.fill('later update')
  await request
  await expect(page.getByRole('status')).toHaveText('Searching…')
  await expect(rows.locator('mark')).toHaveText(['alert', 'callout'])
  await page.getByRole('button', {name: 'Tags', exact: true}).click()
  const menu = page.getByRole('menu')
  await expect(menu).toBeVisible()
  await expect(menu.locator('[data-component="CounterLabel"]')).toHaveCount(0)
  pending.resolve()
  await expect(menu.getByRole('menuitemradio', {name: 'Daily (1)'})).toBeEnabled()
  await expect(menu.getByRole('menuitemradio', {name: 'Mermaid (0)'})).toBeDisabled()
  await page.keyboard.press('Escape')
  await expect(rows.locator('h2')).toHaveText('Evening Note')
  await expect(rows.locator('p')).toHaveCount(1)
  expect((await rows.locator('p').boundingBox())?.height).toBe(before?.height)
  await input.clear()
  await expect(rows).toHaveCount(10)
  await expect(rows.locator('mark')).toHaveCount(0)
})

test('the nav dialog searches across sections and opens a paragraph from the keyboard', async ({page}) => {
  const requests = trackSearchRequests(page)
  await page.goto(mixed + '/docs/')
  const button = page.getByRole('button', {name: 'Search this site'})
  const dialog = page.getByRole('dialog', {name: 'Search this site'})
  const input = dialog.getByRole('searchbox')
  const links = dialog.getByRole('link')
  await expect(button).toBeVisible()
  expect(requests).toHaveLength(0)
  await button.click()
  await expect(input).toBeFocused()
  await expectPreloadOnly(requests, 'global')
  await expect(links).toHaveCount(0)
  await input.fill('first steps')
  await expect(dialog.getByRole('status')).toHaveText('13 results')
  expect(requests.some(url => url.endsWith('.pf_filter'))).toBe(false)
  await expect(links).toHaveCount(10)
  await dialog.getByRole('button', {name: 'Show more'}).click()
  await expect(links).toHaveCount(13)
  await expect(links.filter({hasText: 'Setup'})).toHaveAttribute(
    'href',
    '/journal/docs/guides/tools/start#install:~:text=First%20steps',
  )
  await expect(links.filter({hasText: '/notes/'})).toHaveCount(12)
  await input.fill('Sample queue')
  await expect(links).toHaveCount(1)
  await expect(links).toHaveAttribute('href', '/journal/blog/story#:~:text=Sample%20queue')
  await input.press('ArrowDown')
  await expect(links).toBeFocused()
  await links.press('ArrowUp')
  await expect(input).toBeFocused()
  await input.press('Enter')
  await expect(dialog).toHaveCount(0)
  await expect(page.locator('main h1')).toHaveText('First story')
  expect(requests.filter(url => url.endsWith('/pagefind.js'))).toHaveLength(1)
})

test('global search closes with Escape and preserves the underlying search on mobile', async ({page}) => {
  await page.setViewportSize({width: 320, height: 760})
  await page.goto(mixed + '/projects/')
  const button = page.getByRole('button', {name: 'Search this site'})
  const local = page.getByRole('searchbox', {name: 'Search Projects'})
  await local.fill('tools')
  const dialog = page.getByRole('dialog')
  await button.focus()
  await button.press('Control+k')
  const input = dialog.getByRole('searchbox')
  const links = dialog.getByRole('link')
  await expect(input).toBeFocused()
  await input.fill('Café tools')
  await expect(links).toContainText('/projects')
  await input.fill('Behind the scenes')
  await expect(links).toContainText('/projects/story')
  await input.fill('Manual Notes')
  await expect(links).toContainText('/uses')
  expect(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
  await input.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(button).toBeFocused()
  await expect(local).toHaveValue('tools')
  await button.click()
  await expect(input).toHaveValue('')
  await dialog.getByRole('button', {name: 'Close search'}).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.locator('[data-project-row] h2')).toHaveText('Café tools')
})
