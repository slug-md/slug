import {expect, test as base, type Locator} from '@playwright/test'

const test = base.extend<{discussion: {id: string; title: string; commentId: string}}>({
  page: async ({page}, run) => {
    await page.request.get('/auth/login?community=1', {failOnStatusCode: true})
    await run(page)
  },
  discussion: async ({page, baseURL}, run) => {
    const options = {headers: {Origin: baseURL!}, failOnStatusCode: true}
    const title = 'Original ' + crypto.randomUUID()
    const created = await page.request.post('/api/posts', {...options, data: {title, body: 'Original post'}})
    const {id} = await created.json()
    const url = '/api/posts/' + id
    try {
      const comment = await page.request.post(url, {...options, data: {action: 'comment', body: 'Original comment'}})
      const {id: commentId} = await comment.json()
      await page.goto('/?post=' + id)
      await run({id, title, commentId})
    } finally {
      await page.request.post(url, {...options, data: {action: 'delete'}})
    }
  },
})

test('publishes a profile with links to the author’s contributions', async ({page, browser, discussion}) => {
  // All browsers share this demo account.
  const bio = 'I write about rivers and maps.'
  const website = 'https://river.example/notes'
  await page.getByRole('banner').getByRole('link', {name: 'river', exact: true}).click()
  await expect(page).toHaveURL(/\/users\/99\/river$/)
  await expect(page.getByRole('heading', {name: 'River Chen'})).toBeVisible()
  await expect(page.getByText('@river', {exact: true})).toBeVisible()
  await page.getByRole('button', {name: 'Edit profile'}).click()
  await page.getByLabel('Bio').fill(bio)
  await page.getByLabel('Website').fill(website)
  await page.getByRole('button', {name: 'Save profile'}).click()
  await expect(page.getByRole('button', {name: 'Edit profile'})).toBeVisible()
  await page.getByRole('button', {name: 'Edit profile'}).click()
  await expect(page.getByRole('button', {name: 'Restore GitHub defaults'})).toBeVisible()
  await page.getByRole('button', {name: 'Cancel'}).click()

  const reader = await browser.newPage({javaScriptEnabled: false})
  try {
    await reader.goto(page.url())
    await expect(reader.getByRole('heading', {name: 'River Chen'})).toBeVisible()
    await expect(reader.getByText(bio, {exact: true})).toBeVisible()
    await expect(reader.locator('a[href="' + website + '"]')).toBeVisible()
    await expect(reader.getByRole('button', {name: 'Edit profile'})).toHaveCount(0)
    await reader.locator('a[href*="?comment=' + discussion.commentId + '"]').click()
    await expect(reader.getByRole('heading', {name: discussion.title})).toBeVisible()
    await expect(reader.locator('#comment-' + discussion.commentId)).toContainText('Original comment')
  } finally {
    await reader.close()
  }
})

test('edits a post and a comment, preserving the original post link', async ({page, discussion}) => {
  const original = page.url()
  const draft = page.getByRole('textbox', {name: 'Add a comment'})
  await draft.fill('An unfinished response')
  const title = discussion.title.replace('Original', 'Revised')
  await page.getByRole('button', {name: 'Edit post'}).click()
  await expect(page.getByLabel('Title *')).toHaveValue(discussion.title)
  await page.getByLabel('Title *').fill(title)
  await page.getByRole('textbox', {name: 'Post *', exact: true}).fill('**New paragraph**')
  const editor = page.locator('form').filter({has: page.getByRole('button', {name: 'Save changes'})})
  await editor.getByRole('button', {name: 'Preview'}).click()
  await expect(editor.locator('.markdown-body strong')).toHaveText('New paragraph')
  await editor.getByRole('button', {name: 'Save changes'}).click()
  await expect(page).toHaveURL(/\/revised-/)
  const revised = page.url()
  await expect(page.locator('head link[rel=canonical]')).toHaveAttribute('href', revised)
  await expect(page).toHaveTitle(title + ' · Slug Community')
  await expect(draft).toHaveValue('An unfinished response')
  const comment = page.locator('#comment-' + discussion.commentId)
  await comment.getByRole('button', {name: 'Edit comment'}).click()
  const body = editor.getByRole('textbox', {name: 'Edit comment'})
  await expect(body).toHaveValue('Original comment')
  await body.fill('**New comment**')
  await editor.getByRole('button', {name: 'Save changes'}).click()
  await expect(comment.locator('.markdown-body strong')).toHaveText('New comment')

  const response = await page.goto(original)
  expect((await response?.request().redirectedFrom()?.response())?.status()).toBe(308)
  await expect(page).toHaveURL(revised)
  const post = page.getByRole('article').filter({has: page.getByRole('heading', {name: title})})
  await expect(post.locator('.markdown-body strong')).toHaveText('New paragraph')
  await expect(post.getByText('edited', {exact: true})).toBeVisible()
  await expect(comment.locator('.markdown-body strong')).toHaveText('New comment')
  await expect(comment.getByText('edited', {exact: true})).toBeVisible()
})

