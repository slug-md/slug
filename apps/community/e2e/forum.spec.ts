import {expect, test} from '@playwright/test'
import {expectHydration} from '../../../scripts/expect-hydration'

const demoPost = 'ac120f3e-43ca-446d-964c-000000000001'
const demoTitle = 'What’s the smallest tool you’ve built for your blog?'

test('hydrates the original preview button and renders a draft', {tag: '@smoke'}, async ({page}) => {
  await page.request.get('/auth/login?community=1', {failOnStatusCode: true})
  const preview = page.getByRole('button', {name: 'Preview'})
  await expectHydration(page, '/new', preview)
  await page.getByRole('textbox', {name: 'Post *', exact: true}).fill('**Draft**')
  await preview.click()
  await expect(page.locator('.markdown-body strong')).toHaveText('Draft')
})

test('restores metadata on Back and falls back to HTML on version skew', {tag: '@smoke'}, async ({page}) => {
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('data-solid-ready', 'true')
  const documents: string[] = []
  page.on('request', request => {
    if (request.resourceType() === 'document') documents.push(request.url())
  })
  const link = page.getByRole('link', {name: demoTitle})
  await link.click()
  await expect(page.getByRole('heading', {name: demoTitle})).toBeVisible()
  await expect(page.locator('main')).toBeFocused()
  await expect(page.locator('head link[rel=canonical]')).toHaveAttribute('href', page.url())
  await expect(page.locator('script[type="application/ld+json"]')).toHaveCount(1)
  await page.goBack()
  await expect(page.getByRole('heading', {name: 'Latest posts'})).toBeVisible()
  await expect(page.locator('script[type="application/ld+json"]')).toHaveCount(0)
  expect(documents).toEqual([])
  await page.route('**/articles', route => {
    if (route.request().resourceType() === 'document') return route.continue()
    return route.fulfill({json: {version: 'other', page: {}}})
  })
  const fallback = page.waitForRequest(
    r => r.resourceType() === 'document' && new URL(r.url()).pathname === '/articles',
  )
  await page.getByRole('link', {name: 'Articles', exact: true}).click()
  await fallback
  await expect(page).toHaveURL(/\/articles$/)
  await expect(page.getByRole('link', {name: 'A post on my blog', exact: true})).toBeVisible()
  await expect(link).toHaveCount(0)
  expect(documents).toEqual([page.url()])
})

test('browses signed out and combines filters with a shareable search', async ({page}) => {
  await page.goto('/')
  await page.getByRole('link', {name: 'Articles', exact: true}).click()
  await expect(page.getByRole('link', {name: 'A post on my blog', exact: true})).toBeVisible()
  await expect(page.getByRole('link', {name: demoTitle})).toHaveCount(0)
  await page.getByRole('link', {name: 'Discussions', exact: true}).click()
  await expect(page).toHaveURL(url => url.searchParams.get('kind') === 'discussion')
  await page.getByRole('navigation', {name: 'Popular topics'}).getByRole('link', {name: /tools/}).click()
  await expect(page.getByRole('heading', {name: '#tools'})).toBeVisible()
  const search = page.getByRole('searchbox')
  await search.fill('smallest')
  await search.press('Enter')
  await expect(page).toHaveURL(
    url =>
      url.pathname === '/topics/tools' &&
      url.searchParams.get('kind') === 'discussion' &&
      url.searchParams.get('q') === 'smallest',
  )
  await expect(page.getByRole('article')).toHaveCount(1)
  await page.getByRole('link', {name: '4 comments'}).click()
  await expect(page.getByRole('heading', {name: '4 comments'})).toBeInViewport()
  await expect(page.getByRole('heading', {name: '4 comments'})).toBeFocused()
  await expect(page.getByText('to join the conversation.', {exact: false})).toBeVisible()
  await expect(page.getByRole('textbox')).toHaveCount(0)
  await expect(page.getByRole('button', {name: 'Comment options'})).toHaveCount(0)
  await page.getByRole('main').getByRole('link', {name: 'Demo sign in'}).click()
  await expect(page.getByRole('heading', {name: /smallest tool/})).toBeVisible()
  await expect(page.getByRole('textbox', {name: 'Add a comment'})).toBeVisible()
})

