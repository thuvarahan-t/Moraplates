import { expect, test } from '@playwright/test'
import { startModerationTestServer, supabaseUrl } from './moderation-fixtures'

let server
test.beforeAll(async () => {
  server = await startModerationTestServer({ publicCatalogCache: true })
})
test.afterAll(async () => { await server?.close() })

test('guest pages reuse the catalog until its remaining edge lifetime expires', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.clock.install()
  await page.route('https://fonts.googleapis.com/**', route => route.abort())

  let catalogReads = 0
  let directCatalogReads = 0
  let dailyCounts = 0
  let dish = 'Cached rice'
  await page.route('**/api/catalog', route => {
    catalogReads++
    return route.fulfill({
      json: {
        projectUrl: supabaseUrl,
        ttlMs: 8_000,
        canteens: [{ id: 'it', name: 'Cache Canteen', location: 'Campus', colour: '#e8492f', opens_at: 6, closes_at: 21 }],
        foods: [{ id: 'rice', canteen_id: 'it', name: dish, price: 200, super_count: 3 }],
      },
    })
  })
  await page.route(`${supabaseUrl}/**`, route => {
    const request = route.request()
    const { pathname } = new URL(request.url())
    if (pathname === '/rest/v1/canteen_standings' || pathname === '/rest/v1/food_stats') directCatalogReads++
    if (pathname === '/rest/v1/posts' && request.method() === 'HEAD') {
      dailyCounts++
      return route.fulfill({ headers: { 'content-range': '*/0' } })
    }
    return route.fulfill({ json: [] })
  })

  await page.goto(new URL('/canteens', server.resolvedUrls.local[0]).href)
  await expect(page.getByText('Cache Canteen', { exact: true })).toBeVisible()
  expect(catalogReads).toBe(1)
  expect(dailyCounts).toBe(0)

  await page.getByRole('link', { name: 'Top', exact: true }).first().click()
  await expect(page.getByText('Cached rice', { exact: true })).toBeVisible()
  expect(catalogReads).toBe(1)
  expect(directCatalogReads).toBe(0)
  expect(dailyCounts).toBe(0)

  dish = 'Refreshed rice'
  await page.clock.fastForward(8_100)
  await expect(page.getByText('Refreshed rice', { exact: true })).toBeVisible()
  expect(catalogReads).toBe(2)

  await page.getByRole('link', { name: 'Feed', exact: true }).first().click()
  await expect(page.getByText('Refreshed rice · Cache Canteen')).toBeVisible()
  await expect.poll(() => dailyCounts).toBe(1)
  expect(directCatalogReads).toBe(0)
})