test('a late post edit leaves the next page’s URL and focus intact', async ({page, discussion}) => {
  const endpoint = '/api/posts/' + discussion.id
  const release = Promise.withResolvers<void>()
  await page.route(endpoint, async route => {
    await release.promise
    await route.fulfill({json: {editedAt: Date.now()}})
  })
  await page.getByRole('button', {name: 'Edit post'}).click()
  await page.getByLabel('Title *').fill('Revised title')
  const saving = page.waitForRequest(endpoint)
  await page.getByRole('button', {name: 'Save changes'}).click()
  const request = await saving
  try {
    await page.getByRole('main').getByRole('link', {name: 'All posts'}).click()
    await expect(page.getByRole('heading', {name: 'Latest posts'})).toBeVisible()
    await expect(page.getByRole('main')).toBeFocused()
  } finally {
    release.resolve()
  }
  const response = await request.response()
  expect(await response?.finished()).toBeNull()
  // Let the response handler and its scheduled focus callback finish.
  await page.evaluate(
    () => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
  )
  await expect(page).toHaveURL('/')
  await expect(page.getByRole('main')).toBeFocused()
})

test('retains an unsaved edit when another tab saves first', async ({page, discussion, baseURL}) => {
  await page.getByRole('button', {name: 'Edit comment'}).click()
  const body = page.getByRole('textbox', {name: 'Edit comment'})
  await body.fill('Local draft')
  await page.request.post('/api/posts/' + discussion.id, {
    headers: {Origin: baseURL!},
    data: {action: 'edit', commentId: discussion.commentId, editedAt: null, body: 'Saved elsewhere'},
    failOnStatusCode: true,
  })
  await page.getByRole('button', {name: 'Save changes'}).click()
  await expect(page.getByRole('main').getByRole('alert')).toContainText('This content has changed')
  await expect(body).toHaveValue('Local draft')
  await page.getByRole('button', {name: 'Cancel'}).click()
  await expect(body).toHaveCount(0)
  await expect(page.getByRole('button', {name: 'Edit comment'})).toBeFocused()
  await page.reload()
  await expect(page.locator('#comment-' + discussion.commentId)).toContainText('Saved elsewhere')
})

test('keeps votes independent from emoji across feed and discussion, and restores state after a failed write', async ({
  page,
  discussion,
}) => {
  await page.goto('/?q=' + encodeURIComponent(discussion.title))
  const item = page.getByRole('article').filter({hasText: discussion.title})
  const picker = item.getByRole('button', {name: 'Add reaction'})
  const vote = item.getByRole('button', {name: /^Upvote/})
  await vote.click()
  await expect(vote).toHaveAccessibleName('Upvote (1)')
  await expect(vote).toHaveAttribute('aria-pressed', 'true')
  await expect(picker).toBeEnabled()
  await picker.press('ArrowDown')
  const menu = page.getByRole('menu')
  await expect(menu.getByRole('menuitemcheckbox')).toHaveCount(8)
  await expect(menu.getByRole('menuitemcheckbox', {name: '+1'})).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(picker).toBeFocused()
  await picker.press('ArrowDown')
  await expect(menu.getByRole('menuitemcheckbox', {name: '+1'})).toBeFocused()
  await page.keyboard.press('Enter')
  const thumb = item.getByRole('button', {name: '+1 (1)'})
  await expect(thumb).toBeEnabled()
  await expect(picker).toBeFocused()
  await picker.click()
  await menu.getByRole('menuitemcheckbox', {name: 'Heart'}).click()
  const heart = item.getByRole('button', {name: 'Heart (1)'})
  await expect(heart).toBeEnabled()
  await item.getByRole('link', {name: discussion.title}).click()
  await expect(page.getByRole('heading', {name: discussion.title, level: 1})).toBeVisible()
  for (const control of [vote, thumb, heart]) await expect(control).toHaveAttribute('aria-pressed', 'true')

  await page.route(
    '**/api/posts/' + discussion.id,
    route => route.fulfill({status: 503, json: {error: 'Try again.'}}),
    {times: 1},
  )
  await heart.click()
  await expect(item.getByRole('alert')).toHaveText('Try again.')
  await expect(heart).toHaveAttribute('aria-pressed', 'true')
  await heart.click()
  await expect(item.getByRole('alert')).toHaveCount(0)
  await expect(heart).toHaveCount(0)
  await vote.click()
  await expect(vote).toBeEnabled()
  await page.reload()
  await expect(vote).toHaveAccessibleName('Upvote (0)')
  await expect(vote).toHaveAttribute('aria-pressed', 'false')
  await expect(heart).toHaveCount(0)
  await expect(thumb).toHaveAttribute('aria-pressed', 'true')
})

