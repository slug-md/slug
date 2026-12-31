import {expect, test, type Page} from '@playwright/test'
import {ports} from '../../../scripts/worktree-ports'

const article = 'https://blog.example/posts/first'
const query = new URLSearchParams({owner: 'author', repo: 'journal', article}).toString()

test.beforeEach(async ({context, baseURL}) => {
  // Keep the iframe's load event independent of GitHub's image servers.
  for (const url of [
    'https://github.githubassets.com/images/mona-loading-*.gif',
    'https://avatars.githubusercontent.com/**',
  ]) {
    await context.route(url, route =>
      route.fulfill({
        contentType: 'image/gif',
        body: Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64'),
      }),
    )
  }
  await context.route('https://comments.example/**', async route => {
    const url = new URL(route.request().url())
    const response = await route.fetch({url: baseURL + url.pathname + url.search})
    return route.fulfill({response})
  })
})

test('only accepts the paired local preview as a loopback iframe parent', async ({request}) => {
  const preview = `http://127.0.0.1:${ports.blog}`
  for (const referrer of [preview, `http://127.0.0.1:${ports.preview}`]) {
    const response = await request.get('/thread/?' + query + '&embed=1', {headers: {Referer: referrer + '/'}})
    expect(response.status()).toBe(200)
    expect(response.headers()['content-security-policy'].split('frame-ancestors ')[1]).toBe(
      referrer === preview ? preview : new URL(article).origin,
    )
  }
})

async function embedPage(page: Page) {
  const hosted = 'https://comments.example/thread/?' + query
  await page.route(article, route =>
    route.fulfill({
      contentType: 'text/html',
      body:
        '<iframe title="Comments" src="' +
        hosted +
        '&embed=1" style="width:100%;border:0"></iframe><script>addEventListener("message", e=>{if(e.data.type==="resize")document.body.dataset.height=e.data.height;if(e.data.type==="ready"){e.source.postMessage({v:1,type:"article",metadata:{title:"First",description:"Summary"}},e.origin);e.source.postMessage({v:1,type:"theme",theme:"dark"},e.origin)}})</script>',
    }),
  )
}

test('keeps drafts and passes the chosen language to the hosted thread', {tag: '@smoke'}, async ({context, page}) => {
  await embedPage(page)
  const queries: string[] = []
  await context.route('**/api/thread?*', route => {
    queries.push(new URL(route.request().url()).search)
    return route.fulfill({json: {login: 'reader', origin: 'https://blog.example', thread: null}})
  })
  await page.goto(article)
  const frame = page.frameLocator('iframe')
  await frame.getByRole('textbox', {name: 'Write a comment'}).fill('draft')
  await page.locator('iframe').evaluate((element: HTMLIFrameElement) => {
    element.contentWindow!.postMessage({v: 1, type: 'language', language: 'zh-Hans'}, 'https://comments.example')
  })
  await expect(frame.locator('html')).toHaveAttribute('lang', 'zh-Hans')
  await expect(frame.getByRole('textbox', {name: '撰写评论'})).toHaveValue('draft')
  await expect(frame.getByRole('button', {name: '发表评论', exact: true})).toBeVisible()
  await expect(frame.getByRole('link', {name: '在讨论页继续'})).toHaveAttribute(
    'href',
    '/thread/?' + query + '&lang=zh-Hans',
  )
  await page.goto('/thread/?' + query + '&lang=fr')
  await expect(page.getByRole('textbox', {name: 'Écrire un commentaire'})).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('lang', 'fr')
  await page.goto('/thread/?' + query + '&lang=invalid')
  await expect(page.getByRole('textbox', {name: 'Write a comment'})).toBeVisible()
  expect(new Set(queries)).toEqual(new Set(['?' + query]))
})

