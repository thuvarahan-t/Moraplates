import { expect, test } from '@playwright/test'
import { startModerationTestServer, supabaseUrl, useTestSession } from './moderation-fixtures'

const userId = 'f7262103-ef99-4f6c-a89f-2649fc3610db'
const canteens = [
  { id: 'it', name: 'IT Canteen', photo_path: `${userId}/it.jpg`, votes_this_week: 2 },
  { id: 'main', name: 'Main Canteen', photo_path: `${userId}/main.jpg`, votes_this_week: 1 },
]
const post = {
  id: 'fd8b23ac-8b02-425b-b876-b61ddb96f1c2', user_id: userId, canteen_id: 'it',
  rating: 'super', author: { full_name: 'Student' }, food: { name: 'Fried rice', price: 200 },
  likes: [], comments: [],
}
let server

test.use({ viewport: { width: 390, height: 780 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' })
test.beforeAll(async () => { server = await startModerationTestServer() })
test.afterAll(async () => { await server.close() })

async function openHome(page) {
  await useTestSession(page, userId)
  const created = new Date().toISOString()
  let reads = 0
  let beforeResponse
  let failNext = false
  await page.route(`${supabaseUrl}/**`, async route => {
    const request = route.request()
    const { pathname, searchParams } = new URL(request.url())
    if (request.method() === 'HEAD') return route.fulfill({ headers: { 'content-range': '*/0' } })
    if (pathname === '/rest/v1/rpc/account_access_status') return route.fulfill({ json: 'active' })
    if (pathname === '/rest/v1/profiles') return route.fulfill({ json: { id: userId, full_name: 'Test Student' } })
    if (pathname === '/rest/v1/canteen_standings') return route.fulfill({ json: canteens })
    if (pathname === '/rest/v1/posts' && searchParams.has('seen')) {
      reads += 1
      await beforeResponse
      if (failNext) {
        failNext = false
        return route.fulfill({ status: 503, json: { message: 'Try again later.' } })
      }
      return route.fulfill({ json: [{ ...post, created_at: created }] })
    }
    if (pathname === '/functions/v1/photo') return route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="500" height="280"><rect width="100%" height="100%" fill="orange"/></svg>',
    })
    return route.fulfill({ json: [] })
  })
  await page.goto(server.resolvedUrls.local[0])
  await expect(page.locator('#feed .social-post')).toBeVisible()
  const cdp = await page.context().newCDPSession(page)
  const touch = (type, ...points) => cdp.send('Input.dispatchTouchEvent', {
    type, touchPoints: points.map(([x, y], id) => ({ x, y, id })),
  })
  return {
    touch, reads: () => reads,
    failNextResponse: () => { failNext = true },
    holdResponse: () => {
      let release
      beforeResponse = new Promise(resolve => { release = resolve })
      return release
    },
  }
}

test('only releasing a complete pull at the top rereads the feed', async ({ page }) => {
  const { touch, reads, holdResponse } = await openHome(page)
  const indicator = page.locator('.feed-pull-indicator')
  const release = holdResponse()
  await touch('touchStart', [190, 125])
  await touch('touchMove', [190, 150])
  await expect(indicator).toHaveAttribute('data-phase', 'pulling')
  await touch('touchMove', [192, 215])
  await expect(indicator).toHaveAttribute('data-phase', 'ready')
  expect(reads()).toBe(1)
  await touch('touchEnd')
  try {
    await expect(indicator.getByRole('status')).toHaveText('Refreshing plates…')
    await expect.poll(reads).toBe(2)
    await expect(page.locator('#feed .social-post')).toBeVisible()
  } finally {
    release()
  }
  await expect(indicator).toHaveCount(0)
  await expect(page.locator('#feed .social-post')).toBeVisible()
  await page.getByRole('button', { name: 'Refresh', exact: true }).press('Enter')
  await expect.poll(reads).toBe(3)
})

test('refresh errors preserve the current feed and a canteen change drops those rows', async ({ page }) => {
  const { reads, failNextResponse, holdResponse } = await openHome(page)
  failNextResponse()
  await page.getByRole('button', { name: 'Refresh', exact: true }).press('Enter')
  await expect(page.getByRole('heading', { name: "Couldn't refresh plates" })).toBeVisible()
  await expect(page.locator('#feed .social-post')).toBeVisible()
  await expect.poll(reads).toBe(2)

  const release = holdResponse()
  const filter = page.getByRole('combobox', { name: 'Canteen', exact: true })
  await filter.tap()
  await page.getByRole('option', { name: 'Main Canteen', exact: true }).tap()
  try {
    await expect.poll(reads).toBe(3)
    await expect(page.locator('#feed .social-post')).toHaveCount(0)
  } finally {
    release()
  }
})

test('short pulls, touch cancellation, and additional fingers leave the feed alone', async ({ page }) => {
  const { touch, reads } = await openHome(page)
  const indicator = page.locator('.feed-pull-indicator')
  await touch('touchStart', [190, 125])
  await touch('touchMove', [190, 150])
  await expect(indicator).toHaveAttribute('data-phase', 'pulling')
  await touch('touchEnd')
  await expect(indicator).toHaveCount(0)

  for (const cancel of [
    () => touch('touchCancel'),
    async () => {
      await touch('touchStart', [190, 215], [245, 225])
      await expect(indicator).toHaveCount(0)
      await touch('touchEnd')
    },
  ]) {
    await touch('touchStart', [190, 125])
    await touch('touchMove', [190, 215])
    await expect(indicator).toHaveAttribute('data-phase', 'ready')
    await cancel()
    await expect(indicator).toHaveCount(0)
  }
  expect(reads()).toBe(1)
})

test('swiping the canteen slideshow and scrolling the page use native scrolling', async ({ page }) => {
  const { touch, reads } = await openHome(page)
  const indicator = page.locator('.feed-pull-indicator')
  const slideshow = page.getByRole('region', { name: 'Canteen slideshow' })
  const track = slideshow.locator('.bnr-track')
  await expect(track).toBeVisible()
  const { y, height } = await track.boundingBox()
  const middle = Math.round(y + height / 2)
  await touch('touchStart', [320, middle])
  await touch('touchMove', [285, middle + 5])
  await touch('touchMove', [170, middle + 12])
  await touch('touchMove', [55, middle + 20])
  await touch('touchEnd')
  await expect.poll(() => track.evaluate(element => element.scrollLeft)).toBeGreaterThan(160)
  await expect(indicator).toHaveCount(0)

  await touch('touchStart', [160, 650])
  await touch('touchMove', [160, 600])
  await touch('touchMove', [160, 430])
  await touch('touchEnd')
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(0)
  await expect(indicator).toHaveCount(0)

  await page.evaluate(() => scrollTo(0, 60))
  await touch('touchStart', [180, 240])
  await touch('touchMove', [180, 290])
  await touch('touchMove', [180, 430])
  await touch('touchEnd')
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(0)
  await expect(indicator).toHaveCount(0)
  expect(reads()).toBe(1)
})

test('pinch zoom is left to the browser', async ({ page }) => {
  const { touch, reads } = await openHome(page)
  await touch('touchStart', [150, 130], [240, 170])
  await touch('touchMove', [110, 110], [285, 195])
  await touch('touchMove', [70, 90], [320, 220])
  await touch('touchEnd')
  await expect.poll(() => page.evaluate(() => window.visualViewport.scale)).toBeGreaterThan(1)
  await expect(page.locator('.feed-pull-indicator')).toHaveCount(0)
  expect(reads()).toBe(1)
})
