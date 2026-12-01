import { expect, test } from '@playwright/test'
import { startModerationTestServer, supabaseUrl, useTestSession } from './moderation-fixtures'

const userId = '4ea0d758-3629-48de-b553-f3634471effc'
const actorId = 'cd621ec9-f96f-44cf-a884-af6df0dd9bdc'
const postId = '30f51afb-11b0-4b62-81e7-9267db8c853b'
const parentId = '30459865-21b0-4d32-b560-6a45a28d4639'
const replyId = 'a051cc9e-9131-4011-9d9b-617a7c840fb7'
let server

test.use({ viewport: { width: 390, height: 760 }, isMobile: true, hasTouch: true })
test.beforeAll(async () => { server = await startModerationTestServer() })
test.afterAll(async () => { await server?.close() })

async function openFeed(page, viewerId) {
  await useTestSession(page, viewerId)
  await page.route('https://fonts.googleapis.com/**', route => route.abort())
  const now = new Date().toISOString()
  const actor = { id: actorId, full_name: 'Plate Friend', avatar_path: null }
  const rows = [
    { id: 2, recipient_id: userId, actor_id: actorId, kind: 'like', post_id: postId, created_at: now, read_at: null, actor },
    { id: 1, recipient_id: userId, actor_id: actorId, kind: 'follow', post_id: null, created_at: now, read_at: null, actor },
  ]
  let noticeReads = 0
  let arrivalDuringMarkAll
  await page.route(`${supabaseUrl}/**`, async route => {
    const request = route.request()
    const { pathname, searchParams } = new URL(request.url())
    if (pathname === '/rest/v1/notifications') {
      const unread = () => rows.filter(row => row.read_at === null)
      if (request.method() === 'PATCH') {
        const id = searchParams.get('id')
        if (id?.startsWith('lte.') && arrivalDuringMarkAll) {
          rows.unshift(arrivalDuringMarkAll)
          arrivalDuringMarkAll = null
        }
        const updated = unread().filter(row => !id || (id.startsWith('lte.') ? row.id <= Number(id.slice(4)) : id === `eq.${row.id}`))
        for (const row of updated) row.read_at = request.postDataJSON().read_at
        return route.fulfill({ json: updated })
      }
      noticeReads += 1
      if (searchParams.get('read_at') === 'is.null') return route.fulfill({ json: unread().slice(0, 1), headers: {
        'content-range': `*/${unread().length}`,
        'access-control-expose-headers': 'content-range',
      } })
      return route.fulfill({ json: rows })
    }
    if (request.method() === 'HEAD') return route.fulfill({ headers: { 'content-range': '*/0' } })
    if (pathname === '/rest/v1/rpc/is_content_moderator') return route.fulfill({ json: false })
    if (pathname === '/rest/v1/profiles') return route.fulfill({ json: { id: userId, full_name: 'Signed-in Student' } })
    if (pathname === '/rest/v1/posts') return route.fulfill({ json: [{
      id: postId, user_id: actorId, canteen_id: 'it', rating: 'super', caption: 'Lunch today', created_at: now,
      author: actor, food: { name: 'Fried rice', price: 200 }, likes: [], comments: [{ count: 2 }],
    }] })
    if (pathname === '/rest/v1/comments') return route.fulfill({ json: [
      { id: parentId, parent_id: null, user_id: userId, author: { full_name: 'Signed-in Student' }, body: 'Is this spicy?', created_at: now },
      { id: replyId, parent_id: parentId, user_id: actorId, author: actor, body: 'Only a little.', created_at: now },
    ] })
    return route.fulfill({ json: [] })
  })
  await page.goto(server.resolvedUrls.local[0], { waitUntil: 'domcontentloaded' })
  return { rows, noticeReads: () => noticeReads, queueArrival: row => { arrivalDuringMarkAll = row } }
}

test('guests do not load private notifications', async ({ page }) => {
  const { noticeReads } = await openFeed(page)
  await expect(page.getByRole('heading', { name: 'Fresh plates' })).toBeVisible()
  await expect(page.getByRole('button', { name: /^Notifications/ })).toHaveCount(0)
  expect(noticeReads()).toBe(0)
})