test('recovers a failed first load when the browser comes back online', async ({page}) => {
  let offline = true
  await page.route('**/api/thread?*', route => {
    if (offline) return route.fulfill({status: 503, json: {error: 'Temporarily offline'}})
    return route.fulfill({json: {login: 'reader', origin: 'https://blog.example', thread: null}})
  })
  await page.goto('/thread/?' + query)
  await expect(page.getByRole('alert')).toHaveText('Temporarily offline')
  offline = false
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await expect(page.getByRole('textbox', {name: 'Write a comment'})).toBeEnabled()
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('shares a pending background refresh across iframe events and refreshes again after it finishes', async ({
  context,
  page,
}) => {
  await embedPage(page)
  const pending = Promise.withResolvers<void>()
  let reads = 0
  await context.route('**/api/thread?*', async route => {
    const read = ++reads
    if (read === 2) await pending.promise
    return route.fulfill({json: {login: read === 2 ? 'reader' : null, origin: 'https://blog.example', thread: null}})
  })
  await page.goto(article)
  const editor = page.frameLocator('iframe').getByRole('textbox', {name: 'Write a comment'})
  await expect(editor).toBeDisabled()
  await editor.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect.poll(() => reads).toBe(2)
  await editor.evaluate(() => {
    document.dispatchEvent(new Event('visibilitychange'))
    window.dispatchEvent(new Event('online'))
  })
  pending.resolve()
  await expect(editor).toBeEnabled()
  expect(reads).toBe(2)

  await editor.evaluate(() => window.dispatchEvent(new Event('online')))
  await expect(editor).toBeDisabled()
  expect(reads).toBe(3)
})

test('sends article metadata with the first embedded comment', async ({context, page}) => {
  await embedPage(page)
  let metadata: unknown
  await context.route('**/api/thread?*', route => {
    const data = route.request().postDataJSON()
    if (data?.action === 'comment') metadata = data.metadata
    return route.fulfill({json: {login: 'reader', origin: 'https://blog.example', thread: null}})
  })
  await page.goto(article)
  const frame = page.frameLocator('iframe')
  await expect(frame.locator('html')).toHaveAttribute('data-color-mode', 'dark')
  await frame.getByRole('textbox', {name: 'Write a comment'}).fill('Hello')
  await frame.getByRole('button', {name: 'Comment', exact: true}).click()
  await expect.poll(() => metadata).toEqual({title: 'First', description: 'Summary'})
})

test('writes Markdown, previews it and retains the draft after an upstream error', async ({page}) => {
  let posted = false
  await page.route('**/api/thread?*', async route => {
    const data = route.request().postDataJSON()
    if (data?.action === 'preview') return route.fulfill({json: {html: '<strong>draft</strong>'}})
    if (data?.action === 'comment' && !posted) {
      posted = true
      return route.fulfill({status: 503, json: {error: 'GitHub unavailable'}})
    }
    if (data?.action === 'comment') return route.fulfill({json: {ok: true}})
    return route.fulfill({json: {login: 'reader', origin: 'https://blog.example', thread: null}})
  })
  await page.goto('/thread/?' + query)

  const commentButton = page.getByRole('button', {name: 'Comment', exact: true})
  await expect(commentButton).toBeVisible()
  await expect(page.locator('html')).not.toHaveAttribute('data-embed')
  const writeButtonBox = await commentButton.boundingBox()
  expect(writeButtonBox).not.toBeNull()

  // Empty preview displays "Nothing to preview." without shifting composer height
  await page.getByRole('tab', {name: 'Preview'}).click()
  await expect(page.getByText('Nothing to preview.')).toBeVisible()
  expect(await commentButton.boundingBox()).toEqual(writeButtonBox)
  await page.getByRole('tab', {name: 'Write', exact: true}).click()
  expect(await commentButton.boundingBox()).toEqual(writeButtonBox)

  const editor = page.getByRole('textbox', {name: 'Write a comment'})
  await editor.fill('**draft**')
  await page.getByRole('tab', {name: 'Preview'}).press('Enter')
  await expect(page.getByText('draft', {exact: true})).toBeVisible()
  expect(await commentButton.boundingBox()).toEqual(writeButtonBox)
  await page.getByRole('tab', {name: 'Write', exact: true}).click()
  await commentButton.click()
  await expect(editor).toHaveValue('**draft**')
  await expect(page.locator('main [role=alert]')).toContainText('GitHub unavailable')
  await commentButton.click()
  await expect(editor).toHaveValue('')
})

test('syncs embed theme and height, renders signed-out composer, and offers a hosted page when storage is denied', async ({
  context,
  page,
}) => {
  await embedPage(page)
  await context.addInitScript(() =>
    Object.defineProperty(document, 'requestStorageAccess', {
      value: () => Promise.reject(new Error('Storage access denied')),
    }),
  )
  await context.route('**/api/thread?*', route =>
    route.fulfill({json: {login: null, origin: 'https://blog.example', thread: null}}),
  )
  await page.goto(article)
  const frame = page.frameLocator('iframe')
  await expect(frame.locator('html')).toHaveAttribute('data-color-mode', 'dark')
  await expect(frame.locator('html')).toHaveAttribute('data-embed', 'true')
  await expect(page.locator('body')).toHaveAttribute('data-height', /^[1-9]/)

  // Signed-out composer matches legacy visual standard
  await expect(frame.getByRole('heading', {name: 'Add a comment'})).toBeVisible()
  const disabledEditor = frame.getByRole('textbox', {name: 'Write a comment'})
  await expect(disabledEditor).toBeDisabled()
  await expect(disabledEditor).toHaveAttribute('placeholder', 'Sign in to comment')
  await expect(frame.getByRole('button', {name: 'Comment', exact: true})).toBeDisabled()

  // Hides root viewport scrollbar even while frame content exceeds current iframe height, and keeps height stable across tabs
  const embedMetrics = await frame.locator('html').evaluate(el => ({
    overflowing: el.scrollHeight > window.innerHeight,
    scrollbarWidth: getComputedStyle(el).scrollbarWidth,
    scrollbarGutterPx: window.innerWidth - el.clientWidth,
  }))
  expect(embedMetrics).toEqual({
    overflowing: true,
    scrollbarWidth: 'none',
    scrollbarGutterPx: 0,
  })
  const writeHeight = await page.locator('body').getAttribute('data-height')
  await frame.getByRole('tab', {name: 'Preview'}).click()
  await expect(frame.getByText('Nothing to preview.')).toBeVisible()
  await expect(page.locator('body')).toHaveAttribute('data-height', writeHeight!)
  await frame.getByRole('tab', {name: 'Write', exact: true}).click()
  await expect(disabledEditor).toBeVisible()
  await expect(page.locator('body')).toHaveAttribute('data-height', writeHeight!)

  await frame.getByRole('button', {name: 'Use my signed-in session'}).click()
  await expect(frame.locator('main [role=alert]')).toContainText('Storage access denied')
  const opened = context.waitForEvent('page')
  await frame.getByRole('link', {name: 'Continue on the thread page'}).click()
  const tab = await opened
  await expect(tab.getByRole('link', {name: 'Sign in with GitHub'})).toBeVisible()
})

test('a signed-in reader can expand hidden items, sort, upvote, reply, and react inside the embedded thread', async ({
  page,
  context,
}) => {
  await embedPage(page)
  let reply = ''
  let reacted = false
  let upvoted = false
  const info = {hasNextPage: false, endCursor: null}
  const makeEntry = (index: number) => ({
    id: `c-${index}`,
    url: `https://github.com/author/journal/discussions/1#discussioncomment-${index}`,
    createdAt: `2026-04-01T12:00:${String(index).padStart(2, '0')}Z`,
    author:
      index === 1
        ? {
            login: 'author',
            avatarUrl: 'https://avatars.githubusercontent.com/u/1?v=4',
            url: 'https://github.com/author',
          }
        : null,
    authorAssociation: index === 1 ? 'OWNER' : 'NONE',
    bodyHTML: `<p>Comment number ${index}</p>`,
    upvoteCount: index === 1 ? 1 + Number(upvoted) : 1,
    viewerHasUpvoted: index === 1 ? upvoted : false,
    viewerCanUpvote: true,
    isMinimized: false,
  })
  const makeFullEntry = (i: number) => ({
    ...makeEntry(i),
    reactionGroups:
      i === 1 ? [{content: 'HEART', viewerHasReacted: reacted, reactors: {totalCount: Number(reacted)}}] : [],
    replies: {
      totalCount: i === 1 && reply ? 1 : 0,
      pageInfo: info,
      nodes:
        i === 1 && reply
          ? [
              {
                ...makeEntry(1),
                id: 'reply-1',
                bodyHTML: `<p>${reply}</p>`,
                reactionGroups: [],
              },
            ]
          : [],
    },
  })
  await context.route('**/api/thread?*', route => {
    const reqUrl = new URL(route.request().url())
    const data = route.request().postDataJSON()
    if (data?.action === 'reply') {
      expect(data.target).toBe('c-1')
      reply = data.body
      return route.fulfill({json: {ok: true}})
    }
    if (data?.action === 'reaction') {
      expect(data.target).toBe('c-1')
      expect(data.content).toBe('HEART')
      reacted = data.add
      return route.fulfill({
        json: {
          ok: true,
          subject: {
            id: data.target,
            reactionGroups: [{content: 'HEART', viewerHasReacted: reacted, reactors: {totalCount: Number(reacted)}}],
          },
        },
      })
    }
    if (data?.action === 'upvote') {
      expect(data.target).toBe('c-1')
      upvoted = data.add
      return route.fulfill({
        json: {ok: true, subject: {id: data.target, viewerHasUpvoted: upvoted, upvoteCount: 1 + Number(upvoted)}},
      })
    }
    if (reqUrl.searchParams.get('after') === 'c-15') {
      expect(reqUrl.searchParams.get('limit')).toBe('1')
      return route.fulfill({
        json: {
          login: 'reader',
          origin: 'https://blog.example',
          thread: {
            id: 'thread',
            url: 'https://github.com/author/journal/discussions/1',
            locked: false,
            comments: {
              totalCount: 31,
              pageInfo: {hasNextPage: true, hasPreviousPage: true, startCursor: 'c-16', endCursor: 'c-16'},
              nodes: [makeFullEntry(16)],
            },
          },
        },
      })
    }
    const headNodes = Array.from({length: 15}, (_, idx) => makeFullEntry(idx + 1))
    const tailNodes = Array.from({length: 15}, (_, idx) => makeFullEntry(idx + 17))
    return route.fulfill({
      json: {
        login: 'reader',
        origin: 'https://blog.example',
        thread: {
          id: 'thread',
          url: 'https://github.com/author/journal/discussions/1',
          locked: false,
          upvoteCount: 1,
          viewerHasUpvoted: false,
          viewerCanUpvote: true,
          reactionGroups: [{content: 'EYES', viewerHasReacted: false, reactors: {totalCount: 1}}],
          comments: {
            totalCount: 31,
            pageInfo: {hasNextPage: true, hasPreviousPage: false, startCursor: 'c-1', endCursor: 'c-15'},
            nodes: headNodes,
          },
          tailComments: {
            totalCount: 31,
            pageInfo: {hasNextPage: false, hasPreviousPage: true, startCursor: 'c-17', endCursor: 'c-31'},
            nodes: tailNodes,
          },
        },
      },
    })
  })
  await page.goto(article)
  const frame = page.frameLocator('iframe')

  // Header count link, Author badge, and 15 oldest + 1 hidden item + 15 newest on 31 comments
  await expect(frame.getByRole('link', {name: '31 comments'})).toBeVisible()
  await expect(frame.getByText('Author', {exact: true}).first()).toBeVisible()
  await expect(frame.locator('article')).toHaveCount(30)
  await expect(frame.getByText('Comment number 16')).toHaveCount(0)
  await frame.getByRole('button', {name: /1 hidden item/}).click()
  await expect(frame.getByText('Comment number 16')).toBeVisible()
  await expect(frame.locator('article')).toHaveCount(31)

  // Sort toggle switches to Newest first
  await frame.getByRole('button', {name: 'Newest'}).click()
  await expect(frame.locator('article').first()).toContainText('Comment number 31')
  await frame.getByRole('button', {name: 'Oldest'}).click()
  await expect(frame.locator('article').first()).toContainText('Comment number 1')

  // Emoji picker reaction, upvote, and inline reply inside comment 1
  const firstCard = frame.locator('article').first()
  await firstCard.getByRole('button', {name: 'Add reaction'}).click()
  await firstCard.getByRole('menuitemcheckbox', {name: 'Heart'}).click()
  await expect(firstCard.getByRole('button', {name: 'Heart (1)'})).toHaveAttribute('aria-pressed', 'true')

  await firstCard.getByRole('button', {name: 'Upvote (1)'}).click()
  await expect(firstCard.getByRole('button', {name: 'Upvote (2)'})).toHaveAttribute('aria-pressed', 'true')

  // Reply composer is lazily mounted, retains draft text + cursor position across Cancel/re-open, and unmounts after submit
  await expect(firstCard.locator('textarea')).toHaveCount(0)
  const replyTrigger = firstCard.getByRole('button', {name: 'Write a reply'})
  await replyTrigger.click()
  const replyEditor = firstCard.getByRole('textbox', {name: 'Write a reply'})
  await expect(replyEditor).toBeFocused()
  await replyEditor.fill('My inline reply')
  await replyEditor.evaluate(el => (el as HTMLTextAreaElement).setSelectionRange(3, 9))
  await firstCard.getByRole('button', {name: 'Cancel', exact: true}).click()
  await expect(replyEditor).toBeHidden()
  await expect(replyTrigger).toBeFocused()

  await replyTrigger.click()
  await expect(replyEditor).toBeVisible()
  await expect(replyEditor).toBeFocused()
  await expect(replyEditor).toHaveValue('My inline reply')
  expect(
    await replyEditor.evaluate(el => ({
      start: (el as HTMLTextAreaElement).selectionStart,
      end: (el as HTMLTextAreaElement).selectionEnd,
    })),
  ).toEqual({start: 3, end: 9})

  // Changing the order must move the card with its editor still attached.
  await frame.getByRole('button', {name: 'Newest'}).click()
  await expect(frame.locator('article').last().getByRole('textbox')).toHaveValue('My inline reply')
  await frame.getByRole('button', {name: 'Oldest'}).click()
  await expect(replyEditor).toHaveValue('My inline reply')

  await firstCard.getByRole('button', {name: 'Reply', exact: true}).click()
  await expect(firstCard.getByText('My inline reply', {exact: true})).toBeVisible()
  await expect(firstCard.locator('textarea')).toHaveCount(0)
})

test('navigates reactions by keyboard and rolls back a rejected reaction', {tag: '@smoke'}, async ({page}) => {
  const response = Promise.withResolvers<void>()
  await page.route('**/api/thread?*', async route => {
    const data = route.request().postDataJSON()
    if (data?.action === 'reaction') {
      expect(data).toMatchObject({target: 'thread', content: 'EYES', add: true})
      await response.promise
      return route.fulfill({status: 503, json: {error: 'GitHub unavailable'}})
    }
    return route.fulfill({
      json: {
        login: 'reader',
        origin: 'https://blog.example',
        thread: {
          id: 'thread',
          url: 'https://github.com/author/journal/discussions/1',
          locked: false,
          reactionGroups: [{content: 'EYES', viewerHasReacted: false, reactors: {totalCount: 1}}],
          comments: {totalCount: 0, pageInfo: {hasNextPage: false, endCursor: null}, nodes: []},
        },
      },
    })
  })
  await page.goto('/thread/?' + query)

  const trigger = page.getByRole('button', {name: 'Add reaction'})
  const eyes = page.getByRole('menuitemcheckbox', {name: 'Eyes'})
  const thumbsUp = page.getByRole('menuitemcheckbox', {name: '+1'})
  await trigger.press('ArrowUp')
  await expect(eyes).toBeFocused()
  await page.keyboard.press('Home')
  await expect(thumbsUp).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(trigger).toBeFocused()
  await expect(trigger).toHaveAttribute('aria-expanded', 'false')

  await page.keyboard.press('Enter')
  await expect(thumbsUp).toBeFocused()
  await page.keyboard.press('ArrowLeft')
  await expect(eyes).toBeFocused()
  await expect(eyes).toHaveAttribute('aria-checked', 'false')
  await page.keyboard.press('Enter')
  try {
    await expect(trigger).toBeFocused()
    await expect(trigger).toBeDisabled()
    await expect(page.getByRole('button', {name: 'Eyes (2)'})).toHaveAttribute('aria-pressed', 'true')
  } finally {
    response.resolve()
  }
  await expect(page.locator('main [role=alert]')).toContainText('GitHub unavailable')
  await expect(page.getByRole('button', {name: 'Eyes (1)'})).toHaveAttribute('aria-pressed', 'false')
  await expect(trigger).toBeEnabled()
})

async function serveComments(page: Page, bodies: string[]) {
  const pageInfo = {endCursor: null, hasNextPage: false}
  const nodes = bodies.map((bodyHTML, index) => ({
    id: String(index + 1),
    author: {login: 'reader', avatarUrl: 'https://avatars.githubusercontent.com/u/1'},
    bodyHTML,
    createdAt: '2026-04-01T12:00:00Z',
    reactionGroups: [],
    replies: {nodes: [], totalCount: 0, pageInfo},
  }))
  await page.route('**/api/thread?*', route =>
    route.fulfill({
      json: {
        login: 'reader',
        origin: new URL(article).origin,
        thread: {
          id: 'thread',
          url: 'https://github.com/author/journal/discussions/1',
          locked: false,
          comments: {nodes, totalCount: nodes.length, pageInfo},
        },
      },
    }),
  )
}

function trackScripts(page: Page) {
  const scripts: string[] = []
  page.on('request', request => {
    const path = new URL(request.url()).pathname
    if (path.endsWith('.js')) scripts.push(path)
  })
  return {scripts, fonts: () => scripts.filter(path => path.includes('slug-math-paths'))}
}

test('waits for a distant rich comment in an auto-height iframe before loading its renderers', async ({page}) => {
  const {scripts, fonts} = trackScripts(page)
  await embedPage(page)
  await serveComments(page, [
    ...Array.from({length: 24}, () => '<p>Plain comment</p>'),
    '<math-renderer>$\\mathfrak{X}$</math-renderer><pre lang="mermaid"><code>flowchart LR\nA --&gt; B</code></pre>',
  ])
  await page.goto(article)
  const last = page.frameLocator('iframe').locator('article').last()
  await expect(last.locator('math-renderer')).toHaveText('$\\mathfrak{X}$')
  await expect(page.locator('body')).toHaveAttribute('data-height', /\d{4,}/)
  await page.locator('iframe').evaluate(async frame => {
    frame.style.height = document.body.dataset.height + 'px'
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  })
  await expect(last).not.toBeInViewport()
  expect(scripts).toHaveLength(1)

  await last.scrollIntoViewIfNeeded()
  await expect(last.locator('mjx-container svg path[data-c="1D51B"]')).toHaveCount(1)
  await expect(last.locator('.mermaid-diagram-light svg, .mermaid-diagram-dark svg')).toHaveCount(2)
  expect(fonts()).toHaveLength(1)
})

test('keeps a formula readable when extra glyphs fail and still renders the next formula', async ({page}) => {
  const errors: Error[] = []
  page.on('pageerror', error => errors.push(error))
  await serveComments(page, ['<math-renderer>$\\mathfrak{X}$</math-renderer><math-renderer>$E=mc^2$</math-renderer>'])
  await page.route('**/assets/*slug-math-paths-*.js', route => route.abort())
  const failed = page.waitForEvent('requestfailed', request => request.url().includes('slug-math-paths'))
  await page.goto('/thread/?' + query)
  await failed
  await expect(page.locator('mjx-container svg')).toHaveAttribute('aria-label', 'E=mc^2')
  await expect(page.locator('math-renderer')).toHaveText('$\\mathfrak{X}$')
  expect(errors).toEqual([])
})

test('loads missing alphabets once across comments and preserves equation labels', async ({page}) => {
  const {fonts} = trackScripts(page)
  const expression = '\\mathfrak{X} + \\boldsymbol{\\beta}'
  await serveComments(page, [
    '<math-renderer class="js-display-math">' +
      expression +
      '\\tag{1}\\label{eq:first}</math-renderer>' +
      '<math-renderer>\\eqref{eq:first}</math-renderer>',
    '<math-renderer>' + expression + '</math-renderer>',
  ])
  await page.goto('/thread/?' + query)
  for (const code of ['1D51B', '1D737']) {
    await expect(page.locator('mjx-container svg path[data-c="' + code + '"][d^="M"]')).toHaveCount(2)
  }
  await expect(
    page.locator('article').first().locator('mjx-container').last().locator('path[data-c="31"]'),
  ).toHaveCount(1)
  await expect(page.locator('mjx-container [data-mml-node="merror"]')).toHaveCount(0)
  expect(fonts()).toHaveLength(2)
})

test('renders GitHub Discussions math formulas and Mermaid v13 diagrams client-side with theme switching and preview support', async ({
  context,
  page,
}) => {
  const {fonts} = trackScripts(page)
  const hosted = 'https://comments.example/thread/?' + query
  await page.route(article, route =>
    route.fulfill({
      contentType: 'text/html',
      body:
        '<iframe title="Comments" src="' +
        hosted +
        '&embed=1" style="width:100%;border:0"></iframe><button id="toggle-light" type="button">Light</button><script>let frameWin;const target=new URL(' +
        JSON.stringify(hosted) +
        ').origin;addEventListener("message",e=>{if(e.data.type==="resize")document.body.dataset.height=e.data.height;if(e.data.type==="ready"){frameWin=e.source;e.source.postMessage({v:1,type:"theme",theme:"dark"},e.origin)}});document.getElementById("toggle-light").addEventListener("click",()=>{if(frameWin)frameWin.postMessage({v:1,type:"theme",theme:"light"},target)})</script>',
    }),
  )

  const githubEnrichedBlock = (type: string, source: string) =>
    `<section class="js-render-needs-enrichment render-needs-enrichment position-relative" data-type="${type}" aria-label="${type} rendered output container">` +
    `<div class="js-render-enrichment-target" data-plain="${source.replace(/"/g, '&quot;')}" dir="auto">` +
    `<div class="render-plaintext-hidden" dir="auto">` +
    `<pre lang="${type}" aria-label="Raw ${type} code" class="notranslate">${source}</pre>` +
    `</div></div>` +
    `<span class="js-render-enrichment-loader d-flex flex-justify-center flex-items-center width-full" style="min-height:100px" role="presentation">` +
    `<span data-view-component="true">` +
    `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true" class="octospinner mx-auto anim-rotate"><circle cx="8" cy="8" r="7" stroke="currentColor" stroke-opacity="0.25" stroke-width="2" fill="none"></circle><path d="M15 8a7.002 7.002 0 00-7-7" stroke="currentColor" stroke-width="2" stroke-linecap="round"></path></svg>` +
    `<span class="sr-only">Loading</span>` +
    `</span></span></section>`

  const info = {hasNextPage: false, endCursor: null}
  await context.route('**/api/thread?*', route => {
    const data = route.request().postDataJSON()
    if (data?.action === 'preview') {
      return route.fulfill({
        json: {
          html:
            '<p>Preview <math-renderer class="js-inline-math">$a^2 + b^2 = c^2$</math-renderer></p>' +
            githubEnrichedBlock('mermaid', 'flowchart LR\n  Draft[Draft] --&gt; Live[Live]'),
        },
      })
    }
    return route.fulfill({
      json: {
        login: 'reader',
        origin: 'https://blog.example',
        thread: {
          id: 'thread',
          url: 'https://github.com/author/journal/discussions/1',
          locked: false,
          upvoteCount: 1,
          viewerHasUpvoted: false,
          viewerCanUpvote: true,
          reactionGroups: [],
          comments: {
            totalCount: 1,
            pageInfo: info,
            nodes: [
              {
                id: 'c-rich',
                url: 'https://github.com/author/journal/discussions/1#discussioncomment-1',
                createdAt: '2026-04-01T12:00:00Z',
                author: {
                  login: 'author',
                  avatarUrl: 'https://avatars.githubusercontent.com/u/1?v=4',
                  url: 'https://github.com/author',
                },
                authorAssociation: 'OWNER',
                bodyHTML:
                  '<p style="position:fixed;inset:0">Inline <math-renderer class="js-inline-math" onclick="alert(1)">$E = mc^2$</math-renderer> formula and <code>#0969da<span class="ml-1 d-inline-block border circle color-border-subtle" style="background-color: #0969da; height: 8px; width: 8px;"></span></code>.</p>' +
                  '<div class="markdown-alert markdown-alert-tip"><p class="markdown-alert-title"><svg class="octicon octicon-light-bulb mr-2" viewBox="0 0 16 16" version="1.1" width="16" height="16" aria-hidden="true"><path d="M8 1.5c-2.363 0-4 1.69-4 3.75 0 .984.424 1.625.984 2.304l.214.253c.223.264.47.556.673.848.284.411.537.896.621 1.49a.75.75 0 0 1-1.484.211c-.04-.282-.163-.547-.37-.847a8.456 8.456 0 0 0-.542-.68c-.084-.1-.173-.205-.268-.32C3.201 7.75 2.5 6.766 2.5 5.25 2.5 2.31 4.863 0 8 0s5.5 2.31 5.5 5.25c0 1.516-.701 2.5-1.328 3.259-.095.115-.184.22-.268.319-.207.245-.383.453-.541.681-.208.3-.33.565-.37.847a.751.751 0 0 1-1.485-.212c.084-.593.337-1.078.621-1.489.203-.292.45-.584.673-.848.075-.088.147-.173.213-.253.561-.679.985-1.32.985-2.304 0-2.06-1.637-3.75-4-3.75ZM5.75 12h4.5a.75.75 0 0 1 0 1.5h-4.5a.75.75 0 0 1 0-1.5ZM6 15.25a.75.75 0 0 1 .75-.75h2.5a.75.75 0 0 1 0 1.5h-2.5a.75.75 0 0 1-.75-.75Z"></path></svg>Tip</p><p>Helpful callout.</p></div>' +
                  '<math-renderer class="js-display-math">$$\\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}$$</math-renderer>' +
                  '<pre lang="math"><code>\\sum_{i=1}^n i</code></pre>' +
                  githubEnrichedBlock('mermaid', 'graph LR\n  Reader[Reader] --&gt; Discussion[Discussion]') +
                  '<div class="highlight highlight-source-mermaid"><pre class="notranslate"><span class="pl-k">graph</span> <span class="pl-c1">TD</span>\n  <span class="pl-ent">Start</span> <span class="pl-k">--&gt;</span> <span class="pl-ent">Finish</span></pre></div>' +
                  githubEnrichedBlock('mermaid', 'not_a_valid_diagram &gt;&gt;&gt; ???') +
                  githubEnrichedBlock('geojson', '{"type":"Point","coordinates":[0,0]}') +
                  '<script>window.__xss=true</script>',
                upvoteCount: 0,
                viewerHasUpvoted: false,
                viewerCanUpvote: true,
                isMinimized: false,
                reactionGroups: [],
                replies: {totalCount: 0, pageInfo: info, nodes: []},
              },
            ],
          },
        },
      },
    })
  })

  await page.goto(article)
  const frame = page.frameLocator('iframe')
  const card = frame.locator('article').first()

  // All 3 GitHub math forms render to MathJax SVGs (inline, display, and fenced ```math)
  await expect(card.locator('mjx-container[data-math-rendered="true"] svg')).toHaveCount(3)
  await expect(card.locator('mjx-container[display="true"]')).toHaveCount(2)
  await expect(card.locator('math-renderer')).toHaveCount(0)

  // GitHub's native alert Octicon and color chip markup pass through safely while arbitrary inline styles are stripped
  await expect(card.locator('.markdown-alert-tip .markdown-alert-title svg.octicon')).toBeVisible()
  const colorChip = card.locator('code .ml-1.d-inline-block.border.circle.color-border-subtle')
  await expect(colorChip).toBeVisible()
  await expect(colorChip).toHaveCSS('background-color', 'rgb(9, 105, 218)')
  await expect(card.locator('p').first()).not.toHaveAttribute('style')

  // Valid Mermaid v13 diagrams (both GitHub viewscreen enrichment and highlight-source-mermaid) render dual light/dark SVGs
  // with pan/zoom controls, invalid Mermaid stays a clean code block, and GitHub's dead Loading spinners are stripped
  const diagrams = card.locator('figure[data-mermaid-diagram="true"]')
  await expect(diagrams).toHaveCount(2)
  const diagram = diagrams.first()
  await expect(diagram).toHaveAttribute('data-mermaid-interactive', 'true')
  await expect(diagram.locator('.mermaid-diagram-dark svg[data-mermaid-version^="13."]')).toBeVisible()
  await expect(diagram.locator('.mermaid-diagram-light svg')).toBeHidden()
  await expect(diagram.locator('.mermaid-diagram-dark')).toContainText('Discussion')
  await expect(diagrams.nth(1).locator('.mermaid-diagram-dark')).toContainText('Finish')
  await expect(card.locator('pre[data-mermaid-error="true"]')).toContainText('not_a_valid_diagram')
  await expect(card.locator('section[data-type="mermaid"]')).toHaveCount(0)
  await expect(card.locator('.highlight-source-mermaid')).toHaveCount(0)
  await expect(card.locator('.js-render-enrichment-loader, .octospinner')).toHaveCount(0)
  await expect(card).not.toContainText('Loading')

  // Mermaid pan/zoom controls match GitHub's borderless, toolbar-free 3x3 layout and update state cleanly
  await expect(diagram.getByRole('toolbar')).toHaveCount(0)
  await expect(diagram.getByRole('group', {name: 'Diagram controls'})).toBeVisible()
  const commentDiagramStyle = await diagram.evaluate(el => {
    const style = getComputedStyle(el)
    return {
      borderTopWidth: style.borderTopWidth,
      borderBottomWidth: style.borderBottomWidth,
      backgroundColor: style.backgroundColor,
    }
  })
  expect(commentDiagramStyle).toEqual({
    borderTopWidth: '0px',
    borderBottomWidth: '0px',
    backgroundColor: 'rgba(0, 0, 0, 0)',
  })
  const [cUp, cZoomIn, cLeft, cReset, cRight, cDown, cZoomOut] = await Promise.all([
    diagram.getByRole('button', {name: 'Pan up'}).boundingBox(),
    diagram.getByRole('button', {name: 'Zoom in'}).boundingBox(),
    diagram.getByRole('button', {name: 'Pan left'}).boundingBox(),
    diagram.getByRole('button', {name: 'Reset zoom'}).boundingBox(),
    diagram.getByRole('button', {name: 'Pan right'}).boundingBox(),
    diagram.getByRole('button', {name: 'Pan down'}).boundingBox(),
    diagram.getByRole('button', {name: 'Zoom out'}).boundingBox(),
  ])
  expect(Math.round(cUp!.y)).toBe(Math.round(cZoomIn!.y))
  expect(Math.round(cLeft!.y)).toBe(Math.round(cReset!.y))
  expect(Math.round(cReset!.y)).toBe(Math.round(cRight!.y))
  expect(Math.round(cDown!.y)).toBe(Math.round(cZoomOut!.y))
  expect(cUp!.y).toBeLessThan(cReset!.y)
  expect(cReset!.y).toBeLessThan(cDown!.y)
  expect(cLeft!.x).toBeLessThan(cReset!.x)
  expect(Math.round(cUp!.x)).toBe(Math.round(cReset!.x))
  expect(Math.round(cDown!.x)).toBe(Math.round(cReset!.x))
  expect(cReset!.x).toBeLessThan(cRight!.x)
  expect(Math.round(cZoomIn!.x)).toBe(Math.round(cRight!.x))
  expect(Math.round(cZoomOut!.x)).toBe(Math.round(cRight!.x))

  const commentReset = diagram.getByRole('button', {name: 'Reset zoom'})
  await expect(commentReset).toBeDisabled()
  await diagram.getByRole('button', {name: 'Zoom in'}).click()
  await expect(diagram).toHaveAttribute('data-mermaid-zoom', '1.33')
  await diagram.getByRole('button', {name: 'Pan left'}).click()
  await expect(diagram).toHaveAttribute('data-mermaid-pan', '60,0')
  await commentReset.click()
  await expect(diagram).toHaveAttribute('data-mermaid-zoom', '1')
  await expect(diagram).toHaveAttribute('data-mermaid-pan', '0,0')

  // Switching embed theme from dark -> light toggles Mermaid SVGs immediately via CSS
  await page.getByRole('button', {name: 'Light'}).click()
  await expect(frame.locator('html')).toHaveAttribute('data-color-mode', 'light')
  await expect(diagram.locator('.mermaid-diagram-light svg')).toBeVisible()
  await expect(diagram.locator('.mermaid-diagram-dark svg')).toBeHidden()

  // Composer live preview also renders math formulas and GitHub-enriched Mermaid v13 diagrams without a lingering Loading spinner
  await frame.getByRole('textbox', {name: 'Write a comment'}).fill('Preview test')
  await frame.getByRole('tab', {name: 'Preview'}).click()
  const preview = frame.getByRole('tabpanel', {name: 'Preview'})
  await expect(preview.locator('mjx-container[data-math-rendered="true"] svg')).toHaveCount(1)
  await expect(preview.locator('figure[data-mermaid-diagram="true"] .mermaid-diagram-light svg')).toBeVisible()
  await expect(preview.locator('figure[data-mermaid-diagram="true"] .mermaid-diagram-light')).toContainText('Live')
  await expect(preview.locator('section[data-type="mermaid"], .js-render-enrichment-loader, .octospinner')).toHaveCount(
    0,
  )
  await expect(preview).not.toContainText('Loading')
  expect(fonts()).toEqual([])
})

test('renders permalink code snippets, retargeted links, email toggles, task lists, and copy buttons', async ({
  context,
  page,
}) => {
  await context.addInitScript(() => {
    const writes: string[] = []
    ;(window as unknown as {__clipboardWrites?: string[]}).__clipboardWrites = writes
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          writes.push(text)
        },
      },
    })
  })
  await embedPage(page)

  const info = {hasNextPage: false, endCursor: null}
  const richHtml = [
    '<p>Read <a href="https://example.com/docs">external docs</a> or footnote<sup><a href="#user-content-fn-1" id="user-content-fnref-1">1</a></sup>.</p>',
    '<ul class="contains-task-list"><li class="task-list-item"><input type="checkbox" disabled checked class="task-list-item-checkbox"> Done item</li><li class="task-list-item"><input type="checkbox" disabled class="task-list-item-checkbox"> Open item</li></ul>',
    '<p>Injected input: <input type="text" value="nope"></p>',
    '<div class="Box Box--condensed my-2"><div class="Box-header f6"><p class="mb-0 text-bold"><a href="https://github.com/author/journal/blob/abc1234/src/app.ts#L42">src/app.ts</a></p><p class="mb-0 color-fg-muted">Line 42 in <a class="commit-tease-sha" href="/author/journal/commit/abc1234">abc1234</a></p></div><div class="Box-body p-0 blob-wrapper blob-wrapper-embedded"><table class="highlight tab-size js-file-line-container"><tbody><tr><td id="L42" class="blob-num js-line-number" data-line-number="42"></td><td id="LC42" class="blob-code blob-code-inner js-file-line">const answer = 42</td></tr></tbody></table></div></div>',
    '<div class="highlight highlight-source-ts"><pre><code>const greet = "hello"</code></pre></div>',
    '<div class="email-fragment">Thanks!</div><span class="email-hidden-toggle"><a href="#">…</a></span><div class="email-hidden-reply"><div class="email-quoted-reply">On Apr 1, author wrote: &gt; Original</div></div>',
    '<section class="footnotes"><ol><li id="user-content-fn-1"><p>Footnote body.</p></li></ol></section>',
  ].join('')

  await context.route('**/api/thread?*', route =>
    route.fulfill({
      json: {
        login: null,
        origin: 'https://blog.example',
        thread: {
          id: 'thread',
          url: 'https://github.com/author/journal/discussions/1',
          locked: false,
          upvoteCount: 0,
          viewerHasUpvoted: false,
          viewerCanUpvote: true,
          reactionGroups: [],
          comments: {
            totalCount: 1,
            pageInfo: info,
            nodes: [
              {
                id: 'c-html',
                url: 'https://github.com/author/journal/discussions/1#discussioncomment-1',
                createdAt: '2026-04-01T12:00:00Z',
                author: {
                  login: 'author',
                  avatarUrl: 'https://avatars.githubusercontent.com/u/1?v=4',
                  url: 'https://github.com/author',
                },
                authorAssociation: 'OWNER',
                bodyHTML: richHtml,
                reactionGroups: [],
                isMinimized: false,
                replies: {totalCount: 0, pageInfo: info, nodes: []},
              },
            ],
          },
        },
      },
    }),
  )

  await page.goto(article)
  const frame = page.frameLocator('iframe')
  const card = frame.locator('article').first()

  // External link & rewritten commit SHA target="_top" + rel; footnote stays in-document
  const extLink = card.getByRole('link', {name: 'external docs'})
  await expect(extLink).toHaveAttribute('target', '_top')
  await expect(extLink).toHaveAttribute('rel', 'noopener noreferrer nofollow')
  const shaLink = card.locator('a.commit-tease-sha')
  await expect(shaLink).toHaveAttribute('href', 'https://github.com/author/journal/commit/abc1234')
  await expect(shaLink).toHaveAttribute('target', '_top')
  const fnLink = card.locator('a[href="#user-content-fn-1"]')
  await expect(fnLink).not.toHaveAttribute('target', '_top')

  // Task list checkboxes preserved and disabled; text input stripped
  const checkboxes = card.locator('input[type="checkbox"].task-list-item-checkbox')
  await expect(checkboxes).toHaveCount(2)
  await expect(checkboxes.first()).toBeDisabled()
  await expect(checkboxes.first()).toBeChecked()
  await expect(card.locator('input[type="text"]')).toHaveCount(0)

  // Permalink snippet styles (line-number pseudo-element & zero table striping, no copy button)
  const lineCell = card.locator('.blob-num[data-line-number="42"]')
  await expect(lineCell).toBeVisible()
  const beforeContent = await lineCell.evaluate(el => getComputedStyle(el, '::before').content)
  expect(beforeContent).toContain('42')
  await expect(card.locator('.blob-wrapper .copy-btn')).toHaveCount(0)

  // Email hidden reply toggle
  const hiddenReply = card.locator('.email-hidden-reply')
  await expect(hiddenReply).toBeHidden()
  const emailToggle = card.locator('.email-hidden-toggle a')
  await emailToggle.click()
  await expect(hiddenReply).toBeVisible()
  await expect(emailToggle).toHaveAttribute('aria-expanded', 'true')

  // Code block copy button copies text & announces Copied
  const codeBlock = card.locator('.code-block')
  await codeBlock.hover()
  const copyBtn = codeBlock.getByRole('button', {name: 'Copy ts code'})
  await copyBtn.click()
  await expect(copyBtn).toHaveAttribute('data-copied', '')
  await expect(codeBlock.locator('[role="status"]')).toHaveText(/Copied/)
  const copiedTexts = await card.evaluate(() => (window as unknown as {__clipboardWrites?: string[]}).__clipboardWrites)
  expect(copiedTexts).toEqual(['const greet = "hello"'])
})

