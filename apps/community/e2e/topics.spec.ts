import {expect, test} from '@playwright/test'

test.describe('public topic discovery', () => {
  test.use({javaScriptEnabled: false})

  test('searches topics and opens posts and active authors without JavaScript', async ({page, request, baseURL}) => {
    expect((await request.get('/api/following/topics')).status()).toBe(401)
    const write = await request.post('/api/following/topics', {
      data: {topic: 'pagination', following: true},
      headers: {Origin: baseURL!},
    })
    expect(write.status()).toBe(401)
    await page.goto('/')
    await page.getByRole('banner').getByRole('link', {name: 'Topics', exact: true}).click()
    await expect(page).toHaveURL(/\/topics$/)
    const search = page.getByRole('searchbox', {name: 'Search topics'})
    await search.fill('pagin')
    await search.press('Enter')
    await expect(page).toHaveURL(url => url.pathname === '/topics' && url.searchParams.get('q') === 'pagin')
    const result = page.getByRole('main').getByRole('listitem').filter({hasText: '#pagination'})
    await expect(result).toContainText(/21 posts/)
    await expect(result.locator('time')).toHaveAttribute('datetime', /2020-/)
    await expect(page.getByRole('link', {name: '#tools', exact: true})).toHaveCount(0)
    await result.getByRole('link', {name: '#pagination', exact: true}).click()
    await expect(page).toHaveURL(/\/topics\/pagination$/)
    await expect(page.getByRole('heading', {name: '#pagination', exact: true})).toBeVisible()
    await expect(page.getByRole('article')).toHaveCount(20)
    const sidebar = page.getByRole('complementary')
    await expect(sidebar.getByRole('heading', {name: 'Active authors'})).toBeVisible()
    await sidebar.getByRole('link', {name: 'fernstack'}).click()
    await expect(page).toHaveURL(/\/users\/109\/fernstack$/)
  })
})

test('returns from sign-in to a new discussion with the current topic selected', async ({page}) => {
  await page.goto('/topics/tools')
  await page.getByRole('link', {name: 'New post'}).click()
  await expect(page).toHaveURL(/\/new\?topic=tools$/)
  const topic = page.getByLabel('Topic (optional)')
  await expect(topic).toHaveValue('tools')
  await topic.fill('writing')
  await expect(topic).toHaveValue('writing')
})

test('follows a topic, finds its posts in Following and unfollows privately', async ({page, browserName, baseURL}) => {
  // The local account is shared across engines and the separate author follow tests.
  const {topic, title} = {
    chromium: {topic: 'help', title: 'Moving my blog without breaking old links'},
    firefox: {topic: 'design', title: 'Which fonts do you like for code alongside prose?'},
    webkit: {topic: 'show-and-tell', title: 'I made a bookshelf out of CSS and plain text'},
  }[browserName]
  const endpoint = '/api/following/topics'
  const cleanup = () =>
    page.request.post(endpoint, {
      data: {topic, following: false},
      headers: {Origin: baseURL!},
      failOnStatusCode: true,
    })
  await page.request.get('/auth/login?community=1', {failOnStatusCode: true})
  const crossOrigin = await page.request.post(endpoint, {
    data: {topic, following: true},
    headers: {Origin: 'https://unrelated.example'},
  })
  expect(crossOrigin.status()).toBe(403)
  const follow = page.getByRole('button', {name: 'Follow #' + topic, exact: true})
  const unfollow = page.getByRole('button', {name: 'Unfollow #' + topic, exact: true})
  const post = page.getByRole('link', {name: title, exact: true})
  await cleanup()
  try {
    await page.goto('/following?topic=' + topic)
    await expect(post).toHaveCount(0)
    await page.goto('/topics/' + topic)
    await follow.click()
    await expect(unfollow).toBeEnabled()
    await page.goto('/topics?q=' + topic)
    expect(await page.pageErrors()).toEqual([])
    await expect(unfollow).toBeEnabled()
    await page.goto('/following?topic=' + topic)
    await expect(post).toBeVisible()
    await expect(page.getByRole('article')).toHaveCount(1)
    await page.getByRole('link', {name: 'Manage topics'}).click()
    await expect(page).toHaveURL(/\/following\/topics$/)
    await expect(page.locator('meta[name=robots]')).toHaveAttribute('content', /noindex/)
    await page.setViewportSize({width: 320, height: 640})
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
    await unfollow.click()
    await expect(unfollow).toHaveCount(0)
    await page.goto('/following?topic=' + topic)
    await expect(post).toHaveCount(0)
    await page.goto('/topics/' + topic)
    await expect(follow).toBeEnabled()
    await expect(post).toBeVisible()
  } finally {
    await cleanup()
  }
})
