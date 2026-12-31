import {expect, test} from '@playwright/test'
import {ports} from '../../../scripts/worktree-ports'

const BASE = '/journal'
const sectionsOrigin = `http://127.0.0.1:${ports.sectionsTest}`

test.describe('B4 & B6 · JS-disabled static rendering, routing, and metadata', () => {
  test.use({javaScriptEnabled: false})

  test('serves /posts directory, slashless leaf Unicode/%2F/%41/A articles, 404, Mermaid, MathJax, and exact meta tags with JS disabled', async ({
    page,
    request,
    baseURL,
  }) => {
    // Track every request to guarantee zero Worker or GitHub API calls when comments: false
    const requests: string[] = []
    page.on('request', req => requests.push(req.url()))

    // /journal/posts redirects 301 -> /journal/posts/
    const postsNoSlash = await request.get(`${BASE}/posts`, {maxRedirects: 0})
    expect(postsNoSlash.status()).toBe(301)
    expect(postsNoSlash.headers()['location']).toBe(`${BASE}/posts/`)

    // Slashless leaf article returns 200 directly with NO redirect
    const unicodeLeaf = await request.get(`${BASE}/posts/%E7%8C%AB%20100%25`, {maxRedirects: 0})
    expect(unicodeLeaf.status()).toBe(200)

    const pct2fLeaf = await request.get(`${BASE}/posts/%252F`, {maxRedirects: 0})
    expect(pct2fLeaf.status()).toBe(200)
    expect(await pct2fLeaf.text()).toContain('Distinct %2F post.')

    const pct41Leaf = await request.get(`${BASE}/posts/%2541`, {maxRedirects: 0})
    expect(pct41Leaf.status()).toBe(200)
    expect(await pct41Leaf.text()).toContain('Distinct %41 post.')

    const plainALeaf = await request.get(`${BASE}/posts/A`, {maxRedirects: 0})
    expect(plainALeaf.status()).toBe(200)
    expect(await plainALeaf.text()).toContain('Distinct A post.')

    // Missing article returns 404 with custom 404 page
    const missing = await request.get(`${BASE}/posts/does-not-exist`)
    expect(missing.status()).toBe(404)
    expect(await missing.text()).toContain('404 · Page not found')

    // Load rich Unicode post with JS disabled and inspect rendered content + metadata
    await page.goto(`${BASE}/posts/%E7%8C%AB%20100%25`)
    await expect(page.locator('h1')).toContainText('猫 100% Rich Article')
    await expect(page.locator('figure[data-mermaid-diagram="true"] svg').first()).toBeVisible()
    await expect(page.locator('mjx-container svg').first()).toBeVisible()
    await expect(page.locator('img[alt="Exact Diagram Alt"]')).toBeVisible()
    await expect(page.locator('.markdown-alert-note .markdown-alert-title svg.octicon')).toBeVisible()
    await expect(page.locator('code .ml-1.d-inline-block.border.circle.color-border-subtle')).toBeVisible()
    await expect(page.locator('h1 a.anchor svg.octicon-link')).toHaveCount(1)
    await expect(page.locator('iframe')).toHaveCount(0)

    // Canonical + all 3 description meta tags match exact authored description
    const expectedDesc = 'Authored "quoted" & Unicode 猫 description'
    expect(await page.locator('link[rel="canonical"]').getAttribute('href')).toBe(
      'https://octo.github.io/journal/posts/%E7%8C%AB%20100%25',
    )
    expect(await page.locator('meta[name="description"]').getAttribute('content')).toBe(expectedDesc)
    expect(await page.locator('meta[property="og:description"]').getAttribute('content')).toBe(expectedDesc)
    expect(await page.locator('meta[name="twitter:description"]').getAttribute('content')).toBe(expectedDesc)

    // Zero external API or Worker requests
    expect(requests.every(u => u.startsWith(`${baseURL}/`))).toBe(true)
  })
})

