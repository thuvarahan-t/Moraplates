import { expect, test } from '@playwright/test'
import { startModerationTestServer, supabaseUrl, useTestSession } from './moderation-fixtures.js'

const postId = '30f51afb-11b0-4b62-81e7-9267db8c853b'
const authorId = 'cd621ec9-f96f-44cf-a884-af6df0dd9bdc'
const commentId = '30459865-21b0-4d32-b560-6a45a28d4639'
const newCommentId = 'a051cc9e-9131-4011-9d9b-617a7c840fb7'
let server

test.use({ viewport: { width: 390, height: 760 }, isMobile: true, hasTouch: true })
test.beforeAll(async () => { server = await startModerationTestServer() })
test.afterAll(async () => { await server?.close() })

test('reopening comments keeps the loaded thread visible while it refreshes', async ({ page }) => {
  const now = Date.now()
  await page.clock.setFixedTime(new Date(now))
  await page.addInitScript(() => {
    window.commentVibrations = []
    Object.defineProperty(navigator, 'vibrate', { value: duration => window.commentVibrations.push(duration) })
  })
  await useTestSession(page, authorId)
  await page.route('https://fonts.googleapis.com/**', route => route.abort())
  const author = { full_name: 'Plate Author' }
  const createdAt = new Date(now).toISOString()
  let releaseRefresh
  let shouldRefresh = false
  let refreshReads = 0
  let addedComment
  const refreshing = new Promise(resolve => { releaseRefresh = resolve })
  await page.route(`${supabaseUrl}/**`, async route => {
    const request = route.request()
    const { pathname } = new URL(request.url())
    if (pathname.endsWith('/account_access_status')) return route.fulfill({ json: 'active' })
    if (pathname.endsWith('/is_content_moderator')) return route.fulfill({ json: false })
    if (pathname === '/rest/v1/profiles') return route.fulfill({ json: { id: authorId, ...author } })
    if (pathname === '/rest/v1/posts') return route.fulfill({ json: [{
      id: postId, user_id: authorId, canteen_id: 'it', rating: 'super', caption: 'Lunch today',
      created_at: createdAt, author, food: { name: 'Fried rice', price: 200 }, likes: [], comments: [{ count: 1 }],
    }] })
    if (pathname === '/rest/v1/comments') {
      if (request.method() === 'POST') {
        addedComment = { id: newCommentId, user_id: authorId, body: request.postDataJSON().body, created_at: createdAt, author }
        return route.fulfill({ status: 201, json: addedComment })
      }
      if (shouldRefresh) {
        refreshReads++
        await refreshing
      }
      return route.fulfill({ json: [{
        id: commentId, user_id: authorId, body: shouldRefresh ? 'Updated comment.' : 'My first comment.',
        created_at: createdAt, author,
      }, ...(addedComment ? [addedComment] : [])] })
    }
    return route.fulfill({ json: [] })
  })

  try {
    await page.goto(new URL(`posts/${postId}`, server.resolvedUrls.local[0]).href)
    const open = page.getByRole('button', { name: 'Comments', exact: true })
    const dialog = page.getByRole('dialog', { name: 'Comments', exact: true })
    await open.tap()
    await expect(dialog.getByText('My first comment.')).toBeVisible()
    await dialog.getByRole('button', { name: 'Close comments' }).tap()
    await expect(dialog).toHaveCount(0)

    shouldRefresh = true
    await page.clock.setFixedTime(new Date(now + 31_000))
    await open.tap()
    await expect.poll(() => refreshReads).toBeGreaterThan(0)
    await expect(dialog.getByText('My first comment.')).toBeVisible()
    await expect(dialog.getByText('Loading comments…')).toHaveCount(0)
    releaseRefresh()
    await expect(dialog.getByText('Updated comment.')).toBeVisible()

    await dialog.getByRole('textbox', { name: 'Add a comment' }).fill('A new comment.')
    await dialog.getByRole('button', { name: 'Post', exact: true }).tap()
    await expect(dialog.getByText('A new comment.')).toBeVisible()
    expect(await page.evaluate(() => window.commentVibrations)).toEqual([10])
    const readsAfterPosting = refreshReads
    await dialog.getByRole('button', { name: 'Close comments' }).tap()
    await expect(dialog).toHaveCount(0)
    await open.tap()
    await expect(dialog.getByText('A new comment.')).toBeVisible()
    expect(refreshReads).toBe(readsAfterPosting)
  } finally {
    releaseRefresh()
  }
})