test('students can open, read, and clear their follow and like notifications', async ({ page }) => {
  const { rows, queueArrival } = await openFeed(page, userId)
  await page.getByRole('button', { name: 'Notifications, 2 unread' }).press('Enter')
  const dialog = page.getByRole('dialog', { name: 'Notifications' })
  const like = dialog.getByRole('link', { name: /Plate Friend liked your post/ })
  await expect(like).toHaveAttribute('href', `/posts/${postId}`)
  await expect(dialog.getByRole('link', { name: /Plate Friend followed you/ })).toHaveAttribute('href', `/u/${actorId}`)
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Notifications, 2 unread' })).toBeFocused()

  await page.getByRole('button', { name: 'Notifications, 2 unread' }).tap()
  await like.tap()
  await expect(page).toHaveURL(new RegExp('/posts/' + postId + '$'))
  await expect.poll(() => !!rows[0].read_at).toBe(true)
  expect(rows[1].read_at).toBeNull()

  await page.getByRole('button', { name: 'Notifications, 1 unread' }).tap()
  await expect(dialog.getByRole('link', { name: /Plate Friend followed you/ })).toBeVisible()
  const lateArrival = { ...rows[1], id: 3, actor: { ...rows[1].actor, full_name: 'New Arrival' } }
  queueArrival(lateArrival)
  await dialog.getByRole('button', { name: 'Mark all as read' }).tap()
  await expect(dialog.getByRole('link', { name: /New Arrival followed you/ })).toBeVisible()
  expect(lateArrival.read_at).toBeNull()
  await expect(dialog.getByText('Unread', { exact: true })).toHaveCount(1)

  await dialog.getByRole('button', { name: 'Mark all as read' }).tap()
  await expect(dialog.getByText('Unread', { exact: true })).toHaveCount(0)
  await expect(dialog.getByRole('button', { name: 'Mark all as read' })).toHaveCount(0)
  await dialog.getByRole('button', { name: 'Close notifications' }).tap()
  await expect(page.getByRole('button', { name: 'Notifications', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Notifications', exact: true }).tap()
  const close = dialog.getByRole('button', { name: 'Close notifications' })
  await expect(dialog.getByRole('heading', { name: 'Notifications' })).toBeFocused()
  await expect(close).toHaveCSS('outline-style', 'none')
  await page.keyboard.press('Tab')
  await expect(close).toBeFocused()
  await expect(close).toHaveCSS('outline-style', 'solid')
})

test('a private update refreshes the unread badge while the list is closed', async ({ page }) => {
  await page.clock.install()
  let subscription
  await page.routeWebSocket(`${supabaseUrl.replace(/^https:/, 'wss:')}/realtime/v1/websocket**`, socket => {
    socket.onMessage(raw => {
      const message = JSON.parse(raw)
      if (message.event === 'phx_join') subscription = { socket, ...message }
      if (message.event === 'phx_join' || message.event === 'heartbeat') {
        socket.send(JSON.stringify({ topic: message.topic, event: 'phx_reply', ref: message.ref,
          payload: { status: 'ok', response: {} } }))
      }
    })
  })

  const { rows } = await openFeed(page, userId)
  await expect(page.getByRole('button', { name: 'Notifications, 2 unread' })).toBeVisible()
  await expect.poll(() => subscription?.topic).toBe(`realtime:notifications:${userId}`)
  expect(subscription.payload.config.private).toBe(true)
  const preview = page.locator('.notification-preview')
  await expect(preview).toHaveCount(0)

  rows.unshift({ ...rows[0], id: 3 })
  subscription.socket.send(JSON.stringify({ topic: subscription.topic, event: 'broadcast', ref: null,
    payload: { type: 'broadcast', event: 'changed', payload: {} } }))

  await expect(page.getByRole('button', { name: 'Notifications, 3 unread' })).toBeVisible()
  await expect(page.getByRole('dialog', { name: 'Notifications' })).toHaveCount(0)
  await expect(preview).toContainText('Plate Friend liked your post.')
  await page.clock.fastForward(3500)
  await expect(preview).toHaveCount(0)
})

test('a reply alert opens the matching comment thread', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.clock.install()
  const { rows } = await openFeed(page, userId)
  await expect(page.getByRole('button', { name: 'Notifications, 2 unread' })).toBeVisible()
  const newReply = { ...rows[0], id: 3, kind: 'reply', comment_id: replyId }
  rows.unshift(newReply)
  await page.clock.fastForward(15_000)
  const preview = page.locator('.notification-preview')
  await expect(preview).toBeVisible()
  await expect(preview).toContainText('Plate Friend replied to your comment.')
  await expect(preview).toHaveAttribute('href', `/posts/${postId}?comment=${replyId}`)
  await preview.tap()
  const comments = page.getByRole('dialog', { name: 'Comments' })
  await expect(comments.getByText('Only a little.')).toBeVisible()
  await expect(comments.getByRole('button', { name: 'Hide replies' })).toHaveAttribute('aria-expanded', 'true')
  await expect.poll(() => Boolean(newReply.read_at)).toBe(true)
  await comments.getByRole('button', { name: 'Close comments' }).tap()
  await expect(page).toHaveURL(new RegExp(`/posts/${postId}$`))
})

test('a reply alert reloads a cached thread with its previous comments still visible', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.clock.install()
  const { rows } = await openFeed(page, userId)
  const original = {
    id: parentId, parent_id: null, user_id: userId, author: { full_name: 'Signed-in Student' },
    body: 'Is this spicy?', created_at: rows[0].created_at,
  }
  const reply = {
    id: replyId, parent_id: parentId, user_id: actorId, author: rows[0].actor,
    body: 'Only a little.', created_at: rows[0].created_at,
  }
  let commentReads = 0
  let deliverReply
  const replyReady = new Promise(resolve => { deliverReply = resolve })
  await page.route(url => url.origin === supabaseUrl && url.pathname === '/rest/v1/comments', async route => {
    commentReads += 1
    if (commentReads === 1) return route.fulfill({ json: [original] })
    await replyReady
    return route.fulfill({ json: [original, reply] })
  })

  const comments = page.getByRole('dialog', { name: 'Comments' })
  await page.getByRole('button', { name: 'Comments', exact: true }).tap()
  await expect(comments.getByText(original.body)).toBeVisible()
  await comments.getByRole('button', { name: 'Close comments' }).tap()
  expect(commentReads).toBe(1)

  rows.unshift({ ...rows[0], id: 3, kind: 'reply', comment_id: replyId })
  await page.clock.fastForward(15_000)
  await page.locator('.notification-preview').tap()
  try {
    await expect(comments.getByText(original.body)).toBeVisible()
    await expect.poll(() => commentReads).toBe(2)
    await expect(comments.getByText(reply.body)).toHaveCount(0)
  } finally {
    deliverReply()
  }
  await expect(comments.getByText(reply.body)).toBeVisible()
  await expect(comments.getByRole('button', { name: 'Hide replies' })).toHaveAttribute('aria-expanded', 'true')
  expect(commentReads).toBe(2)
})

test('the visible app refreshes notifications when Realtime is unavailable', async ({ page }) => {
  await page.clock.install()
  await page.routeWebSocket(`${supabaseUrl.replace(/^https:/, 'wss:')}/realtime/v1/websocket**`, socket => socket.close())
  const { rows } = await openFeed(page, userId)
  await expect(page.getByRole('button', { name: 'Notifications, 2 unread' })).toBeVisible()
  rows.unshift({ ...rows[0], id: 3 })
  await page.clock.fastForward(15_000)
  await expect(page.getByRole('button', { name: 'Notifications, 3 unread' })).toBeVisible()
})

test('phone alerts can be enabled and disabled from the notification sheet', async ({ page }) => {
  const subscription = {
    endpoint: 'https://web.push.apple.com/QAFakeEndpoint',
    keys: { p256dh: `B${'A'.repeat(86)}`, auth: 'A'.repeat(22) },
  }
  await page.addInitScript(value => {
    window.PushManager ??= class {}
    window.Notification ??= class {}
    const device = { endpoint: value.endpoint, toJSON: () => value, unsubscribe: async () => true }
    Object.defineProperty(navigator, 'serviceWorker', { value: {
      ready: Promise.resolve({ pushManager: { getSubscription: async () => null, subscribe: async () => device } }),
    } })
  }, subscription)
  await openFeed(page, userId)
  const registered = []
  const unregistered = []
  await page.route(`${supabaseUrl}/rest/v1/rpc/web_push_*`, route => {
    const request = route.request()
    if (request.url().endsWith('/web_push_public_key')) return route.fulfill({ json: subscription.keys.p256dh })
    if (request.url().endsWith('/web_push_register')) registered.push(request.postDataJSON())
    if (request.url().endsWith('/web_push_unregister')) unregistered.push(request.postDataJSON())
    return route.fulfill({ status: 204 })
  })

  await page.getByRole('button', { name: 'Notifications, 2 unread' }).tap()
  const setting = page.getByRole('region', { name: 'Device notifications' })
  await setting.getByRole('button', { name: 'Enable' }).tap()
  await expect(setting.getByText('Enabled on this device.')).toBeVisible()
  expect(registered).toEqual([{ push_endpoint: subscription.endpoint, push_p256dh: subscription.keys.p256dh, push_auth: subscription.keys.auth }])
  await setting.getByRole('button', { name: 'Turn off' }).tap()
  await expect(setting.getByRole('button', { name: 'Enable' })).toBeVisible()
  expect(unregistered).toEqual([{ push_endpoint: subscription.endpoint }])
})