test.describe('U1 & U2 · Responsive shell (390/768/1012/1280), sticky identity, keyboard & a11y', () => {
  test('matches responsive breakpoints, rail widths, tab order, badges, sticky identity, and zero horizontal overflow', async ({
    page,
  }) => {
    // 1. Desktop 1280 px
    await page.setViewportSize({width: 1280, height: 800})
    await page.goto(`${BASE}/`)

    const tabs = page.locator('nav[aria-label="Primary"] a[data-nav-tab]')
    await expect(tabs).toHaveCount(2)
    await expect(tabs.nth(0)).toContainText('Home')
    await expect(tabs.nth(0)).toHaveAttribute('aria-current', 'page')
    await expect(tabs.nth(1)).toContainText('Posts')
    await expect(tabs.nth(1).locator('[data-component="counter"] [aria-hidden="true"]')).toHaveText('10')

    // Rail width 296 px at 1280 px, centered container <= 1280 px
    const rail1280 = await page.locator('[data-identity-rail="true"]').boundingBox()
    expect(Math.round(rail1280!.width)).toBe(296)
    await expect(page.locator('[data-license-footer="true"]')).toBeVisible()

    // Profile README card renders above Pinned showcase with GitHub breadcrumb link and rewritten relative links
    const profileReadme = page.locator('[data-profile-readme="true"]')
    const showcase = page.locator('[data-showcase-mode="pinned"]')
    await expect(profileReadme).toBeVisible()
    await expect(showcase).toBeVisible()
    await expect(profileReadme).toHaveAttribute('data-profile-readme-repo', 'octo/octo')
    await expect(profileReadme.locator('header a')).toHaveAttribute(
      'href',
      'https://github.com/octo/octo/blob/main/README.md',
    )
    await expect(profileReadme.locator('header a')).toContainText('octo')
    await expect(profileReadme.locator('header a')).toContainText('README.md')
    await expect(profileReadme.locator('a[href="https://github.com/octo/octo/blob/main/notes.md"]')).toHaveText('notes')
    const profileReadmeBox = await profileReadme.boundingBox()
    const showcaseBox = await showcase.boundingBox()
    expect(profileReadmeBox!.y + profileReadmeBox!.height).toBeLessThanOrEqual(showcaseBox!.y + 1)

    // Pronouns, desktop avatar status badge (collapsed 38px circle -> expands on hover), and GitHub Profile contact/social order
    await expect(page.locator('[data-profile-pronouns="true"]')).toContainText('they/them')
    const avatarStatus = page.locator('[data-profile-status="avatar"]')
    await expect(avatarStatus).toBeVisible()
    await expect(avatarStatus).toHaveAttribute('data-status-busy', 'true')
    await expect(avatarStatus).toContainText('🎯')
    await expect(page.locator('[data-profile-status="mobile"]')).toBeHidden()
    const collapsedStatusBox = await avatarStatus.boundingBox()
    expect(Math.round(collapsedStatusBox!.width)).toBe(38)
    await avatarStatus.hover()
    await expect.poll(async () => Math.round((await avatarStatus.boundingBox())?.width ?? 0)).toBeGreaterThan(120)
    await expect(avatarStatus).toContainText('Focusing on static blogs 🚀')
    await page.mouse.move(0, 0)

    const profileItems = page.locator('[data-profile-sidebar="true"] li')
    await expect(profileItems).toHaveCount(9)
    await expect(profileItems.nth(0)).toHaveText('@octo')
    await expect(profileItems.nth(1)).toHaveText('@slug-org')
    await expect(profileItems.nth(2)).toHaveText('Shanghai')
    await expect(profileItems.nth(3)).toHaveText('octo@example.com')
    await expect(profileItems.nth(4)).toHaveText('octo.example.com')
    await expect(profileItems.nth(5)).toHaveAttribute('data-social-provider', 'bluesky')
    await expect(profileItems.nth(5).locator('a')).toHaveAttribute('aria-label', '@octo.bsky.social (Bluesky)')
    await expect(profileItems.nth(6)).toHaveAttribute('data-social-provider', 'mastodon')
    await expect(profileItems.nth(6).locator('a')).toHaveAttribute('aria-label', '@octo@fosstodon.org (Mastodon)')
    await expect(profileItems.nth(7)).toHaveAttribute('data-social-provider', 'twitter')
    await expect(profileItems.nth(7).locator('a')).toHaveAttribute('aria-label', '@octo (X)')
    await expect(profileItems.nth(8)).toHaveAttribute('data-social-provider', 'linkedin')
    await expect(profileItems.nth(8).locator('a')).toHaveAttribute('aria-label', 'in/octo (LinkedIn)')

    // Scroll down past avatar sentinel -> sticky nav + compact identity appear
    await page.evaluate(() => window.scrollTo(0, 700))
    await expect(page.locator('[data-compact-identity="true"]')).toBeVisible()
    await expect(page.locator('[data-nav-stuck="true"]')).toBeVisible()

    // Scroll back to top -> compact identity disappears
    await page.evaluate(() => window.scrollTo(0, 0))
    await expect(page.locator('[data-compact-identity="true"]')).toHaveCount(0)

    // 2. 1012 px -> rail stays 296 px
    await page.setViewportSize({width: 1012, height: 800})
    const rail1012 = await page.locator('[data-identity-rail="true"]').boundingBox()
    expect(Math.round(rail1012!.width)).toBe(296)

    // 3. 768 px -> rail shrinks to 256 px
    await page.setViewportSize({width: 768, height: 800})
    const rail768 = await page.locator('[data-identity-rail="true"]').boundingBox()
    expect(Math.round(rail768!.width)).toBe(256)

    // 4. 390 px -> collapsed rail, profile license hidden, mobile status pill visible, zero horizontal page overflow
    await page.setViewportSize({width: 390, height: 844})
    await expect(page.locator('[data-license-footer="true"]')).toBeHidden()
    await expect(page.locator('[data-profile-status="avatar"]')).toBeHidden()
    await expect(page.locator('[data-profile-status="mobile"]')).toBeVisible()
    await expect(page.locator('[data-profile-status="mobile"]')).toContainText('Focusing on static blogs 🚀')
    const overflowOverview390 = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)
    expect(overflowOverview390).toBe(true)

    await page.goto(`${sectionsOrigin}/journal/`)
    // Narrow More overflow menu keyboard interaction + Escape focus restoration (U2)
    const moreBtn = page.locator('button[data-component="overflow-menu-button"]')
    await expect(moreBtn).toBeVisible()
    await moreBtn.focus()
    await page.keyboard.press('Enter')
    await expect(page.locator('[role="menu"]')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.locator('[role="menu"]')).toHaveCount(0)
    await expect(moreBtn).toBeFocused()

    // Post detail at 390 px with wide table + code block -> zero page-level horizontal overflow & Posts tab active
    await page.goto(`${BASE}/posts/%E7%8C%AB%20100%25`)
    const overflowDetail390 = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)
    expect(overflowDetail390).toBe(true)
    await expect(page.locator('a[data-nav-tab="posts"]')).toHaveAttribute('aria-current', 'location')
  })

  test('supports keyboard arrow navigation across tabs and suppresses decorative animations under reduced motion', async ({
    page,
  }) => {
    await page.emulateMedia({reducedMotion: 'reduce'})
    await page.setViewportSize({width: 1280, height: 800})
    await page.goto(`${BASE}/`)

    const firstTab = page.locator('nav[aria-label="Primary"] a[data-nav-tab="home"]')
    await firstTab.focus()
    await page.keyboard.press('ArrowRight')
    await expect(page.locator('nav[aria-label="Primary"] a[data-nav-tab="posts"]')).toBeFocused()
    await page.keyboard.press('ArrowRight')
    await expect(page.locator('nav[aria-label="Primary"] a[data-nav-tab="home"]')).toBeFocused()
    await page.keyboard.press('ArrowLeft')
    await expect(page.locator('nav[aria-label="Primary"] a[data-nav-tab="posts"]')).toBeFocused()

    // Under prefers-reduced-motion: reduce, the theme toggle orb has no transition animation
    const transitionDuration = await page
      .locator('[data-theme-toggle="true"] svg')
      .first()
      .evaluate(el => getComputedStyle(el).transitionDuration)
    expect(transitionDuration).toBe('0s')
  })

  test('collapses the theme artwork SVG into a compact button before primary nav tabs overflow into More', async ({
    page,
  }) => {
    await page.setViewportSize({width: 1280, height: 800})
    await page.goto(`${sectionsOrigin}/journal/`)

    const artworkRoot = page.locator('[data-theme-artwork="true"]')
    const artworkSvg = page.locator('[data-theme-artwork="true"] > svg')
    const toggleBtn = page.locator('[data-theme-toggle="true"]')
    const moreBtn = page.locator('button[data-component="overflow-menu-button"]')

    // 1. Wide desktop (1280 px): decorative SVG artwork is visible and all 6 tabs fit without More
    await expect(artworkRoot).toHaveAttribute('data-compact', 'false')
    await expect(artworkSvg).toBeVisible()
    await expect(toggleBtn).toBeVisible()
    await expect(moreBtn).toBeHidden()

    // 2. Intermediate desktop (880 px): decorative SVG collapses into the compact button FIRST while all 6 tabs remain inline
    await page.setViewportSize({width: 880, height: 800})
    await expect(artworkRoot).toHaveAttribute('data-compact', 'true')
    await expect(artworkSvg).toBeHidden()
    await expect(toggleBtn).toBeVisible()
    await expect(moreBtn).toBeHidden()

    // 3. Narrower desktop (768 px): nav now overflows into More without colliding with the compact theme button
    await page.setViewportSize({width: 768, height: 800})
    await expect(artworkRoot).toHaveAttribute('data-compact', 'true')
    await expect(artworkSvg).toBeHidden()
    await expect(moreBtn).toBeVisible()
    const [moreBox, toggleBox] = await Promise.all([moreBtn.boundingBox(), toggleBtn.boundingBox()])
    expect(moreBox!.x + moreBox!.width).toBeLessThanOrEqual(toggleBox!.x)

    // 4. Widening back to 1280 px restores the full theme artwork SVG and inline tabs cleanly
    await page.setViewportSize({width: 1280, height: 800})
    await expect(artworkRoot).toHaveAttribute('data-compact', 'false')
    await expect(artworkSvg).toBeVisible()
    await expect(moreBtn).toBeHidden()
  })
})

