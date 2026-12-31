import {expect, type ElementHandle, type Locator, type Page} from '@playwright/test'

export async function expectHydration(page: Page, path: string, control: Locator) {
  // Both documents load a deferred module. Let the HTML render before releasing it.
  const gate = Promise.withResolvers<void>()
  const script = '**/*.js'
  await page.route(
    script,
    async route => {
      await gate.promise
      await route.continue()
    },
    {times: 1},
  )
  const html = page.locator('html')
  let original: ElementHandle
  try {
    await Promise.all([page.waitForRequest(script), page.goto(path, {waitUntil: 'commit'})])
    await expect(control).toBeVisible()
    await expect(html).not.toHaveAttribute('data-solid-ready')
    // A locator alone would also match an identical replacement.
    original = await control.elementHandle()
  } finally {
    gate.resolve()
  }

  try {
    await expect(html).toHaveAttribute('data-solid-ready', 'true')
    expect(await control.evaluate((node, before) => node === before, original)).toBe(true)
  } finally {
    await original.dispose()
  }
}
