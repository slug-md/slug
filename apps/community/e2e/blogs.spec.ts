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
  const errors: string[] = []
  page.on('pageerror', e => errors.push(e.message))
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
    await expect(link).toHaveAttribute('href', /^\/articles\/[0-9a-f-]+\/mapping-river-bends-in-/)
    const path = (await link.getAttribute('href'))!
    await page.goto('/?kind=article&q=' + encodeURIComponent(title))
    await expect(link).toHaveAttribute('href', path)
    await expect(page.getByRole('link', {name: 'Comments on ' + title})).toHaveAttribute('href', path + '#comments')
    await page.getByRole('article').getByRole('link', {name: 'rivers', exact: true}).click()
    await expect(page).toHaveURL(
      url =>
        url.pathname === '/topics/rivers' &&
        url.searchParams.get('kind') === 'article' &&
        url.searchParams.get('q') === title,
    )
    await expect(link).toHaveAttribute('href', path)
    const sourcePage = await page.request.get(path)
    expect(await sourcePage.text()).toContain('a willow that used to stand')
    const outdated = await page.request.get(path.replace(/[^/]+$/, 'before-rename'), {maxRedirects: 0})
    expect(outdated.status()).toBe(308)
    expect(new URL(outdated.headers().location, baseURL).pathname).toBe(path)
    const original = await page.context().browser()!.newPage({javaScriptEnabled: false, baseURL})
    try {
      await original.goto(path)
      await expect(original.getByRole('heading', {name: title})).toBeVisible()
      await expect(original.getByText('Walk upstream', {exact: false})).toBeVisible()
      await expect(original.locator('link[rel=canonical]')).toHaveAttribute('href', canonical)
      await expect(original.getByRole('article').getByRole('link', {name: 'rivers', exact: true})).toHaveAttribute(
        'href',
        '/topics/rivers',
      )
      await expect(original.getByRole('link', {name: /field notes/})).toHaveCount(0)
      await expect(original.getByRole('link', {name: 'Sign in to follow'})).toHaveAttribute(
        'href',
        '/auth/login?community=1&profile=99',
      )
      await expect(original.getByRole('link', {name: 'notes on old bridges'})).toHaveAttribute(
        'href',
        'https://river.example/' + repo + '/posts/bridges',
      )
      expect(JSON.parse(await original.locator('script[type="application/ld+json"]').innerText())).toMatchObject({
        '@type': 'BlogPosting',
        url: canonical,
        headline: title,
      })
      const thread = await original.getByRole('link', {name: 'Open the comment thread'}).getAttribute('href')
      expect(new URL(thread!).searchParams.get('article')).toBe(canonical)
      await original.getByRole('link', {name: 'Measuring the change'}).click()
      await expect(original.locator('#article-measure')).toBeInViewport()
    } finally {
      await original.close()
    }
    await page.request.post('/auth/logout', {headers, data: {}})
    const threadRequest = page.waitForRequest(r => r.url().includes('/api/thread?'))
    await link.click()
    const loaded = new URL((await threadRequest).url())
    expect(loaded.origin).toBe(baseURL)
    expect(loaded.searchParams.get('article')).toBe(canonical)
    await expect(page.getByRole('heading', {name: title})).toBeVisible()
    await expect(page.locator('main')).toHaveCount(1)
    await expect(page.locator('iframe')).toHaveCount(0)
    await page.getByText('On this page', {exact: true}).first().click()
    await page.getByRole('link', {name: 'Start on the outside bank'}).click()
    await expect(page.locator('#article-bank')).toBeInViewport()
    const discussion = page.locator('#comments')
    await expect(discussion).toContainText('I took the same route last spring.')
    await expect(page).toHaveTitle(title + ' · Slug Community')
    await expect(page.locator('h1')).toHaveCount(1)
    await expect(discussion.getByRole('heading', {level: 2, name: '1 comment'})).toBeVisible()
    await expect(discussion.getByRole('link', {name: 'Open the comment thread'})).toHaveCount(0)
    await discussion.getByRole('link', {name: /sign in with github/i}).click()
    await expect(page).toHaveURL(baseURL + path + '#comments')
    await expect(page.getByRole('button', {name: /follow @river/i})).toHaveCount(0)
    const bookmarks = '/api/bookmarks?q=' + encodeURIComponent(title)
    const saved = page.getByRole('button', {name: 'Remove bookmark for ' + title})
    await page.getByRole('button', {name: 'Save ' + title}).click()
    await expect(saved).toBeEnabled()
    expect(await (await page.request.get(bookmarks)).json()).toMatchObject({items: [{kind: 'article', title}]})
    const vote = discussion.getByRole('button', {name: 'Upvote (0)'}).first()
    await vote.click()
    await expect(discussion.getByRole('button', {name: 'Upvote (1)'})).toHaveAttribute('aria-pressed', 'true')
    await discussion.getByRole('button', {name: 'Add reaction'}).first().click()
    await page.getByRole('menuitemcheckbox', {name: /Heart/}).click()
    await expect(discussion.getByRole('button', {name: 'Heart (1)'})).toBeVisible()
    await discussion.getByRole('button', {name: 'Write a reply'}).click()
    await discussion.getByRole('textbox', {name: 'Write a reply'}).fill('Keep the old map!')
    await discussion.getByRole('button', {name: 'Reply', exact: true}).click()
    await expect(discussion.getByText('Keep the old map!')).toBeVisible()
    await discussion.getByRole('textbox', {name: 'Write a comment'}).fill('A new **observation**.')
    await expect(discussion.getByRole('button', {name: 'Sign out'})).toHaveCount(0)
    await discussion.getByRole('tab', {name: 'Preview'}).click()
    await expect(discussion.getByRole('tabpanel', {name: 'Preview'})).toContainText('A new observation.')
    await discussion.getByRole('tab', {name: 'Write', exact: true}).click()
    await discussion.getByRole('button', {name: 'Comment', exact: true}).click()
    await expect(discussion.locator('strong').filter({hasText: 'observation'})).toBeVisible()
    await page.reload()
    await expect(saved).toBeEnabled()
    await expect(discussion.getByText('Keep the old map!')).toBeVisible()
    await expect(discussion.getByText('A new observation.')).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(340)
    // Community and the standalone thread use different bundlers and CSPs.
    // Exercise both optional renderers and a deferred glyph on the reader.
    await page.route(
      '**/api/thread?*',
      async route => {
        const response = await route.fetch()
        const json = await response.json()
        json.thread.comments.nodes[0].bodyHTML =
          '<math-renderer>$\\mathfrak{X}$</math-renderer><pre lang="mermaid"><code>flowchart LR\nA --&gt; B</code></pre>'
        await route.fulfill({json})
      },
      {times: 1},
    )
    await page.reload()
    await discussion.locator('article').first().scrollIntoViewIfNeeded()
    await expect(discussion.locator('mjx-container svg path[data-c="1D51B"]')).toHaveCount(1)
    await expect(discussion.locator('.mermaid-diagram-light svg, .mermaid-diagram-dark svg')).toHaveCount(2)
    await expect(page).toHaveTitle(title + ' · Slug Community')
    await page.route('**/api/thread?*', route => route.fulfill({status: 503, json: {error: 'Offline'}}))
    await page.reload()
    await expect(discussion.getByRole('alert')).toBeVisible()
    await expect(page.getByRole('heading', {name: title})).toBeVisible()
    await page.goto('/articles?q=' + encodeURIComponent('Old bridges in ' + repo))
    await page.getByRole('link', {name: 'Old bridges in ' + repo, exact: true}).click()
    // The listing already contains the same title in an h2. Wait for the article itself.
    await expect(page.getByRole('heading', {level: 1, name: 'Old bridges in ' + repo})).toBeVisible()
    await expect(discussion).toHaveCount(0)
    await page.goto('/blogs')
    page.once('dialog', d => d.accept())
    await source.getByRole('button', {name: /Disconnect/}).click()
    await expect(page.getByText('Blog disconnected.', {exact: true})).toBeVisible()
    await expect(source).toHaveCount(0)
    await page.goto('/?kind=article&q=' + encodeURIComponent(title))
    await expect(link).toHaveCount(0)
    const filtered = await page.request.get('/api/feed?topic=rivers&kind=article&q=' + encodeURIComponent(title))
    expect(await filtered.json()).toMatchObject({items: []})
    expect(await (await page.request.get(bookmarks)).json()).toMatchObject({items: []})
    expect((await page.request.get(path)).status()).toBe(404)
    expect(errors).toEqual([])
  } finally {
    await cleanup()
  }
})