test.describe('U3 · Overview calendar, site-local dates, empty years, future post, and Reset', () => {
  test('filters by year, empty year, populated day, zero-count day, site-local midnight posts, and resets cleanly', async ({
    page,
  }) => {
    await page.setViewportSize({width: 1280, height: 900})
    await page.goto(`${BASE}/`)

    // Initial archive shows ALL 10 admitted posts (including future-dated 2027 post)
    await expect(page.locator('[data-archive-post]')).toHaveCount(10)
    await expect(page.locator('[data-archive-post="future-post"]')).toBeVisible()

    // Rolling calendar heading excludes the future-dated 2027 post (only 2026 posts fall in last year from Nov 2026)
    await expect(page.locator('[data-calendar-heading="true"]')).toContainText('in the last year')
    await expect(page.locator('[data-calendar-heading="true"]')).not.toContainText('10 posts')

    // Select intervening empty year 2024 -> 0 posts + intelligible empty state
    await page.locator('button[data-archive-year="2024"]').click()
    await expect(page.locator('[data-calendar-heading="true"]')).toHaveText('0 posts in 2024')
    await expect(page.locator('[data-archive-empty="true"]')).toContainText('No posts published in 2024.')

    // Select 2025 -> 4 posts (2 on May 10, 1 on May 11 Shanghai, 1 on May 12 Shanghai)
    await page.locator('button[data-archive-year="2025"]').click()
    await expect(page.locator('[data-calendar-heading="true"]')).toHaveText('4 posts in 2025')
    await expect(page.locator('[data-archive-post]')).toHaveCount(4)

    // Verify site-local Asia/Shanghai calendar cells for midnight-straddling posts!
    await expect(page.locator('button[data-calendar-date="2025-05-10"]')).toHaveAttribute('data-calendar-count', '2')
    await expect(page.locator('button[data-calendar-date="2025-05-11"]')).toHaveAttribute('data-calendar-count', '1')
    await expect(page.locator('button[data-calendar-date="2025-05-12"]')).toHaveAttribute('data-calendar-count', '1')

    // Select populated day 2025-05-10 -> shows both same-day posts and excludes May 11/12
    await page.locator('button[data-calendar-date="2025-05-10"]').click()
    await expect(page.locator('[data-archive-post]')).toHaveCount(2)
    await expect(page.locator('[data-archive-post="same-day-morning"]')).toBeVisible()
    await expect(page.locator('[data-archive-post="same-day-evening"]')).toBeVisible()

    // Select zero-count day 2025-06-01 -> shows intelligible zero-day notice plus earlier 2025 posts
    await page.locator('button[data-calendar-date="2025-06-01"]').click()
    await expect(page.locator('[data-archive-day-empty="true"]')).toContainText('No posts published on')
    await expect(page.locator('[data-archive-post]')).toHaveCount(4)

    // Reset restores full initial archive (10 posts) and rolling heading
    await page.locator('[data-archive-reset="true"]').click()
    await expect(page.locator('[data-calendar-heading="true"]')).toContainText('in the last year')
    await expect(page.locator('[data-archive-post]')).toHaveCount(10)
  })
})