test('supports front/back pagination, NEWEST tail, tombstones, badges, reply expansion, create-on-reaction, and embed metadata', async ({
  context,
  page,
}) => {
  const hosted = 'https://comments.example/thread/?' + query
  await page.route(article, route =>
    route.fulfill({
      contentType: 'text/html',
      body:
        '<iframe title="Comments" src="' +
        hosted +
        '&embed=1" style="width:100%;border:0"></iframe><script>window.__meta=[];window.__errs=[];addEventListener("message", e=>{if(e.data.type==="metadata")window.__meta.push(e.data.discussion);if(e.data.type==="error")window.__errs.push(e.data.message);if(e.data.type==="ready"){e.source.postMessage({v:1,type:"article",metadata:{title:"First",description:"Summary"}},e.origin);e.source.postMessage({v:1,type:"theme",theme:"light"},e.origin)}})</script>',
    }),
  )

  const makeComment = (i: number, overrides: Record<string, unknown> = {}) => ({
    id: `c-${i}`,
    url: `https://github.com/author/journal/discussions/1#discussioncomment-${i}`,
    createdAt: `2026-04-01T12:00:${String(i).padStart(2, '0')}Z`,
    lastEditedAt: null,
    deletedAt: null,
    author: {
      login: i === 2 ? 'reader' : `user-${i}`,
      avatarUrl: 'https://avatars.githubusercontent.com/u/1?v=4',
      url: `https://github.com/user-${i}`,
    },
    authorAssociation: i === 2 ? 'MEMBER' : i === 45 ? 'CONTRIBUTOR' : 'NONE',
    viewerDidAuthor: i === 2,
    bodyHTML: `<p>Comment number ${i}</p>`,
    upvoteCount: 0,
    viewerHasUpvoted: false,
    viewerCanUpvote: true,
    reactionGroups: [],
    isMinimized: false,
    replies: {totalCount: 0, pageInfo: {hasNextPage: false, endCursor: null}, nodes: []},
    ...overrides,
  })

  let createdByReaction = false
  let reactionMetadata: unknown = null

  await context.route('**/api/thread?*', route => {
    const reqUrl = new URL(route.request().url())
    const data = route.request().postDataJSON()

    if (data?.action === 'reaction') {
      createdByReaction = true
      reactionMetadata = data.metadata ?? null
      return route.fulfill({json: {ok: true}})
    }
    if (data?.action === 'comment') {
      return route.fulfill({
        json: {ok: true, comment: makeComment(46, {viewerDidAuthor: true, bodyHTML: `<p>${data.body}</p>`})},
      })
    }
    if (reqUrl.searchParams.get('parent') === 'c-1' && reqUrl.searchParams.get('replyBefore') === 'r-cur-2') {
      return route.fulfill({
        json: {
          totalCount: 2,
          pageInfo: {hasNextPage: false, hasPreviousPage: false, startCursor: null, endCursor: 'r-cur-1'},
          nodes: [
            {
              id: 'r-1',
              createdAt: '2026-04-01T12:01:00Z',
              author: {login: 'old-replier', avatarUrl: 'https://avatars.githubusercontent.com/u/3?v=4'},
              authorAssociation: 'FIRST_TIME_CONTRIBUTOR',
              bodyHTML: '<p>Earlier reply</p>',
              reactionGroups: [],
              isMinimized: false,
            },
          ],
        },
      })
    }
    if (reqUrl.searchParams.get('before') === 'c-31') {
      expect(reqUrl.searchParams.get('limit')).toBe('15')
      return route.fulfill({
        json: {
          login: 'reader',
          origin: 'https://blog.example',
          thread: {
            id: 'thread',
            url: 'https://github.com/author/journal/discussions/1',
            locked: false,
            comments: {
              totalCount: 45,
              pageInfo: {hasNextPage: true, hasPreviousPage: true, startCursor: 'c-16', endCursor: 'c-30'},
              nodes: Array.from({length: 15}, (_, idx) => makeComment(idx + 16)),
            },
          },
        },
      })
    }

    if (!createdByReaction) {
      return route.fulfill({json: {login: 'reader', origin: 'https://blog.example', thread: null}})
    }

    const headNodes = Array.from({length: 15}, (_, idx) => {
      const i = idx + 1
      if (i === 1) {
        return makeComment(1, {
          deletedAt: '2026-04-02T00:00:00Z',
          replies: {
            totalCount: 2,
            pageInfo: {hasNextPage: false, hasPreviousPage: true, startCursor: 'r-cur-2', endCursor: 'r-cur-2'},
            nodes: [
              {
                id: 'r-2',
                createdAt: '2026-04-01T12:02:00Z',
                author: {login: 'replier', avatarUrl: 'https://avatars.githubusercontent.com/u/4?v=4'},
                authorAssociation: 'NONE',
                bodyHTML: '<p>Latest reply</p>',
                reactionGroups: [],
                isMinimized: false,
              },
            ],
          },
        })
      }
      if (i === 2) return makeComment(2, {lastEditedAt: '2026-04-01T13:00:00Z'})
      return makeComment(i)
    })
    const tailNodes = Array.from({length: 15}, (_, idx) => makeComment(idx + 31))

    return route.fulfill({
      json: {
        login: 'reader',
        origin: 'https://blog.example',
        thread: {
          id: 'thread',
          url: 'https://github.com/author/journal/discussions/1',
          locked: false,
          upvoteCount: 0,
          viewerHasUpvoted: false,
          viewerCanUpvote: true,
          reactionGroups: [{content: 'HEART', viewerHasReacted: true, reactors: {totalCount: 1}}],
          comments: {
            totalCount: 45,
            pageInfo: {hasNextPage: true, hasPreviousPage: false, startCursor: 'c-1', endCursor: 'c-15'},
            nodes: headNodes,
          },
          tailComments: {
            totalCount: 45,
            pageInfo: {hasNextPage: false, hasPreviousPage: true, startCursor: 'c-31', endCursor: 'c-45'},
            nodes: tailNodes,
          },
        },
      },
    })
  })

  await page.goto(article)
  const frame = page.frameLocator('iframe')

  // First reaction on null thread creates the discussion with article metadata
  await frame.getByRole('button', {name: 'Add reaction'}).first().click()
  await frame.getByRole('menuitemcheckbox', {name: 'Heart'}).click()
  await expect.poll(() => reactionMetadata).toEqual({title: 'First', description: 'Summary'})

  // Deleted parent tombstone preserves replies; upward reply expansion prepends earlier reply
  const firstCard = frame.locator('article').first()
  await expect(firstCard).toContainText('This comment was deleted.')
  await expect(firstCard).toContainText('Latest reply')
  await firstCard.getByRole('button', {name: 'Show 1 previous reply'}).click()
  await expect(firstCard).toContainText('Earlier reply')

  // Second card displays edited indicator, Member badge, and viewer attribute while keeping the gray card border
  const secondCard = frame.locator('article').nth(1)
  const thirdCard = frame.locator('article').nth(2)
  await expect(secondCard).toContainText('edited')
  await expect(secondCard).toContainText('Member')
  await expect(secondCard).toHaveAttribute('data-viewer-authored', 'true')
  const expectedBorderColor = await thirdCard.evaluate(el => getComputedStyle(el).borderTopColor)
  await expect(secondCard).toHaveCSS('border-top-color', expectedBorderColor)

  // Header shows comment + reply count; 15 oldest + 15 hidden items + 15 newest on first screen
  await expect(frame.getByRole('link', {name: '45 comments'})).toBeVisible()
  await expect(frame.locator('h1')).toContainText('2 replies')
  await expect(frame.locator('article')).toHaveCount(30)
  await expect(frame.getByRole('button', {name: /15 hidden items/})).toBeVisible()

  // Newest shows comment 45 at top and comment 1 at bottom, then loads before=c-31&limit=15
  await frame.getByRole('button', {name: 'Newest'}).click()
  await expect(frame.locator('article').first()).toContainText('Comment number 45')
  await expect(frame.locator('article').first()).toContainText('Contributor')
  await expect(frame.locator('article').last()).toContainText('This comment was deleted.')

  await frame.getByRole('button', {name: /15 hidden items/}).click()
  await expect(frame.getByText('Comment number 25')).toBeVisible()
  await expect(frame.locator('article')).toHaveCount(45)

  // Posting a new comment inserts it in place without losing loaded middle items
  await frame.getByRole('textbox', {name: 'Write a comment'}).fill('Fresh comment 46')
  await frame.getByRole('button', {name: 'Comment', exact: true}).click()
  await expect(frame.locator('article').first()).toContainText('Fresh comment 46')
  await expect(frame.getByText('Comment number 25')).toBeVisible()

  // Parent received metadata messages
  const metaList = await page.evaluate(() => (window as unknown as {__meta: unknown[]}).__meta)
  expect(metaList.length).toBeGreaterThanOrEqual(2)
  expect(metaList.at(-1)).toMatchObject({id: 'thread', commentCount: 46, reactionCount: 1})
})

