import {expect, test} from '@playwright/test'

test('only the signed-in account can manage its verified blogs', async ({page, request, baseURL}) => {
  expect((await request.get('/api/blogs')).status()).toBe(401)
  expect((await request.get('/auth/pages?owner=river&repo=journal')).status()).toBe(404)
  const data = {action: 'connect', repo: 'journal'}
  expect((await request.post('/api/blogs', {data, headers: {Origin: baseURL!}})).status()).toBe(401)
  await page.request.get('/auth/login?community=1')
  expect((await page.request.post('/api/blogs', {data, headers: {Origin: 'https://unrelated.example'}})).status()).toBe(
    403,
  )
  expect(
    (await page.request.post('/api/blogs', {data: {...data, owner: 'ivyink'}, headers: {Origin: baseURL!}})).status(),
  ).toBe(400)
  await page.goto('/users/101/ivyink')
  await expect(page.getByRole('link', {name: 'Manage blogs'})).toHaveCount(0)
})

test('connects a Pages blog, syncs and disconnects it without changing the original article or thread', async ({
  page,
  browserName,
  baseURL,
}) => {
  // Different repositories isolate writes on the demo account shared by all engines.
  const repo = {chromium: 'journal', firefox: 'maps', webkit: 'notes'}[browserName]
  const title = 'Mapping river bends in ' + repo
  const canonical = 'https://river.example/' + repo + '/posts/100%25'
  const headers = {Origin: baseURL!}
  await page.request.get('/auth/login?community=1')
  async function cleanup() {
    const {blogs} = await (await page.request.get('/api/blogs')).json()
    const match = blogs.find((item: {repo: string}) => item.repo === repo)
    if (match)
      await page.request.post('/api/blogs', {
        headers,
        data: {action: 'disconnect', repoId: match.repoId},
        failOnStatusCode: true,
      })
  }
  await cleanup()
  try {
    await page.setViewportSize({width: 340, height: 760})
    await page.goto('/users/99/river')
    await page.getByRole('link', {name: 'Manage blogs'}).click()
    await expect(page).toHaveURL(/\/blogs$/)
    const input = page.getByLabel('GitHub repository')
    const connect = page.getByRole('button', {name: 'Connect blog'})
    await input.fill('not-installed')
    await connect.click()
    await expect(page.getByRole('main').getByRole('alert')).toContainText('GitHub App')
    await expect(input).toHaveValue('not-installed')
    await input.fill(repo)
    await connect.click()
    await expect(page.getByText('Blog connected.', {exact: true})).toBeVisible()
    const source = page.getByRole('region', {name: repo, exact: true})
    await expect(source).toContainText('2 articles')
    await source.getByRole('button', {name: /Sync now/}).click()
    await expect(page.getByText('Blog synced.', {exact: true})).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(340)
    await page.getByRole('link', {name: 'Back to profile'}).click()
    const link = page.getByRole('link', {name: title, exact: true})
    await expect(link).toHaveAttribute('href', canonical)
    await page.goto('/?kind=article&q=' + encodeURIComponent(title))
    await expect(link).toHaveAttribute('href', canonical)
    const thread = await page.getByRole('link', {name: 'Comments on ' + title}).getAttribute('href')
    expect(new URL(thread!).searchParams.get('article')).toBe(canonical)
    await page.goto('/blogs')
    page.once('dialog', d => d.accept())
    await source.getByRole('button', {name: /Disconnect/}).click()
    await expect(page.getByText('Blog disconnected.', {exact: true})).toBeVisible()
    await expect(source).toHaveCount(0)
    await page.goto('/?kind=article&q=' + encodeURIComponent(title))
    await expect(link).toHaveCount(0)
  } finally {
    await cleanup()
  }
})