test.describe('U4 · Theme persistence, zero first-paint flash, OS Auto tracking, storage denial, and Mermaid themes', () => {
  test('applies saved dark mode before first paint on light OS, cycles Auto/light/dark, follows OS in Auto, and switches Mermaid SVGs', async ({
    page,
  }) => {
    await page.emulateMedia({colorScheme: 'light'})
    await page.setViewportSize({width: 1280, height: 800})
    await page.goto(`${BASE}/posts/%E7%8C%AB%20100%25`)

    // Initially Auto on light OS -> light Mermaid SVG visible, dark hidden
    await expect(page.locator('html')).toHaveAttribute('data-color-mode', 'auto')
    await expect(page.locator('.mermaid-diagram-light')).toBeVisible()
    await expect(page.locator('.mermaid-diagram-dark')).toBeHidden()

    // Interactive Mermaid pan/zoom controls match GitHub's borderless, toolbar-free 3x3 bottom-right layout
    const mermaidFigure = page.locator('figure[data-mermaid-diagram="true"]').first()
    await expect(mermaidFigure).toHaveAttribute('data-mermaid-interactive', 'true')
    await expect(mermaidFigure).toHaveAttribute('data-mermaid-zoom', '1')
    await expect(mermaidFigure.getByRole('toolbar')).toHaveCount(0)
    await expect(mermaidFigure.getByRole('group', {name: 'Diagram controls'})).toBeVisible()
    const mermaidStyle = await mermaidFigure.evaluate(el => {
      const style = getComputedStyle(el)
      return {
        borderTopWidth: style.borderTopWidth,
        borderRightWidth: style.borderRightWidth,
        borderBottomWidth: style.borderBottomWidth,
        borderLeftWidth: style.borderLeftWidth,
        backgroundColor: style.backgroundColor,
      }
    })
    expect(mermaidStyle).toEqual({
      borderTopWidth: '0px',
      borderRightWidth: '0px',
      borderBottomWidth: '0px',
      borderLeftWidth: '0px',
      backgroundColor: 'rgba(0, 0, 0, 0)',
    })
    const [figureBox, upBox, zoomInBox, leftBox, resetBox, rightBox, downBox, zoomOutBox] = await Promise.all([
      mermaidFigure.boundingBox(),
      mermaidFigure.getByRole('button', {name: 'Pan up'}).boundingBox(),
      mermaidFigure.getByRole('button', {name: 'Zoom in'}).boundingBox(),
      mermaidFigure.getByRole('button', {name: 'Pan left'}).boundingBox(),
      mermaidFigure.getByRole('button', {name: 'Reset zoom'}).boundingBox(),
      mermaidFigure.getByRole('button', {name: 'Pan right'}).boundingBox(),
      mermaidFigure.getByRole('button', {name: 'Pan down'}).boundingBox(),
      mermaidFigure.getByRole('button', {name: 'Zoom out'}).boundingBox(),
    ])
    expect(Math.round(upBox!.y)).toBe(Math.round(zoomInBox!.y))
    expect(Math.round(leftBox!.y)).toBe(Math.round(resetBox!.y))
    expect(Math.round(resetBox!.y)).toBe(Math.round(rightBox!.y))
    expect(Math.round(downBox!.y)).toBe(Math.round(zoomOutBox!.y))
    expect(upBox!.y).toBeLessThan(resetBox!.y)
    expect(resetBox!.y).toBeLessThan(downBox!.y)
    expect(leftBox!.x).toBeLessThan(resetBox!.x)
    expect(Math.round(upBox!.x)).toBe(Math.round(resetBox!.x))
    expect(Math.round(downBox!.x)).toBe(Math.round(resetBox!.x))
    expect(resetBox!.x).toBeLessThan(rightBox!.x)
    expect(Math.round(zoomInBox!.x)).toBe(Math.round(rightBox!.x))
    expect(Math.round(zoomOutBox!.x)).toBe(Math.round(rightBox!.x))
    expect(upBox!.y).toBeGreaterThanOrEqual(figureBox!.y)
    expect(zoomOutBox!.y + zoomOutBox!.height).toBeLessThanOrEqual(figureBox!.y + figureBox!.height + 1)
    expect(zoomOutBox!.x + zoomOutBox!.width).toBeLessThanOrEqual(figureBox!.x + figureBox!.width + 1)

    const resetBtn = mermaidFigure.getByRole('button', {name: 'Reset zoom'})
    await expect(resetBtn).toBeDisabled()
    await mermaidFigure.getByRole('button', {name: 'Zoom in'}).click()
    await expect(mermaidFigure).toHaveAttribute('data-mermaid-zoom', '1.33')
    await expect(resetBtn).toBeEnabled()
    await mermaidFigure.getByRole('button', {name: 'Pan right'}).click()
    await expect(mermaidFigure).toHaveAttribute('data-mermaid-pan', '-60,0')
    await resetBtn.click()
    await expect(mermaidFigure).toHaveAttribute('data-mermaid-zoom', '1')
    await expect(mermaidFigure).toHaveAttribute('data-mermaid-pan', '0,0')
    await expect(resetBtn).toBeDisabled()

    // Cycle Auto -> Light -> Dark
    const toggle = page.locator('[data-theme-toggle="true"]')
    await expect(toggle).not.toHaveAttribute('title')
    await expect(page.locator('[data-component="Tooltip"]').filter({hasText: 'Theme:'})).toHaveCount(1)
    await toggle.click()
    await expect(page.locator('html')).toHaveAttribute('data-color-mode', 'light')
    await toggle.click()
    await expect(page.locator('html')).toHaveAttribute('data-color-mode', 'dark')
    await expect(page.locator('.mermaid-diagram-dark')).toBeVisible()
    await expect(page.locator('.mermaid-diagram-light')).toBeHidden()
    const darkMarkdownColor = await page
      .locator('.markdown-body')
      .first()
      .evaluate(el => getComputedStyle(el).color)
    expect(darkMarkdownColor).toBe('rgb(240, 246, 252)')

    // Reload on light OS -> blocking <head> script applies data-color-mode="dark" immediately (zero flash)
    await page.reload({waitUntil: 'domcontentloaded'})
    const initialMode = await page.evaluate(() => document.documentElement.dataset.colorMode)
    expect(initialMode).toBe('dark')
    await expect(page.locator('.mermaid-diagram-dark')).toBeVisible()

    // Cycle Dark -> Auto and switch OS color scheme to dark -> follows OS
    await toggle.click()
    await expect(page.locator('html')).toHaveAttribute('data-color-mode', 'auto')
    await page.emulateMedia({colorScheme: 'dark'})
    await expect(page.locator('.mermaid-diagram-dark')).toBeVisible()
    await expect(toggle).toHaveAttribute('data-effective-theme', 'dark')

    // Overview profile README supports GitHub #gh-light-mode-only and #gh-dark-mode-only image fragments
    await page.goto(`${BASE}/`)
    await expect(page.locator('[data-profile-readme="true"] img[alt="Dark theme emblem"]')).toBeVisible()
    await expect(page.locator('[data-profile-readme="true"] img[alt="Light theme emblem"]')).toBeHidden()
    await page.emulateMedia({colorScheme: 'light'})
    await expect(page.locator('[data-profile-readme="true"] img[alt="Light theme emblem"]')).toBeVisible()
    await expect(page.locator('[data-profile-readme="true"] img[alt="Dark theme emblem"]')).toBeHidden()
  })

  for (const mode of ['dark', 'auto'] as const) {
    test(`shows the ${mode} moon and dark artwork before hydration`, async ({page}) => {
      await page.emulateMedia({colorScheme: mode === 'auto' ? 'dark' : 'light', reducedMotion: 'reduce'})
      if (mode === 'dark') {
        await page.addInitScript(() => localStorage.setItem('slug.theme.mode', 'dark'))
      }
      // Leave the inline theme initializer running, but prevent Solid from hydrating.
      await page.route('**/*', route =>
        route.request().resourceType() === 'script' ? route.abort() : route.continue(),
      )
      await page.goto(`${BASE}/`)
      const icons = page.locator('[data-theme-toggle] svg')
      const opacities = await icons.evaluateAll(nodes => nodes.map(node => getComputedStyle(node).opacity))
      expect(opacities).toEqual(mode === 'dark' ? ['0', '1', '0', '0'] : ['0', '0', '0', '1'])
      await expect(page.locator('[data-theme-artwork] > svg > g:last-child > g:nth-child(8)')).toHaveCSS('opacity', '1')
    })
  }

  test('renders a usable site and supports in-memory theme cycling when localStorage throws SecurityError', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      const blocked = () => {
        throw new DOMException('Storage disabled', 'SecurityError')
      }
      Object.defineProperty(window, 'localStorage', {
        configurable: true,
        get: blocked,
      })
    })

    const errors: string[] = []
    page.on('pageerror', err => errors.push(err.message))

    await page.setViewportSize({width: 1280, height: 800})
    await page.goto(`${BASE}/`)

    await expect(page.locator('nav[aria-label="Primary"]')).toBeVisible()
    const toggle = page.locator('[data-theme-toggle="true"]')
    await toggle.click()
    await expect(page.locator('html')).toHaveAttribute('data-color-mode', 'light')
    await toggle.click()
    await expect(page.locator('html')).toHaveAttribute('data-color-mode', 'dark')
    expect(errors).toEqual([])
  })

  test('keeps the theme artwork SVG mounted without replaying its animation when entering or exiting a post', async ({
    page,
  }) => {
    await page.setViewportSize({width: 1280, height: 800})
    await page.goto(`${BASE}/posts/`)
    await expect(page.locator('[data-route="posts-index"]')).toBeVisible()
    await expect(page.locator('[data-profile-sidebar="true"]')).toBeVisible()

    // Capture the theme artwork SVG DOM node before entering a post
    const captured = await page.evaluate(() => {
      const root = document.querySelector('[data-theme-artwork]')
      const svg = root?.querySelector(':scope > svg')
      if (!svg) return false
      ;(window as unknown as {__initialThemeArtwork?: Element}).__initialThemeArtwork = svg
      return true
    })
    expect(captured).toBe(true)

    // Enter a post article via client-side navigation
    await page.locator('[data-route="posts-index"] a[href*="/posts/2023-retro"]').first().click()
    await expect(page.locator('[data-route="post-detail"]')).toBeVisible()
    await expect(page.locator('h1')).toContainText('Retro from 2023')

    const sameOnEnter = await page.evaluate(() => {
      const initial = (window as unknown as {__initialThemeArtwork?: Element}).__initialThemeArtwork
      const current = document.querySelector('[data-theme-artwork] > svg')
      return Boolean(initial && current && initial === current && current.isConnected)
    })
    expect(sameOnEnter).toBe(true)

    // Exit the post article back to Posts via client-side navigation
    await page.locator('nav[aria-label="Primary"] a[data-nav-tab="posts"]').click()
    await expect(page.locator('[data-route="posts-index"]')).toBeVisible()
    await expect(page.locator('[data-profile-sidebar="true"]')).toBeVisible()

    const sameOnExit = await page.evaluate(() => {
      const initial = (window as unknown as {__initialThemeArtwork?: Element}).__initialThemeArtwork
      const current = document.querySelector('[data-theme-artwork] > svg')
      return Boolean(initial && current && initial === current && current.isConnected)
    })
    expect(sameOnExit).toBe(true)
  })
})