test('renders <= 30 comments without a gap, respects inputPosition=top and order=newest, and emits error messages', async ({
  context,
  page,
}) => {
  const hosted = 'https://comments.example/thread/?' + query + '&inputPosition=top&order=newest'
  await page.route(article, route =>
    route.fulfill({
      contentType: 'text/html',
      body:
        '<iframe title="Comments" src="' +
        hosted +
        '&embed=1" style="width:100%;border:0"></iframe><script>window.__errs=[];addEventListener("message", e=>{if(e.data.type==="error")window.__errs.push(e.data.message);if(e.data.type==="ready")e.source.postMessage({v:1,type:"theme",theme:"light"},e.origin)})</script>',
    }),
  )
  await context.route('**/api/thread?*', route => {
    const data = route.request().postDataJSON()
    if (data?.action === 'comment') {
      return route.fulfill({status: 502, json: {error: 'Upstream failed'}})
    }
    return route.fulfill({
      json: {
        login: 'reader',
        origin: 'https://blog.example',
        thread: {
          id: 'thread',
          url: 'https://github.com/author/journal/discussions/1',
          locked: false,
          comments: {
            totalCount: 25,
            pageInfo: {hasNextPage: false, endCursor: 'c-25'},
            nodes: Array.from({length: 25}, (_, idx) => {
              const i = idx + 1
              return {
                id: `c-${i}`,
                createdAt: `2026-04-01T12:00:${String(i).padStart(2, '0')}Z`,
                author: {login: `user-${i}`, avatarUrl: 'https://avatars.githubusercontent.com/u/1?v=4'},
                bodyHTML: `<p>Comment ${i}</p>`,
                reactionGroups: [],
                isMinimized: false,
                replies: {totalCount: 0, pageInfo: {hasNextPage: false, endCursor: null}, nodes: []},
              }
            }),
          },
        },
      },
    })
  })

  await page.goto(article)
  const frame = page.frameLocator('iframe')

  // All 25 comments render with no LoadMore divider, Newest pre-selected, and top reaction bar present
  await expect(frame.locator('article')).toHaveCount(25)
  await expect(frame.getByRole('button', {name: /hidden item/})).toHaveCount(0)
  await expect(frame.getByRole('button', {name: 'Add reaction'})).toHaveCount(26)
  await expect(frame.getByRole('button', {name: 'Newest'})).toHaveAttribute('aria-pressed', 'true')
  await expect(frame.locator('article').first()).toContainText('Comment 25')

  const headingBox = await frame.getByRole('heading', {name: 'Add a comment'}).boundingBox()
  const firstCardBox = await frame.locator('article').first().boundingBox()
  expect(headingBox!.y).toBeLessThan(firstCardBox!.y)

  await frame.getByRole('textbox', {name: 'Write a comment'}).fill('Trigger error')
  await frame.getByRole('button', {name: 'Comment', exact: true}).click()
  await expect
    .poll(() => page.evaluate(() => (window as unknown as {__errs: string[]}).__errs))
    .toEqual(['Upstream failed'])
})

