import {expect, test} from '@playwright/test'

test('requires a first-party session for bookmarks and returns to Bookmarks after sign-in', async ({
  page,
  request,
  baseURL,
}) => {
  const data = {action: 'save', kind: 'discussion', id: crypto.randomUUID(), saved: true}
  expect((await request.get('/api/bookmarks')).status()).toBe(401)
  expect((await request.get('/api/bookmarks/item?kind=discussion&id=' + data.id)).status()).toBe(401)
  expect((await request.post('/api/bookmarks', {data, headers: {Origin: baseURL!}})).status()).toBe(401)
  await page.goto('/')
  const header = page.getByRole('banner')
  const bookmarks = header.getByRole('link', {name: 'Bookmarks'})
  await bookmarks.click()
  await expect(page).toHaveURL(/\/bookmarks$/)
  await expect(page.locator('meta[name=robots]')).toHaveAttribute('content', /noindex/)
  await expect(page.getByRole('article')).toHaveCount(0)
  await header.getByRole('link', {name: 'Demo sign in'}).click()
  await expect(page).toHaveURL(/\/bookmarks$/)
  await expect(header.getByRole('button', {name: 'Sign out'})).toBeVisible()
  await expect(bookmarks).toHaveAttribute('aria-current', 'page')
  const crossOrigin = await page.request.post('/api/bookmarks', {data, headers: {Origin: 'https://unrelated.example'}})
  expect(crossOrigin.status()).toBe(403)
})

test('saves a discussion, manages a private reading list and removes the bookmark', async ({
  page,
  request,
  baseURL,
  browser,
}) => {
  // Each engine needs distinct posts and lists on the shared demo account.
  const suffix = crypto.randomUUID()
  const title = 'Reading ' + suffix
  const name = 'Books ' + suffix
  const renamed = 'Favorites ' + suffix
  const options = {headers: {Origin: baseURL!}, failOnStatusCode: true}
  await page.request.get('/auth/login?community=1', {failOnStatusCode: true})
  const post = await page.request.post('/api/posts', {...options, data: {title, body: 'Reading for the weekend.'}})
  const {id} = await post.json()
  let listId: string | undefined
  try {
    const feed = '/?q=' + encodeURIComponent(title)
    const save = page.getByRole('button', {name: 'Save ' + title})
    const remove = page.getByRole('button', {name: 'Remove bookmark for ' + title})
    const link = page.getByRole('link', {name: title, exact: true})
    await page.goto(feed)
    await page.route('**/api/bookmarks', route => route.fulfill({status: 503, json: {error: 'Try again later.'}}), {
      times: 1,
    })
    await save.click()
    await expect(page.getByRole('main').getByRole('alert')).toHaveText('Try again later.')
    await expect(save).toBeEnabled()
    await save.click()
    await expect(remove).toBeEnabled()
    await expect(page.getByRole('main').getByRole('alert')).toHaveCount(0)
    await link.click()
    await expect(page.getByRole('heading', {name: title, level: 1})).toBeVisible()
    await expect(remove).toBeEnabled()
    await page.getByRole('button', {name: 'Reading lists for ' + title}).click()
    const dialog = page.getByRole('dialog', {name: 'Reading lists'})
    await dialog.getByLabel('New list name').fill(name)
    const created = page.waitForResponse(r => r.url() === baseURL + '/api/bookmarks' && r.request().method() === 'POST')
    await dialog.getByRole('button', {name: 'Create list'}).click()
    listId = (await (await created).json()).listId
    const membership = dialog.getByRole('checkbox', {name, exact: true})
    await expect(membership).toBeChecked()
    await page.route('**/api/bookmarks', route => route.fulfill({status: 503, json: {error: 'Try again later.'}}), {
      times: 1,
    })
    await membership.click()
    await expect(dialog.getByRole('alert')).toHaveText('Try again later.')
    await expect(membership).toBeChecked()
    await membership.click()
    await expect(membership).not.toBeChecked()
    await expect(dialog.getByRole('alert')).toHaveCount(0)
    await membership.click()
    await expect(membership).toBeChecked()
    await dialog.getByRole('button', {name: 'Done'}).click()

    await page.getByRole('banner').getByRole('link', {name: 'Bookmarks'}).click()
    await page.getByRole('link', {name, exact: true}).click()
    await expect(page).toHaveURL(baseURL + '/bookmarks?list=' + listId)
    const reader = await browser.newPage({javaScriptEnabled: false, storageState: await page.context().storageState()})
    try {
      const response = await reader.goto(page.url())
      expect(response?.headers()['cache-control']).toContain('private')
      await expect(reader.locator('meta[name=robots]')).toHaveAttribute('content', /noindex/)
      await expect(reader.getByRole('link', {name: title, exact: true})).toBeVisible()
      await reader.getByRole('searchbox', {name: 'Search bookmarks'}).fill(suffix)
      await reader.getByRole('button', {name: 'Search', exact: true}).click()
      await reader.getByRole('link', {name: 'Articles', exact: true}).click()
      await expect(reader.getByText('No matching bookmarks')).toBeVisible()
      await reader.getByRole('link', {name: 'Discussions', exact: true}).click()
      await expect(reader.getByRole('link', {name: title, exact: true})).toBeVisible()
      expect(new URL(reader.url()).searchParams.get('list')).toBe(listId)
      expect(new URL(reader.url()).searchParams.get('q')).toBe(suffix)
      const guest = await (await request.get(page.url())).text()
      expect(guest).not.toContain(title)
      expect(guest).not.toContain(name)
    } finally {
      await reader.close()
    }

    await page.getByRole('button', {name: 'Rename list'}).click()
    await page.getByLabel('List name', {exact: true}).fill(renamed)
    await page.getByRole('button', {name: 'Save name'}).click()
    await expect(page.getByRole('link', {name: renamed, exact: true})).toBeVisible()
    page.once('dialog', d => d.accept())
    await page.getByRole('button', {name: 'Delete list'}).click()
    await expect(page).toHaveURL(/\/bookmarks$/)
    await expect(page.getByRole('link', {name: renamed, exact: true})).toHaveCount(0)
    listId = undefined
    await expect(link).toBeVisible()
    await remove.click()
    await expect(link).toHaveCount(0)
    await page.goto(feed)
    await expect(save).toBeEnabled()
  } finally {
    await page.request.post('/api/posts/' + id, {...options, data: {action: 'delete'}})
    if (listId) await page.request.post('/api/bookmarks', {...options, data: {action: 'delete', listId}})
  }
})