test('opens an encoded filename through the hydrated posts index', async ({page}) => {
  await page.goto('/journal/posts/')
  const href = '/journal/posts/%2541'
  await page
    .locator('a[href="' + href + '"]')
    .first()
    .click()
  await expect(page).toHaveURL(new RegExp('/journal/posts/%2541/?$'))
  await expect(page.locator('[data-article-stem]')).toHaveAttribute('data-article-stem', '%41')
})

test('custom tabs, archive, article and standalone page work under a project prefix', async ({page}) => {
  await page.goto(`${sectionsOrigin}/journal/`)
  const tabs = page.locator('nav[aria-label="Primary"] a[data-nav-tab]')
  await expect(tabs).toHaveCount(6)
  await expect(tabs.nth(1)).toContainText('Writing')
  await expect(tabs.nth(1).locator('svg.octicon-telescope')).toBeVisible()
  await tabs.nth(1).click()
  await expect(page.locator('[data-route="posts-index"] header h1')).toHaveText('Dispatches')
  await expect(page.locator('[data-post-row]')).toHaveCount(1)
  await page.locator('[data-post-row] a').first().click()
  await expect(page).toHaveURL(/\/journal\/blog\/story$/)
  await expect(tabs.nth(1)).toHaveAttribute('aria-current', 'location')
  await page.reload()
  await page.getByRole('link', {name: 'Tools'}).click()
  await expect(page.locator('[data-route="page"]')).toBeVisible()
  await expect(tabs.nth(2)).toHaveAttribute('aria-current', 'page')
  await expect(page.locator('[data-route="page"] a[href="/journal/blog/story"]')).toHaveCount(1)
})