for (const blocked of [false, true]) {
  test(
    blocked
      ? 'offers alternatives when the embedded cookie is blocked'
      : 'signs in from a separate tab and updates only the originating iframe',
    async ({page, context, browserName}) => {
      let exchanged = false
      await embedPage(page)
      let challenge = ''
      const code = 'a'.repeat(43)
      await context.route('**/api/thread?*', async route => {
        const cookies = await route.request().headerValue('cookie')
        // WebKit doesn't persist Set-Cookie from intercepted responses. Simulate the viewer there.
        const recognized = browserName === 'webkit' ? exchanged : cookies?.includes('__Host-slug-embed=session')
        const login = !blocked && recognized ? 'reader' : null
        await route.fulfill({json: {login, origin: 'https://blog.example', thread: null}})
      })
      await context.route('**/auth/login?*', route => {
        challenge = new URL(route.request().url()).searchParams.get('challenge')!
        return route.fulfill({
          contentType: 'text/html',
          body: `<!DOCTYPE html><script>
      document.documentElement.dataset.exchange='${code}'
      opener.postMessage('auth-ready',location.origin)
    </script>`,
        })
      })
      await context.route('**/auth/exchange*', async route => {
        const data = route.request().postDataJSON()
        expect(data.code).toBe(code)
        expect((await import('node:crypto')).createHash('sha256').update(data.verifier).digest('base64url')).toBe(
          challenge,
        )
        exchanged = true
        await route.fulfill({
          json: {ok: true},
          headers: {'set-cookie': '__Host-slug-embed=session; Path=/; Secure; HttpOnly; SameSite=None; Partitioned'},
        })
      })
      await page.goto(article)
      const frame = page.frameLocator('iframe')
      const opened = context.waitForEvent('page')
      await frame.getByRole('button', {name: 'Sign in with GitHub'}).click()
      const tab = await opened
      if (blocked) {
        await expect(frame.locator('main [role=alert]')).toContainText('blocked the embedded session')
        await expect(frame.getByRole('button', {name: 'Use my signed-in session'})).toBeEnabled()
      } else {
        await expect(frame.getByRole('textbox', {name: 'Write a comment'})).toBeEnabled()
      }
      expect(exchanged).toBe(true)
      await expect.poll(() => tab.isClosed()).toBe(true)
      expect(page.url()).toBe(article)
    },
  )
}