test('publishes Markdown, comments, upvotes and reactions, then locks, signs out and deletes', async ({page}) => {
  const errors: string[] = []
  page.on('pageerror', e => errors.push(e.message))
  page.on('console', message => {
    if (message.type() === 'error' && /hydrat|solid error/i.test(message.text())) errors.push(message.text())
  })
  const title = 'My first draft ' + crypto.randomUUID()
  await page.goto('/')
  await page.getByRole('link', {name: 'New post'}).click()
  await page.getByLabel('Title *').fill(title)
  await page.getByLabel('Topic (optional)').fill('Writing')
  const body = page.getByRole('textbox', {name: 'Post *', exact: true})
  await body.fill('**First paragraph**\n\n<script>document.title="oops"</script>\n\n[unsafe](javascript:alert(1))')
  await page.getByRole('button', {name: 'Preview'}).click()
  await expect(page.locator('.markdown-body strong')).toHaveText('First paragraph')
  await expect(page.locator('.markdown-body script, .markdown-body [href^="javascript:"]')).toHaveCount(0)
  await page.getByRole('button', {name: 'Publish post'}).click()
  await expect(page.getByRole('heading', {name: title})).toBeVisible()
  await expect(page.getByRole('link', {name: 'writing', exact: true})).toBeVisible()
  await expect(page).toHaveURL(/\/discussions\/[a-f0-9-]{36}\/my-first-draft-/)
  await expect(page.locator('.markdown-body script, .markdown-body [href^="javascript:"]')).toHaveCount(0)
  const url = page.url()
  const post = page.getByRole('article').filter({has: page.getByRole('heading', {name: title})})
  await post.getByRole('button', {name: 'Upvote (0)'}).click()
  await expect(post.getByRole('button', {name: 'Upvote (1)'})).toHaveAttribute('aria-pressed', 'true')
  await post.getByRole('button', {name: 'Add reaction'}).click()
  await page.getByRole('menuitemcheckbox', {name: 'Heart'}).click()
  await expect(post.getByRole('button', {name: 'Heart (1)'})).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('textbox', {name: 'Add a comment'}).fill('A *thoughtful* reply.')
  await page.getByRole('button', {name: 'Comment', exact: true}).click()
  await expect(page.locator('.markdown-body em')).toHaveText('thoughtful')
  const comment = page.getByRole('article').filter({hasText: 'thoughtful'})
  await comment.getByRole('button', {name: 'Upvote (0)'}).click()
  await expect(comment.getByRole('button', {name: 'Upvote (1)'})).toHaveAttribute('aria-pressed', 'true')
  await comment.getByRole('button', {name: 'Add reaction'}).click()
  await page.getByRole('menuitemcheckbox', {name: 'Rocket'}).click()
  await expect(comment.getByRole('button', {name: 'Rocket (1)'})).toBeEnabled()
  await page.reload()
  await expect(page.getByRole('heading', {name: '1 comment'})).toBeVisible()
  await expect(post.getByRole('button', {name: 'Upvote (1)'})).toHaveAttribute('aria-pressed', 'true')
  await expect(comment.getByRole('button', {name: 'Rocket (1)'})).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', {name: 'Lock discussion', exact: true}).click()
  await expect(page.getByText('This discussion is locked.')).toBeVisible()
  await expect(post.getByRole('button', {name: 'Upvote (1)'})).toBeDisabled()
  await expect(comment.getByRole('button', {name: 'Rocket (1)'})).toBeDisabled()
  await expect(comment.getByRole('button', {name: 'Comment options'})).toBeEnabled()
  await page.getByRole('button', {name: 'Sign out'}).click()
  await expect(page.getByRole('link', {name: 'Demo sign in'})).toBeVisible()
  await expect(page.getByRole('button', {name: /Delete|Unlock|Comment options/})).toHaveCount(0)
  await page.getByRole('link', {name: 'Demo sign in'}).click()
  await page.getByRole('button', {name: 'Unlock discussion'}).click()
  await expect(page.getByRole('textbox', {name: 'Add a comment'})).toBeVisible()
  page.on('dialog', dialog => dialog.accept())
  await comment.getByRole('button', {name: 'Comment options'}).click()
  await page.getByRole('menuitem', {name: 'Delete comment'}).click()
  await expect(page.getByRole('heading', {name: '0 comments'})).toBeVisible()
  await page.getByRole('button', {name: 'Delete post'}).click()
  await expect(page.getByRole('heading', {name: 'Latest posts'})).toBeVisible()
  // Wait for hydration before starting another navigation in the same tab.
  await expect(page.getByRole('button', {name: 'Sign out'})).toBeEnabled()
  expect((await page.goto(url))?.status()).toBe(404)
  await expect(page.getByRole('main').getByRole('alert')).toHaveText('Discussion not found.')
  expect(errors).toEqual([])
})

