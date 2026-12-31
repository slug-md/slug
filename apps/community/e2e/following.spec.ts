import {expect, test} from '@playwright/test'

test('requires a first-party session for follows and returns to Following after sign-in', async ({
  page,
  request,
  baseURL,
}) => {
  const data = {authorId: 101, following: true}
  expect((await request.get('/api/following')).status()).toBe(401)
  expect((await request.get('/api/feed?scope=following')).status()).toBe(401)
  expect((await request.post('/api/following', {data, headers: {Origin: baseURL!}})).status()).toBe(401)
  await page.goto('/following')
  await expect(page.locator('meta[name=robots]')).toHaveAttribute('content', /noindex/)
  await expect(page.getByRole('article')).toHaveCount(0)
  await page.getByRole('banner').getByRole('link', {name: 'Demo sign in'}).click()
  await expect(page).toHaveURL(/\/following$/)
  await expect(page.getByRole('link', {name: 'Manage authors'})).toBeVisible()
  await expect(page.getByRole('navigation', {name: 'Feeds'}).getByRole('link', {name: 'Following'})).toHaveAttribute(
    'aria-current',
    'page',
  )
  const crossOrigin = await page.request.post('/api/following', {data, headers: {Origin: 'https://unrelated.example'}})
  expect(crossOrigin.status()).toBe(403)
  await page.goto('/users/99/river')
  await expect(page.getByRole('button', {name: /follow @river/i})).toHaveCount(0)
})

test('follows a profile, filters its server-rendered posts and unfollows from the private list', async ({
  page,
  browser,
  browserName,
  baseURL,
}) => {
  // All engines share one demo account. Each writes a distinct follow and searches only for its author.
  const {authorId, login, topic, count} = {
    chromium: {authorId: 101, login: 'ivyink', topic: 'tools', count: 2},
    firefox: {authorId: 102, login: 'hexmoss', topic: 'markdown', count: 1},
    webkit: {authorId: 109, login: 'fernstack', topic: 'pagination', count: 20},
  }[browserName]
  const profile = '/users/' + authorId + '/' + login
  const error = page.getByRole('main').getByRole('alert')
  const follow = page.getByRole('button', {name: 'Follow @' + login, exact: true})
  const unfollow = page.getByRole('button', {name: 'Unfollow @' + login, exact: true})
  const cleanup = () =>
    page.request.post('/api/following', {
      data: {authorId, following: false},
      headers: {Origin: baseURL!},
      failOnStatusCode: true,
    })
  await page.goto(profile)
  await page.getByRole('link', {name: /Sign in to follow/}).click()
  await expect(page).toHaveURL(baseURL + profile)
  await cleanup()
  try {
    await page.reload()
    expect(await page.pageErrors()).toEqual([])
    await expect(follow).toBeEnabled()
    await page.route('**/api/following', route => route.fulfill({status: 503, json: {error: 'Try again later.'}}), {
      times: 1,
    })
    await follow.click()
    await expect(error).toHaveText('Try again later.')
    await expect(page.getByText('0 followers', {exact: true})).toBeVisible()
    await follow.click()
    await expect(unfollow).toBeEnabled()
    await expect(page.getByText('1 follower', {exact: true})).toBeVisible()
    await expect(error).toHaveCount(0)
    await page.getByRole('banner').getByRole('link', {name: 'Following', exact: true}).click()
    await expect(page).toHaveURL(/\/following$/)
    const search = page.getByRole('searchbox')
    await search.fill(login)
    await search.press('Enter')
    await expect(page).toHaveURL(url => url.pathname === '/following' && url.searchParams.get('q') === login)
    const reader = await browser.newPage({javaScriptEnabled: false, storageState: await page.context().storageState()})
    try {
      const response = await reader.goto(page.url())
      expect(response?.headers()['cache-control']).toContain('private')
      await expect(reader.locator('meta[name=robots]')).toHaveAttribute('content', /noindex/)
      await expect(reader.getByRole('article')).toHaveCount(count)
      if (login === 'ivyink') {
        await expect(reader.getByRole('link', {name: 'A post on my blog', exact: true})).toBeVisible()
        await expect(reader.getByRole('link', {name: /smallest tool/})).toBeVisible()
        await reader.getByRole('link', {name: 'Articles', exact: true}).click()
        await expect(reader).toHaveURL(
          url => url.pathname === '/following' && url.searchParams.get('kind') === 'article',
        )
        await expect(reader.getByRole('article')).toHaveCount(1)
      }
      if (login === 'fernstack') {
        await reader.getByRole('link', {name: 'Older posts'}).click()
        await expect(reader).toHaveURL(url => url.pathname === '/following' && url.searchParams.get('q') === login)
        await expect(reader.getByRole('link', {name: 'Archive post 21'})).toBeVisible()
      }
    } finally {
      await reader.close()
    }
    const discussions = page.getByRole('link', {name: 'Discussions', exact: true})
    await discussions.click()
    // The previous feed also has the topic link, but without the discussion filter.
    await expect(discussions).toHaveAttribute('aria-current', 'page')
    const discussion = page.getByRole('article').first()
    await discussion.getByRole('link', {name: topic, exact: true}).click()
    await expect(page).toHaveURL(
      url =>
        url.pathname === '/following' &&
        url.searchParams.get('q') === login &&
        url.searchParams.get('kind') === 'discussion' &&
        url.searchParams.get('topic') === topic,
    )
    await discussion.getByRole('heading').getByRole('link').click()
    await expect(unfollow).toBeEnabled()
    await page.getByRole('banner').getByRole('link', {name: 'Following', exact: true}).click()
    await page.getByRole('link', {name: 'Manage authors'}).click()
    await expect(page).toHaveURL(/\/following\/authors$/)
    await expect(page.locator('meta[name=robots]')).toHaveAttribute('content', /noindex/)
    await page.setViewportSize({width: 320, height: 640})
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
    await unfollow.click()
    await expect(unfollow).toHaveCount(0)
    await page.goto('/following?q=' + login)
    await expect(page.getByRole('article')).toHaveCount(0)
    await page.goto(profile)
    await expect(follow).toBeEnabled()
    await expect(page.getByText('0 followers', {exact: true})).toBeVisible()
  } finally {
    await cleanup()
  }
})