test('keeps the hosted thread available if opening a sign-in tab is blocked', async ({page, context}) => {
  await embedPage(page)
  await context.addInitScript(() => {
    window.open = () => null
  })
  await context.route('**/api/thread?*', route =>
    route.fulfill({json: {login: null, origin: 'https://blog.example', thread: null}}),
  )
  await page.goto(article)
  const frame = page.frameLocator('iframe')
  await frame.getByRole('button', {name: 'Sign in with GitHub'}).click()
  await expect(frame.locator('main [role=alert]')).toContainText('Allow new tabs')
  await expect(frame.getByRole('link', {name: 'Continue on the thread page'})).toBeVisible()
})

test('allows parent-page mouse wheel scrolling over embedded Mermaid diagrams while preserving modifier zoom', async ({
  context,
  page,
}) => {
  const hosted = 'https://comments.example/thread/?' + query
  await page.route(article, route =>
    route.fulfill({
      contentType: 'text/html',
      body:
        '<div style="height:100px">Top</div>' +
        '<iframe id="comments-frame" title="Comments" src="' +
        hosted +
        '&embed=1" style="width:100%;border:0;display:block"></iframe>' +
        '<div style="height:1200px">Bottom</div>' +
        '<script>addEventListener("message", e=>{const frame=document.getElementById("comments-frame");if(e.data.type==="resize")frame.style.height=Math.ceil(e.data.height)+"px";if(e.data.type==="ready")e.source.postMessage({v:1,type:"theme",theme:"light"},e.origin)})</script>',
    }),
  )

  const info = {hasNextPage: false, endCursor: null}
  await context.route('**/api/thread?*', route =>
    route.fulfill({
      json: {
        login: null,
        origin: 'https://blog.example',
        thread: {
          id: 'thread',
          url: 'https://github.com/author/journal/discussions/1',
          locked: false,
          upvoteCount: 0,
          viewerHasUpvoted: false,
          viewerCanUpvote: true,
          reactionGroups: [],
          comments: {
            totalCount: 1,
            pageInfo: info,
            nodes: [
              {
                id: 'c-mermaid',
                url: 'https://github.com/author/journal/discussions/1#discussioncomment-1',
                createdAt: '2026-04-01T12:00:00Z',
                author: {
                  login: 'author',
                  avatarUrl: 'https://avatars.githubusercontent.com/u/1?v=4',
                  url: 'https://github.com/author',
                },
                authorAssociation: 'OWNER',
                bodyHTML:
                  '<div class="highlight highlight-source-mermaid"><pre class="notranslate">graph LR\n  Reader[Reader] --&gt; Discussion[Discussion]</pre></div>',
                upvoteCount: 0,
                viewerHasUpvoted: false,
                viewerCanUpvote: true,
                isMinimized: false,
                reactionGroups: [],
                replies: {totalCount: 0, pageInfo: info, nodes: []},
              },
            ],
          },
        },
      },
    }),
  )

  await page.goto(article)
  const frame = page.frameLocator('iframe')
  const diagram = frame.locator('figure[data-mermaid-diagram="true"][data-mermaid-interactive="true"]')
  await expect(diagram).toBeVisible()
  await expect.poll(() => frame.locator('html').evaluate(el => el.scrollHeight <= window.innerHeight)).toBe(true)

  const viewport = diagram.locator('.mermaid-diagram-viewport')
  // Parent scrolling alone could also mean the wheel missed the iframe.
  // Observe both gestures inside the frame without canceling either one.
  await viewport.evaluate(element => {
    window.addEventListener(
      'wheel',
      event => {
        if (event.composedPath().includes(element)) {
          element.dataset.wheel = event.defaultPrevented ? 'prevented' : 'allowed'
        }
      },
      {passive: true},
    )
  })
  await viewport.hover()
  const before = await page.evaluate(() => window.scrollY)
  await page.mouse.wheel(0, 120)
  await expect(viewport).toHaveAttribute('data-wheel', 'allowed')
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(before)
  await expect(diagram).toHaveAttribute('data-mermaid-zoom', '1')

  await viewport.hover()
  await page.keyboard.down('Control')
  try {
    await page.mouse.wheel(0, -120)
    await expect(viewport).toHaveAttribute('data-wheel', 'prevented')
    await expect(diagram).toHaveAttribute('data-mermaid-zoom', '1.15')
  } finally {
    await page.keyboard.up('Control')
  }
})