test('keeps mobile drafts on failed submissions', async ({page}) => {
  await page.setViewportSize({width: 360, height: 740})
  await page.emulateMedia({colorScheme: 'dark'})
  await page.goto('/')
  await page.getByRole('link', {name: 'New post'}).click()
  await page.getByLabel('Title *').fill('A title')
  const body = page.getByRole('textbox', {name: 'Post *', exact: true})
  await body.fill('Keep this **draft**.')
  await page.route('**/api/posts', route => route.fulfill({status: 503, json: {error: 'Try again later.'}}))
  await page.getByRole('button', {name: 'Publish post'}).click()
  await expect(page.getByRole('main').getByRole('alert')).toHaveText('Try again later.')
  await expect(body).toHaveValue('Keep this **draft**.')
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360)
})

test.describe('server-rendered pages', () => {
  test.use({javaScriptEnabled: false})

  test('renders both sources and follows native discussion links to complete, indexable HTML', async ({page}) => {
    await page.goto('/')
    const article = page.getByRole('article').filter({hasText: 'A post on my blog'})
    await expect(article.getByRole('link', {name: 'A post on my blog', exact: true})).toHaveAttribute(
      'href',
      'https://blog.example/journal/posts/100%25',
    )
    await expect(article.getByText('blog.example')).toBeVisible()
    await expect(article.getByRole('link', {name: /upvote|react/i})).toHaveCount(0)
    await expect(article.getByRole('button')).toHaveCount(0)
    const discussion = page.getByRole('link', {name: demoTitle})
    await expect(discussion).toHaveAttribute('href', new RegExp('^/discussions/' + demoPost + '/.+smallest-tool'))
    await discussion.click()
    await expect(page.getByRole('heading', {name: demoTitle})).toBeVisible()
    const post = page.getByRole('article').filter({hasText: demoTitle})
    await expect(post.getByRole('link', {name: 'Sign in to upvote (2)'})).toHaveAttribute(
      'href',
      '/auth/login?community=1&post=' + demoPost,
    )
    await expect(post.getByRole('link', {name: 'Sign in to react with Heart (7)'})).toBeVisible()
    await expect(page.getByText(/Mine picks a random unfinished draft/)).toBeVisible()
    await expect(page.locator('code')).toHaveText('git log --oneline --since=friday')
    await expect(page).toHaveTitle(/smallest tool/)
    await expect(page.locator('head link[rel=canonical]')).toHaveAttribute('href', page.url())
    await expect(page.locator('head meta[name=description]')).toHaveAttribute('content', /unfinished draft/)
    await expect(page.locator('head meta[property="og:title"]')).toHaveAttribute('content', /smallest tool/)
    await expect(page.locator('head meta[property="og:url"]')).toHaveAttribute('content', page.url())
    const json = await page.locator('script[type="application/ld+json"]').textContent()
    expect(JSON.parse(json ?? '')).toMatchObject({
      '@type': 'DiscussionForumPosting',
      headline: demoTitle,
      url: page.url(),
      author: {'@type': 'Person', name: 'ivyink'},
      commentCount: 4,
      comment: expect.arrayContaining([expect.objectContaining({'@type': 'Comment'})]),
    })
  })

  test('links articles and their original threads from the feed and public profiles', async ({page}) => {
    const thread =
      'https://comments.example/thread/?owner=ivyink&repo=journal&article=https%3A%2F%2Fblog.example%2Fjournal%2Fposts%2F100%2525&category=general'
    await page.goto('/?kind=article')
    const article = page.getByRole('article').filter({hasText: 'A post on my blog'})
    const comments = article.getByRole('link', {name: 'Comments on A post on my blog'})
    await expect(comments).toHaveAttribute('href', thread)
    await article.getByRole('link', {name: 'ivyink'}).click()
    await expect(page).toHaveURL(/\/users\/101\/ivyink$/)
    await expect(page.getByRole('link', {name: 'Manage blogs'})).toHaveCount(0)
    await expect(page.getByText(/1 article · 1 discussion/)).toBeVisible()
    await expect(comments).toHaveAttribute('href', thread)
    await expect(article.getByRole('link', {name: 'A post on my blog', exact: true})).toHaveAttribute(
      'href',
      'https://blog.example/journal/posts/100%25',
    )
    const discussion = page.getByRole('article').filter({hasText: 'Started a discussion'})
    await expect(discussion.getByRole('link', {name: demoTitle, exact: true})).toHaveAttribute(
      'href',
      new RegExp('^/discussions/' + demoPost + '/'),
    )
    await page.goto('/?kind=article')
    const quiet = page.getByRole('article').filter({hasText: 'Quiet notes'})
    await expect(quiet.getByRole('link', {name: /Comments/})).toHaveCount(0)
    await quiet.getByRole('link', {name: 'reednotes'}).click()
    await expect(page).toHaveURL(/\/users\/199\/reednotes$/)
    await expect(page.getByText('1 article · 0 discussions · 0 comments')).toBeVisible()
    await expect(page.locator('meta[name=robots][content=noindex]')).toHaveCount(0)
    await expect(quiet.getByRole('link', {name: 'Quiet notes'})).toHaveAttribute(
      'href',
      'https://reed.example/posts/notes',
    )
    await expect(quiet.getByRole('link', {name: /Comments/})).toHaveCount(0)
  })

  test('supports plain link pagination through older posts and comments', async ({page}) => {
    await page.goto('/topics/pagination')
    await expect(page.getByRole('article')).toHaveCount(20)
    await expect(page.getByRole('link', {name: 'Archive post 21'})).toHaveCount(0)
    await page.locator('main a[href*="cursor="]').click()
    await expect(page.getByRole('link', {name: 'Archive post 21'})).toBeVisible()
    await page.goBack()
    await page.getByRole('link', {name: 'Archive post 1', exact: true}).click()
    await expect(page.getByText('Archive comment 31', {exact: true})).toBeVisible()
    await expect(page.getByText('Archive comment 1', {exact: true})).toHaveCount(0)
    const reply = page.getByRole('article').filter({hasText: 'Archive comment 31'})
    await expect(reply.getByRole('link', {name: /upvote/i})).toHaveCount(0)
    await expect(reply.getByRole('link', {name: 'Sign in to react', exact: true})).toBeVisible()
    await page.getByRole('link', {name: 'In reply to @junemap'}).click()
    await expect(page.getByText('Archive comment 1', {exact: true})).toBeVisible()
    await expect(page).toHaveURL(/\?comment=.+#comment-/)
    await page.goBack()
    await page.locator('main a[href*="cursor="]').click()
    await expect(page.getByText('Archive comment 1', {exact: true})).toBeVisible()
  })

  test('redirects legacy links and keeps authenticated pages out of public caches', async ({page, request}) => {
    const old = await page.goto('/?post=' + demoPost)
    expect(old?.request().redirectedFrom()).toBeTruthy()
    await expect(page).toHaveURL(new RegExp('/discussions/' + demoPost + '/'))
    const canonical = page.url()
    const editor = await page.goto('/?new=1')
    expect(editor?.request().redirectedFrom()).toBeTruthy()
    await expect(page).toHaveURL(/\/new$/)
    await expect(page.locator('head meta[name=robots]')).toHaveAttribute('content', /noindex/)
    await page.getByRole('main').getByRole('link', {name: 'Demo sign in'}).click()
    await expect(page.getByLabel('Title *')).toBeDisabled()
    await expect(page.getByRole('button', {name: 'Publish post'})).toBeDisabled()
    const signedIn = await page.goto(canonical)
    expect(signedIn?.headers()['cache-control']).toMatch(/private|no-store/)
    await expect(page.getByRole('button', {name: 'Lock discussion', exact: true})).toBeVisible()
    const anonymous = await request.get(canonical)
    expect(anonymous.status()).toBe(200)
    expect(await anonymous.text()).not.toContain('Lock discussion')
  })
})

test('keeps user text inside structured data and normalizes Unicode discussion links', async ({
  page,
  request,
  baseURL,
}) => {
  const title = 'Cafe\u0301 & 猫 🐌'
  const body = '**Hello**\n\n</script><img id="injected" src="x">\n\n[test](javascript:alert(1))'
  const headers = {Origin: baseURL!}
  await request.get('/auth/login?community=1')
  const result = await request.post('/api/posts', {data: {title, body}, headers})
  expect(result.ok()).toBeTruthy()
  const {id} = await result.json()
  try {
    const path = '/discussions/' + id + '/' + encodeURIComponent('café-猫')
    const redirected = await request.get('/discussions/' + id + '/wrong', {maxRedirects: 0})
    expect(redirected.status()).toBe(308)
    expect(new URL(redirected.headers().location, baseURL).pathname).toBe(path)
    const response = await page.goto(path)
    expect(response?.status()).toBe(200)
    await expect(page.locator('head link[rel=canonical]')).toHaveAttribute('href', baseURL + path)
    await expect(page.locator('#injected, .markdown-body [href^="javascript:"]')).toHaveCount(0)
    const data = await page.locator('script[type="application/ld+json"]').textContent()
    expect(JSON.parse(data ?? '')).toMatchObject({headline: title, text: body})
    expect(await response?.text()).not.toContain('</script><img id="injected"')
  } finally {
    await request.post('/api/posts/' + id, {data: {action: 'delete'}, headers})
  }
})

test('serves public discovery files, canonical topics, and HTTP errors', async ({request, baseURL}) => {
  const sitemap = await request.get('/sitemap.xml')
  expect(sitemap.headers()['content-type']).toContain('application/xml')
  const xml = await sitemap.text()
  expect(xml).toContain('<loc>' + baseURL + '/topics/tools</loc>')
  expect(xml).not.toContain('blog.example')
  expect(await (await request.get('/robots.txt')).text()).toContain('Sitemap: ' + baseURL + '/sitemap.xml')
  const atom = await request.get('/feed.xml')
  expect(atom.headers()['content-type']).toContain('application/atom+xml')
  const feed = await atom.text()
  expect(feed).toContain('/discussions/' + demoPost + '/')
  expect(feed).not.toContain('blog.example')
  const topic = await request.get('/?topic=TOOLS&kind=discussion')
  expect(topic.url()).toBe(baseURL + '/topics/tools?kind=discussion')
  expect((await request.head('/topics/tools')).status()).toBe(200)
  expect((await request.get('/topics/unknown-topic')).status()).toBe(404)
  expect((await request.get('/discussions/not-an-id/hello')).status()).toBe(404)
  expect((await request.get('/missing')).status()).toBe(404)
  expect((await request.get('/?cursor=invalid')).status()).toBe(400)
})