test('project listings link to the case study, source and demo separately', async ({page}) => {
  await page.goto(`${sectionsOrigin}/journal/`)
  await page.locator('[data-nav-tab="projects"]').click()
  const rows = page.locator('[data-project-row]')
  await expect(rows).toHaveCount(4)
  await expect(rows.first().getByRole('link', {name: 'Source'})).toHaveAttribute(
    'href',
    'https://github.com/octo/awesome-project-01',
  )
  await expect(rows.first().getByRole('link', {name: 'Live demo'})).toHaveAttribute(
    'href',
    'https://example.org/preview',
  )
  await rows.first().getByRole('link', {name: 'Field report'}).click()
  await expect(page).toHaveURL(/\/journal\/projects\/story$/)
  await page.reload()
  await expect(page.locator('[data-route="project"]')).toContainText('Behind the scenes.')
  await expect(page.locator('[data-nav-tab="projects"]')).toHaveAttribute('aria-current', 'location')
})

test.describe('static portfolio', () => {
  test.use({javaScriptEnabled: false})
  test('renders a frontmatter-only list without an empty Markdown panel', async ({page}) => {
    await page.goto(`${sectionsOrigin}/journal/work`)
    const list = page.locator('[data-route="projects"]')
    await expect(list.getByRole('search')).toHaveCount(0)
    await expect(list.getByText('primer', {exact: true})).toBeVisible()
    await expect(list.getByRole('button')).toHaveCount(0)
    await expect(list.locator('h1')).toHaveText('Work')
    await expect(list.locator('article')).toHaveCount(0)
    await expect(list.locator('[data-project-row] h2 a')).toHaveAttribute(
      'href',
      'https://github.com/octo/awesome-project-01',
    )
  })
})

