import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import { startModerationTestServer, supabaseUrl } from './moderation-fixtures'

const workerPath = '/test-share-worker.js'
const workerSource = readFileSync(new URL('../../public/sw.js', import.meta.url), 'utf8')
  .replace('/* @moraplates-build */ null', '{"id":"photo-share-test","assets":[],"boot":[]}')
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jT2QAAAAASUVORK5CYII='
const userId = '728cc2c5-9c17-4189-804a-447c21ccf0d6'
let server

test.beforeAll(async () => {
  server = await startModerationTestServer({ plugins: [{
    name: 'share-worker-test',
    configureServer(vite) {
      vite.middlewares.use(workerPath, (_request, response) => {
        response.setHeader('Content-Type', 'application/javascript')
        response.end(workerSource)
      })
    },
  }] })
})
test.afterAll(async () => { await server?.close() })

test('a guest can leave sign-in and open the shared draft after signing in later', async ({ page, context }) => {
  let postWrites = 0
  await context.route('https://fonts.googleapis.com/**', route => route.abort())
  await context.route(`${supabaseUrl}/**`, route => {
    const request = route.request()
    const { pathname } = new URL(request.url())
    const user = { id: userId, email: 'student@uom.lk', user_metadata: {} }
    switch (pathname) {
      case '/auth/v1/token':
        return route.fulfill({ json: { access_token: userId, refresh_token: 'test-refresh-token', expires_in: 3600, user } })
      case '/rest/v1/rpc/account_access_status':
        return route.fulfill({ json: 'active' })
      case '/rest/v1/rpc/is_content_moderator':
        return route.fulfill({ json: false })
      case '/rest/v1/profiles':
        if (request.headers().accept?.includes('pgrst.object')) return route.fulfill({ json: { id: userId, full_name: 'Test Student' } })
        break
      case '/rest/v1/posts':
        if (request.method() === 'POST') postWrites++
        break
    }
    return route.fulfill({ json: [] })
  })
  await page.goto(server.resolvedUrls.local[0])
  await page.evaluate(path => navigator.serviceWorker.register(path), workerPath)
  await page.waitForFunction(() => !!navigator.serviceWorker.controller)

  await Promise.all([
    page.waitForURL('**/welcome'),
    page.evaluate(data => {
      const form = document.createElement('form')
      form.action = '/share-photo'
      form.method = 'POST'
      form.enctype = 'multipart/form-data'
      const input = document.createElement('input')
      input.type = 'file'
      input.name = 'photo'
      const transfer = new DataTransfer()
      const bytes = Uint8Array.from(atob(data), ch => ch.charCodeAt(0))
      transfer.items.add(new File([bytes], 'Trial plate.png', { type: 'image/png' }))
      input.files = transfer.files
      form.append(input)
      document.body.append(form)
      form.submit()
    }, png),
  ])
  await page.reload()
  await page.getByRole('link', { name: 'Continue as guest' }).click()
  await expect(page.getByRole('heading', { name: 'Fresh plates' })).toBeVisible()
  await page.getByRole('banner').getByRole('link', { name: 'Sign in', exact: true }).first().click()
  await page.getByLabel('University email').fill('student')
  await page.getByLabel('Password', { exact: true }).fill('test-password')
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()

  const dialog = page.getByRole('dialog', { name: 'Post your plate' })
  await expect(dialog.getByRole('img', { name: 'Your plate' })).toBeVisible()
  expect(await page.evaluate(async () => (await (await caches.open('moraplates-share-inbox')).keys()).length)).toBe(0)
  expect(postWrites).toBe(0)
})

test('an expired handoff is removed without redirecting the guest', async ({ page, context }) => {
  await context.route('https://fonts.googleapis.com/**', route => route.abort())
  await context.route(`${supabaseUrl}/**`, route => route.fulfill({ json: [] }))
  await page.goto(server.resolvedUrls.local[0])
  await page.evaluate(async () => {
    const token = `${Date.now() - 16 * 60_000}-${crypto.randomUUID()}`
    sessionStorage.setItem('moraplates.pending-share-photo', token)
    const inbox = await caches.open('moraplates-share-inbox')
    await inbox.put(`/share-photo/${token}`, new Response('expired photo'))
  })
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Fresh plates' })).toBeVisible()
  await expect.poll(() => page.evaluate(async () => ({
    pending: sessionStorage.getItem('moraplates.pending-share-photo'),
    files: (await (await caches.open('moraplates-share-inbox')).keys()).length,
  }))).toEqual({ pending: null, files: 0 })
})
