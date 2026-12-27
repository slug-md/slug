import {expect, test} from '@playwright/test'
import {ports} from '../../../scripts/worktree-ports'

const sectionsOrigin = `http://127.0.0.1:${ports.sectionsTest}`
const base = `${sectionsOrigin}/journal/docs`

test('tree navigation follows folder routes under the Pages prefix', async ({page}) => {
  await page.goto(base + '/guides')
  await expect(page).toHaveURL(base + '/guides/')
  await expect(page.locator('main')).toContainText('Choose a topic.')
  await page.getByRole('main').getByRole('link', {name: 'Tools', exact: true}).click()
  await expect(page.locator('main h1')).toHaveText('Tools')
  await page.locator('main a[rel="next"]').click()
  await expect(page).toHaveURL(base + '/guides/tools/start')
  await page.reload()
  const trail = page.getByRole('navigation', {name: 'Breadcrumbs'})
  await expect(trail.getByRole('link')).toHaveText(['Manual', 'Guides', 'Tools'])
  await expect(trail.locator('[aria-current="page"]')).toHaveText('Setup')
  await expect(page.getByRole('navigation', {name: 'Manual'}).locator('[aria-current="page"]')).toHaveText('Setup')
  await expect(page.locator('[data-post-toc]')).toContainText('Install')
  await page.locator('main a[rel="next"]').click()
  await expect(page.locator('main h1')).toHaveText('Testing')
  await expect(page.locator('main a[rel="prev"]')).toContainText('Setup')
  expect((await page.goto(base + '/guides/tools/missing'))?.status()).toBe(404)
})

test.describe('mobile tree without JavaScript', () => {
  test.use({javaScriptEnabled: false, viewport: {width: 375, height: 740}})
  test('expands the current path and follows sibling links', async ({page}) => {
    await page.goto(base + '/guides/tools/start')
    await page.getByText('Contents', {exact: true}).click()
    const menu = page.getByRole('navigation', {name: 'Manual'})
    await menu.getByRole('link', {name: 'Testing'}).click()
    await expect(page.locator('main h1')).toHaveText('Testing')
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
  })
})

test('loads only the section index on demand and follows a body match under a project prefix', async ({page}) => {
  const requests: string[] = []
  page.on('request', request => {
    if (request.url().includes('__slug_search')) requests.push(request.url())
  })
  await page.goto(base + '/')
  const search = page.getByRole('searchbox', {name: 'Search Manual'})
  await expect(search).toBeVisible()
  expect(requests).toHaveLength(0)
  await search.fill('first steps')
  const results = page.getByRole('search')
  await expect(results.getByRole('link')).toHaveCount(1)
  await expect(results.getByRole('link')).toHaveAttribute('href', '/journal/docs/guides/tools/start')
  await search.fill('octo blogger')
  await expect(results.getByRole('status')).toHaveText('0 results')
  await search.fill('testing')
  await expect(results.getByRole('link')).toContainText('Testing')
  expect(requests).toEqual([`${sectionsOrigin}/journal/__slug_search/docs/index.json`])
  await search.press('Enter')
  await expect(page.locator('main h1')).toHaveText('Testing')
  await expect(search).toHaveValue('')
})

test('docs-only starter highlights the deepest tab and canonicalizes nested indexes at the root', async ({page}) => {
  const root = `http://127.0.0.1:${ports.docsTest}`
  await page.goto(root + '/docs/reference?preview=1')
  await expect(page).toHaveURL(root + '/docs/reference/?preview=1')
  const reference = page.locator('[data-nav-tab="docs/reference"]')
  await expect(reference).toHaveAttribute('aria-current', 'page')
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', 'https://octo.github.io/docs/reference/')
  await page.getByRole('main').getByRole('link', {name: 'Folder options', exact: true}).click()
  await expect(reference).toHaveAttribute('aria-current', 'location')
  await expect(page.locator('[data-nav-tab="docs"]')).not.toHaveAttribute('aria-current')
  await page.reload()
  await expect(page.locator('main h1')).toHaveText('Folder options')
  await expect(page.locator('[data-post-row]')).toHaveCount(0)
  await page.setViewportSize({width: 360, height: 740})
  const input = page.getByRole('searchbox')
  await input.fill('first guide')
  await page.getByRole('search').getByRole('link').first().click()
  await expect(page.locator('main h1')).toHaveText('Write your first guide')
  await expect(page.locator('[data-nav-tab="docs"]')).toHaveAttribute('aria-current', 'location')
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360)
})

test('search keeps literal percent escapes distinct in deep Unicode paths', async ({page}) => {
  await page.setViewportSize({width: 375, height: 740})
  await page.goto(base + '/')
  await page.getByRole('searchbox').fill('查找示例')
  const result = page.getByRole('search').getByRole('link')
  await expect(result).toHaveAttribute('href', '/journal/docs/%E5%8F%82%E8%80%83%20100%25/%2541')
  await result.click()
  await expect(page.locator('main h1')).toContainText('发布之前')
  await page.reload()
  await expect(page.locator('main h1')).toContainText('发布之前')
  await page.getByText('Contents', {exact: true}).click()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
  await page.getByRole('navigation', {name: 'Manual'}).getByRole('link', {name: 'Letter A'}).click()
  await expect(page.locator('main h1')).toHaveText('Letter A')
})

for (const [failure, response] of [
  ['missing', {status: 404}],
  ['malformed', {json: [{title: 'Setup', text: 'First steps', href: '/docs/bad%'}]}],
] as const) {
  test(`search can recover from a ${failure} index without losing the folder listing`, async ({page}) => {
    await page.route('**/__slug_search/**', route => route.fulfill(response), {times: 1})
    await page.goto(base + '/')
    await page.getByRole('searchbox').fill('Setup')
    await expect(page.getByRole('search')).toContainText('Search unavailable')
    await expect(page.getByRole('main').getByRole('link', {name: 'Guides', exact: true})).toBeVisible()
    await page.getByRole('button', {name: 'Retry'}).click()
    await expect(page.getByRole('search').getByRole('link')).toContainText('Setup')
  })
}
