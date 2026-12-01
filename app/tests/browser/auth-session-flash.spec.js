import { expect, test } from '@playwright/test'
import { startModerationTestServer, supabaseUrl, useTestSession } from './moderation-fixtures'

const userId = '681d6058-3072-49f7-a319-b7f62ce4ad40'
let server

test.beforeAll(async () => { server = await startModerationTestServer() })
test.afterAll(async () => { await server?.close() })

test('signed-in chrome does not flash Sign in while access is checked', async ({ page }) => {
  await useTestSession(page, userId)
  let releaseAccess
  const accessGate = new Promise(resolve => { releaseAccess = resolve })
  await page.route(`${supabaseUrl}/**`, async route => {
    const { pathname } = new URL(route.request().url())
    if (pathname === '/rest/v1/rpc/account_access_status') {
      await accessGate
      return route.fulfill({ json: 'active' })
    }
    if (pathname === '/rest/v1/profiles') {
      return route.fulfill({ json: { id: userId, full_name: 'Signed-in Student' } })
    }
    if (route.request().method() === 'HEAD') return route.fulfill({ headers: { 'content-range': '*/0' } })
    return route.fulfill({ json: [] })
  })

  await page.goto(server.resolvedUrls.local[0], { waitUntil: 'domcontentloaded' })
  const chrome = page.locator('header.top')
  await expect(chrome).toBeVisible()
  await expect(chrome.getByRole('link', { name: 'Sign in', exact: true })).toHaveCount(0)
  await expect(chrome.locator('a.me')).toHaveAttribute('aria-label', 'Your profile')
  await expect(page.getByRole('button', { name: 'Notifications', exact: true })).toHaveCount(0)

  releaseAccess()
  await expect(page.getByRole('button', { name: 'Notifications', exact: true })).toBeVisible()
  await expect(chrome.getByRole('link', { name: 'Sign in', exact: true })).toHaveCount(0)
})
