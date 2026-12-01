import { expect, test } from '@playwright/test'
import { startModerationTestServer, supabaseUrl } from './moderation-fixtures'

let server
test.use({ serviceWorkers: 'block' })
test.beforeAll(async () => { server = await startModerationTestServer() })
test.afterAll(async () => { await server?.close() })

const canteen = {
  id: 'recovery-test', name: 'Live test canteen', location: 'Campus',
  opens_at: 0, closes_at: 24, votes_this_week: 3, colour: '#e8492f',
}
const post = {
  id: 'fdb95a20-bcd8-449e-b8c4-bc3b11953292', user_id: '9468149b-e6e4-4ee9-9853-22f8c7f1265a',
  canteen_id: canteen.id, food_id: 'test-food', rating: 'super', caption: 'Live post after recovery',
  created_at: '2026-11-30T05:00:00Z', author: { full_name: 'Test student' },
  food: { name: 'Rice', price: 200 }, likes: [], comments: [],
}

test('Supabase 402 shows the canteen fallback and Retry restores the live catalog', async ({ page }) => {
  const origin = server.resolvedUrls.local[0]
  const backupLink = page.getByRole('link', { name: 'Browse campus canteens' })
  let unavailable = true
  let restrictedStandings = 0
  let requestedSupabase = 0
  await page.route('https://fonts.googleapis.com/**', route => route.abort())
  await page.route(`${supabaseUrl}/**`, route => {
    const { pathname } = new URL(route.request().url())
    requestedSupabase++
    if (unavailable) {
      if (pathname === '/rest/v1/canteen_standings') restrictedStandings++
      return route.fulfill({ status: 402, json: { message: 'Project restricted' } })
    }
    if (route.request().method() === 'HEAD') return route.fulfill({ headers: { 'content-range': '*/0' } })
    if (pathname === '/rest/v1/canteen_standings') return route.fulfill({ json: [canteen] })
    if (pathname === '/rest/v1/posts') return route.fulfill({ json: [post] })
    return route.fulfill({ json: [] })
  })

  await page.goto(new URL('/', origin).href)
  await expect(backupLink).toBeVisible()
  await expect(page.getByRole('heading', { name: "Couldn't load plates" })).toBeVisible()

  await page.goto(new URL(`/canteens/${canteen.id}`, origin).href)
  await expect(page.getByRole('heading', { name: "Couldn't load this canteen" })).toBeVisible()
  const countBeforeDirectory = requestedSupabase
  await backupLink.click()
  await expect(page).toHaveURL(new URL('/campus-canteens.html', origin).href)
  await expect(page.getByRole('heading', { name: 'Campus canteens', exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Wala Canteen on OpenStreetMap' })).toBeVisible()
  expect(requestedSupabase).toBe(countBeforeDirectory)

  await page.goto(new URL('/canteens', origin).href)
  await expect(backupLink).toBeVisible()
  await expect(page.getByText('No canteens open right now')).toHaveCount(0)
  expect(restrictedStandings).toBeGreaterThanOrEqual(3)

  unavailable = false
  await page.getByRole('button', { name: 'Retry canteens' }).click()
  await expect(page.getByText(canteen.name, { exact: true })).toBeVisible()
  await expect(backupLink).toHaveCount(0)

  await page.getByRole('link', { name: 'Feed', exact: true }).first().click()
  await expect(page.locator('.post-caption').filter({ hasText: post.caption })).toBeVisible()
  await expect(backupLink).toHaveCount(0)
})