test('keeps nested replies readable after parent deletion and respects a lock', async ({page, discussion}) => {
  async function reply(parent: Locator, text: string) {
    await parent.getByRole('button', {name: /^(Write a reply|Reply)$/}).click()
    const form = page.getByRole('form', {name: 'Reply to @river'})
    await form.getByRole('textbox').fill(text)
    await form.getByRole('tab', {name: 'Preview'}).click()
    await expect(form.getByRole('tabpanel')).toContainText(text)
    const submission = page.waitForResponse(
      response => response.request().method() === 'POST' && response.url().endsWith('/api/posts/' + discussion.id),
    )
    await form.getByRole('button', {name: 'Post reply'}).click()
    const {id} = await (await submission).json()
    const article = page.locator('#comment-' + id)
    await expect(article).toContainText(text)
    return article
  }
  const parent = page.locator('#comment-' + discussion.commentId)
  await page.setViewportSize({width: 360, height: 740})
  const child = await reply(parent, 'First response')
  const nested = await reply(child, 'Second response')
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360)
  await expect(child.getByRole('button', {name: /Upvote/})).toHaveCount(0)
  await page.setViewportSize({width: 320, height: 680})
  await child.getByRole('button', {name: 'Add reaction'}).click()
  const menu = page.getByRole('menu')
  await expect(menu).toBeInViewport({ratio: 1})
  await menu.getByRole('menuitemcheckbox', {name: 'Eyes'}).click()
  await expect(child.getByRole('button', {name: 'Eyes (1)'})).toBeEnabled()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
  const thread = await page.request.get('/api/posts/' + discussion.id)
  const {comments} = await thread.json()
  expect(comments).toMatchObject([
    {parent: null},
    {body: 'First response', parent: {id: discussion.commentId}},
    {body: 'Second response', parent: {id: comments[1].id}},
  ])
  const remove = page.getByRole('menuitem', {name: 'Delete comment'})
  await child.getByRole('button', {name: 'Comment options'}).click()
  await expect(remove).toBeInViewport()
  const confirmation = page.waitForEvent('dialog')
  page.once('dialog', dialog => dialog.dismiss())
  await remove.click()
  expect((await confirmation).type()).toBe('confirm')
  await expect(remove).toBeHidden()
  await expect(child).toBeVisible()
  await expect(page.getByRole('heading', {name: '3 comments'})).toBeVisible()

  await parent.locator(':scope > header').getByRole('button', {name: 'Comment options'}).click()
  page.once('dialog', dialog => dialog.accept())
  await remove.click()
  await expect(page.getByRole('heading', {name: '2 comments'})).toBeVisible()
  await expect(child.getByRole('button', {name: 'Eyes (1)'})).toHaveAttribute('aria-pressed', 'true')
  await expect(child.getByRole('button', {name: 'Upvote (0)'})).toBeEnabled()
  await page.reload()
  await expect(parent).toHaveCount(0)
  await expect(child).toBeVisible()
  await expect(nested).toBeVisible()
  await expect(nested.getByRole('button', {name: /Upvote/})).toHaveCount(0)
  await page.getByRole('button', {name: 'Lock discussion', exact: true}).click()
  await expect(page.getByText('This discussion is locked.')).toBeVisible()
  await expect(page.getByRole('button', {name: /^(Edit post|Edit comment|Reply|Write a reply)$/})).toHaveCount(0)
  await expect(page.getByRole('textbox', {name: 'Add a comment'})).toHaveCount(0)
})

test('a moderator can remove other people’s contributions but cannot edit them', async ({page}) => {
  await page.goto('/?post=ac120f3e-43ca-446d-964c-000000000001')
  await expect(page.getByRole('button', {name: 'Delete post'})).toBeVisible()
  const options = page.getByRole('button', {name: 'Comment options'})
  const remove = page.getByRole('menuitem', {name: 'Delete comment'})
  await expect(options).toHaveCount(4)
  await expect(page.getByRole('button', {name: 'Delete comment'})).toHaveCount(0)
  await expect(remove).toBeHidden()
  await expect(options.first()).toBeEnabled()
  await expect(options.first()).toHaveAccessibleDescription(/fernstack/)
  await options.first().press('Enter')
  await expect(remove).toBeVisible()
  await expect(page.getByRole('button', {name: /^(Edit post|Edit comment)$/})).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(remove).toBeHidden()
  await expect(options.first()).toBeFocused()
})

test('serves public author links and restricts profile edits to the signed-in account', async ({
  page,
  request,
  baseURL,
}) => {
  const headers = {Origin: baseURL!}
  const url = '/api/profile'
  const data = {bio: 'Invalid update', id: 101}
  expect((await request.post(url, {headers, data})).status()).toBe(401)
  expect((await page.request.post(url, {headers: {Origin: 'https://blog.example'}, data})).status()).toBe(403)
  expect((await page.request.post(url, {headers, data})).status()).toBe(400)
  const response = await page.goto('/users/101/outdated')
  expect(response?.request().redirectedFrom()).toBeTruthy()
  await expect(page).toHaveURL(/\/users\/101\/ivyink$/)
  await expect(page.getByRole('button', {name: 'Edit profile'})).toHaveCount(0)
  await expect(page.getByRole('heading', {name: '@ivyink'})).toBeVisible()
  expect((await request.get('/users/919191/no-such-user')).status()).toBe(404)
})
