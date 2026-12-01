import { expect, test } from '@playwright/test'

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })

test('skip link targets main content', async ({ page }) => {
  await page.goto('/')
  const skip = page.getByRole('link', { name: 'Skip to content' })
  await skip.focus()
  await expect(skip).toBeVisible()
  await expect(page.locator('#main')).toHaveAttribute('tabindex', '-1')
})

test('post dialog stylesheet keeps visualViewport CSS vars', async ({ page }) => {
  await page.goto('/')
  const hasVars = await page.evaluate(() => {
    const sheet = [...document.styleSheets].flatMap(s => {
      try { return [...s.cssRules] } catch { return [] }
    }).map(rule => rule.cssText || '').join('\n')
    return sheet.includes('--pd-viewport-height') && sheet.includes('--pd-viewport-bottom')
  })
  expect(hasVars).toBe(true)
})

test('confirm dialog focuses Cancel and closes on Escape', async ({ page }) => {
  await page.goto('/')
  await page.evaluate(() => {
    window.__confirmResult = window.__askConfirm('Delete demo item?', { confirmLabel: 'Delete' })
  })
  const dialog = page.locator('dialog.confirm-dialog[open]')
  await expect(dialog).toBeVisible()
  await expect(dialog.locator('[data-cancel]')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.locator('dialog.confirm-dialog')).toHaveCount(0)
  expect(await page.evaluate(async () => await window.__confirmResult)).toBe(false)
})

test('offline banner appears when the browser goes offline', async ({ page }) => {
  await page.goto('/')
  await page.context().setOffline(true)
  await expect(page.locator('.offline-banner')).toBeVisible()
  await page.context().setOffline(false)
  await expect(page.locator('.offline-banner')).toHaveCount(0)
})