test('post and project lists share aligned intros and mobile row styling', async ({page}) => {
  await page.setViewportSize({width: 390, height: 844})
  const results = []
  for (const folder of ['blog', 'projects']) {
    await page.goto(`${sectionsOrigin}/journal/${folder}/`)
    const list = page.locator('[data-route] section, section[data-route]').first()
    const heading = await list.locator('header h1').boundingBox()
    const row = await list.locator('li h2').first().boundingBox()
    expect(heading?.x).toBe(row?.x)
    results.push(
      await list
        .locator('li')
        .first()
        .evaluate(el => [getComputedStyle(el).padding, getComputedStyle(el.querySelector('h2')!).fontSize]),
    )
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  }
  expect(results[0]).toEqual(results[1])
})

test('the shared route handles home, posts, refresh and missing paths', async ({page}) => {
  await page.goto(BASE + '/')
  for (const [key, route] of [
    ['posts', 'posts-index'],
    ['home', 'home'],
  ]) {
    await page.locator('[data-nav-tab="' + key + '"]').click()
    await expect(page.locator('[data-route="' + route + '"]')).toBeVisible()
    await page.reload()
    await expect(page.locator('[data-route="' + route + '"]')).toBeVisible()
    await expect(page.locator('[data-nav-tab="' + key + '"]')).toHaveAttribute('aria-current', 'page')
  }
  for (const path of ['/readme', '/repositories', '/not-a-real-section/missing'])
    expect((await page.goto(BASE + path))?.status()).toBe(404)
})

