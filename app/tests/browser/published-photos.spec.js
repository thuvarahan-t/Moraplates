import { expect, test } from '@playwright/test'
import { moderatorId, startModerationTestServer, supabaseUrl, useTestSession } from './moderation-fixtures'

const authorId = 'cd621ec9-f96f-44cf-a884-af6df0dd9bdc'
const postId = '30f51afb-11b0-4b62-81e7-9267db8c853b'
const photoPath = `${authorId}/rice.jpg`
const workerPhotoUrl = `/api/photo?path=${encodeURIComponent(photoPath)}`
const photo = {
  contentType: 'image/png',
  body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jT2QAAAAASUVORK5CYII=', 'base64'),
}
const post = {
  id: postId, user_id: authorId, canteen_id: 'it', rating: 'super', caption: 'Lunch today',
  photo_path: photoPath, created_at: new Date().toISOString(),
  author: { full_name: 'Plate Author' }, food: { name: 'Fried rice', price: 200 }, likes: [], comments: [],
}

let server
let appUrl

test.beforeAll(async () => {
  server = await startModerationTestServer({ plugins: [{
    name: 'use-worker-photos',
    config: () => ({ define: { 'import.meta.env.VITE_USE_WORKER_PHOTOS': '"1"' } }),
  }] })
  appUrl = server.resolvedUrls.local[0]
})

test.afterAll(async () => { await server?.close() })

async function openPost(page, { userId, workerStatus = 200, moderationReady } = {}) {
  const directRequests = []
  const privateRequests = []
  await useTestSession(page, userId)
  await page.route('https://fonts.googleapis.com/**', route => route.abort())
  await page.route(url => url.pathname === '/api/photo', route => {
    expect(new URL(route.request().url()).searchParams.get('path')).toBe(photoPath)
    return workerStatus === 200 ? route.fulfill(photo) : route.fulfill({ status: workerStatus })
  })
  await page.route(`${supabaseUrl}/**`, async route => {
    const request = route.request()
    const pathname = decodeURIComponent(new URL(request.url()).pathname)
    if (request.method() === 'HEAD') return route.fulfill({ headers: { 'content-range': '*/0' } })
    if (pathname === '/rest/v1/posts') return route.fulfill({ json: [post] })
    if (pathname === '/rest/v1/profiles') return route.fulfill({ json: { id: userId, full_name: 'Signed-in Student' } })
    if (pathname === '/rest/v1/rpc/is_content_moderator') {
      await moderationReady
      return route.fulfill({ json: userId === moderatorId })
    }
    if (pathname === '/rest/v1/rpc/account_access_status') return route.fulfill({ json: 'active' })
    if (pathname === '/functions/v1/photo') directRequests.push(request.url())
    if (pathname.startsWith('/storage/v1/object/') && pathname.endsWith(`/photos/${photoPath}`)) {
      privateRequests.push(request.headers().authorization)
      return route.fulfill(photo)
    }
    return route.fulfill({ json: [] })
  })

  await page.goto(new URL(`posts/${postId}`, appUrl).href, { waitUntil: 'domcontentloaded' })
  return { image: page.getByRole('img', { name: post.food.name }), directRequests, privateRequests }
}

test('a visible published photo loads from the same origin', async ({ page }) => {
  const { image, directRequests, privateRequests } = await openPost(page)
  await expect(image).toHaveAttribute('src', workerPhotoUrl)
  await expect(image).toHaveJSProperty('naturalWidth', 1)
  expect(directRequests).toEqual([])
  expect(privateRequests).toEqual([])
})

test('a guest receives no Storage fallback for a hidden published photo', async ({ page }) => {
  const { image, directRequests, privateRequests } = await openPost(page, { workerStatus: 404 })
  await expect(image).toHaveAttribute('src', workerPhotoUrl)
  await expect(image).toHaveJSProperty('complete', true)
  await expect(image).toHaveJSProperty('naturalWidth', 0)
  expect(directRequests).toEqual([])
  expect(privateRequests).toEqual([])
})

test('a moderator can preview a hidden photo when permission resolves after a public failure', async ({ page }) => {
  let resolveModeration
  const moderationReady = new Promise(resolve => { resolveModeration = resolve })
  let result
  try {
    result = await openPost(page, { userId: moderatorId, workerStatus: 404, moderationReady })
    await expect(result.image).toHaveAttribute('src', workerPhotoUrl)
    await expect(result.image).toHaveJSProperty('complete', true)
    await expect(result.image).toHaveJSProperty('naturalWidth', 0)
    expect(result.privateRequests).toEqual([])
  } finally {
    resolveModeration()
  }
  await expect(result.image).toHaveAttribute('src', /^blob:/)
  await expect(result.image).toHaveJSProperty('naturalWidth', 1)
  expect(result.directRequests).toEqual([])
  expect(result.privateRequests).toEqual([`Bearer ${moderatorId}`])
})