test('shows light and dark Mona loading GIFs according to color mode', async ({page}) => {
  let releaseThread!: () => void
  const threadGate = new Promise<void>(resolve => {
    releaseThread = resolve
  })
  await page.route('**/api/thread?*', async route => {
    await threadGate
    return route.fulfill({json: {login: null, origin: 'https://blog.example', thread: null}})
  })

  await page.emulateMedia({colorScheme: 'light'})
  await page.goto('/thread/?' + query)

  const status = page.getByRole('status')
  const lightGif = status.locator('img[src="https://github.githubassets.com/images/mona-loading-default.gif"]')
  const darkGif = status.locator('img[src="https://github.githubassets.com/images/mona-loading-dark.gif"]')

  await expect(status).toBeVisible()
  await expect(status).toContainText('Loading comments...')
  await expect(lightGif).toBeVisible()
  await expect(darkGif).toBeHidden()

  await page.emulateMedia({colorScheme: 'dark'})
  await expect(lightGif).toBeHidden()
  await expect(darkGif).toBeVisible()

  await page.locator('html').evaluate(el => {
    el.dataset.colorMode = 'light'
  })
  await expect(lightGif).toBeVisible()
  await expect(darkGif).toBeHidden()

  await page.locator('html').evaluate(el => {
    el.dataset.colorMode = 'dark'
  })
  await expect(lightGif).toBeHidden()
  await expect(darkGif).toBeVisible()

  releaseThread()
  await expect(status).toBeHidden()
})