test('static tabs, listing and Markdown links keep the document while CSV links serve files', async ({
  page,
  request,
}) => {
  await page.goto(sectionsOrigin + '/journal/', {waitUntil: 'networkidle'})
  const documents: string[] = []
  page.on('request', req => {
    if (req.resourceType() === 'document' && req.frame() === page.mainFrame()) documents.push(req.url())
  })
  await page.locator('[data-nav-tab="blog"]').click()
  await page.locator('[data-post-row] a').first().click()
  const csv = page.getByRole('link', {name: 'Sample queue'})
  await expect(csv).toHaveAttribute('href', '/journal/assets/queue.csv')
  expect(await csv.getAttribute('data-slug-page')).toBeNull()
  const response = await request.get(sectionsOrigin + '/journal/assets/queue.csv')
  expect(response.status()).toBe(200)
  expect(response.headers()['content-type']).toContain('text/csv')
  expect(await response.text()).toBe('title,minutes\nStory,12\n')
  expect((await request.get(sectionsOrigin + '/journal/assets/unlinked.csv')).status()).toBe(404)
  await page.getByRole('link', {name: 'Tools'}).click()
  await expect(page.locator('[data-route="page"]')).toBeVisible()
  await page.locator('.markdown-body a[href="/journal/blog/story"]').click()
  await expect(csv).toBeVisible()
  await page.goBack()
  await expect(page.locator('[data-route="page"]')).toBeVisible()
  expect(documents).toEqual([])
})