test('can create an empty reading list and keeps its name editable on conflicts', async ({page, baseURL}) => {
  const name = 'Later ' + crypto.randomUUID()
  await page.request.get('/auth/login?community=1', {failOnStatusCode: true})
  await page.goto('/bookmarks')
  const newList = page.getByRole('button', {name: 'New list', exact: true})
  const input = page.getByLabel('New list name')
  const submit = page.getByRole('button', {name: 'Create list'})
  await newList.click()
  await input.fill(name)
  await submit.click()
  await expect(page).toHaveURL(/\/bookmarks\?list=[0-9a-f-]+$/)
  const listId = new URL(page.url()).searchParams.get('list')
  try {
    await expect(page.getByRole('heading', {name: 'This list is empty'})).toBeVisible()
    await expect(page.getByRole('link', {name, exact: true})).toHaveAttribute('aria-current', 'page')
    await newList.click()
    await input.fill(name.toUpperCase())
    await expect(submit).toBeEnabled()
    const conflict = page.waitForResponse(
      r => r.url() === baseURL + '/api/bookmarks' && r.request().method() === 'POST',
    )
    await input.press('Enter')
    expect((await conflict).status()).toBe(409)
    await expect(page.getByRole('main').getByRole('alert')).toContainText('already exists')
    await expect(input).toHaveValue(name.toUpperCase())
    await page.getByRole('button', {name: 'Cancel'}).click()
    await expect(newList).toBeFocused()
    await expect(page.getByRole('main').getByRole('alert')).toHaveCount(0)
  } finally {
    await page.request.post('/api/bookmarks', {
      headers: {Origin: baseURL!},
      data: {action: 'delete', listId},
      failOnStatusCode: true,
    })
  }
})
