import { expect, test } from '@playwright/test'
import { startModerationTestServer, supabaseUrl, useTestSession } from './moderation-fixtures.js'

const student = { id: '33333333-4444-4555-8666-777777777777', full_name: 'Test Student' }
const canteen = { id: 'it', name: 'IT canteen', opens_at: 6, closes_at: 21 }
const food = { id: 'rice', canteen_id: canteen.id, name: 'Rice and curry', price: 350 }
const postId = '1b4de5dc-4254-4091-b4de-67d2be70a407'
let server

test.beforeAll(async () => { server = await startModerationTestServer() })
test.afterAll(async () => { await server?.close() })

test('one main dish can be posted with optional sides, then edited without changing the dish', async ({ page }) => {
  let plate = null
  let rejectPost = true
  await useTestSession(page, student.id)
  await page.addInitScript(() => {
    window.postVibrations = []
    window.postSounds = 0
    Object.defineProperty(navigator, 'vibrate', { value: duration => window.postVibrations.push(duration) })
    const createOscillator = AudioContext.prototype.createOscillator
    AudioContext.prototype.createOscillator = function () {
      window.postSounds++
      return createOscillator.call(this)
    }
  })
  await page.route(`${supabaseUrl}/**`, async route => {
    const request = route.request()
    const { pathname } = new URL(request.url())
    if (request.method() === 'HEAD') return route.fulfill({ headers: { 'content-range': '*/0' } })
    if (pathname.startsWith('/storage/v1/object/photos/') && request.method() === 'POST') {
      return route.fulfill({ json: { Key: pathname } })
    }
    switch (pathname) {
      case '/rest/v1/rpc/account_access_status':
        return route.fulfill({ json: 'active' })
      case '/rest/v1/profiles':
        return route.fulfill({ json: request.headers().accept?.includes('object+json') ? student : [] })
      case '/rest/v1/canteens':
      case '/rest/v1/canteen_standings':
        return route.fulfill({ json: [canteen] })
      case '/rest/v1/foods':
      case '/rest/v1/food_stats':
        return route.fulfill({ json: [food] })
      case '/rest/v1/posts':
        if (request.method() === 'GET') return route.fulfill({ json: plate ? [plate] : [] })
        if (rejectPost) {
          rejectPost = false
          return route.fulfill({ status: 400, json: { code: '23514', message: 'Try posting again.' } })
        }
        plate = { ...request.postDataJSON(), id: postId, user_id: student.id, author: student, food,
          created_at: new Date().toISOString(), likes: [], comments: [] }
        return route.fulfill({ status: 201 })
      case '/rest/v1/rpc/edit_own_post_with_sides': {
        const edit = request.postDataJSON()
        expect(edit.target_food).toBe(food.id)
        expect(edit.target_post).toBe(postId)
        plate.side_dishes = edit.target_side_dishes
        return route.fulfill({ json: null })
      }
      default:
        return route.fulfill({ json: [] })
    }
  })

  await page.goto(server.resolvedUrls.local[0])
  await page.getByRole('button', { name: 'Post your plate', exact: true }).last().click()
  const dialog = page.getByRole('dialog', { name: 'Post your plate' })
  await dialog.getByRole('button', { name: 'Canteen', exact: true }).click()
  await dialog.getByRole('option', { name: /IT canteen/i }).click()
  await dialog.getByRole('option', { name: /Rice and curry/i }).click()
  await expect(dialog.getByLabel('Side dish 1', { exact: true })).toHaveCount(0)
  await dialog.getByRole('button', { name: 'Add side dish', exact: true }).click()
  await dialog.getByLabel('Side dish 1', { exact: true }).fill('  Egg  ')
  await dialog.getByRole('button', { name: 'Add side dish', exact: true }).click()
  await dialog.getByLabel('Side dish 2', { exact: true }).fill('Dhal')
  await page.reload()
  await page.getByRole('button', { name: 'Post your plate', exact: true }).last().click()
  await expect(dialog.getByLabel('Side dish 1', { exact: true })).toHaveValue('  Egg  ')
  await expect(dialog.getByLabel('Side dish 2', { exact: true })).toHaveValue('Dhal')

  const image = '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="100"><rect width="160" height="100" fill="orange"/></svg>'
  await dialog.getByLabel('Photo of your plate', { exact: true }).setInputFiles({
    name: 'plate.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(image),
  })
  await expect(dialog.getByAltText('Your plate')).toBeVisible()
  await dialog.locator('label.st').nth(3).click()
  await dialog.getByRole('button', { name: 'Post to feed' }).click()
  await expect(dialog.getByRole('alert')).toHaveText('Try posting again.')
  expect(await page.evaluate(() => [window.postVibrations, window.postSounds])).toEqual([[8], 0])
  await dialog.getByRole('button', { name: 'Post to feed' }).click()
  await expect(page.getByText('With Egg, Dhal', { exact: true })).toBeVisible()
  await expect.poll(() => page.evaluate(() => [window.postVibrations, window.postSounds])).toEqual([[8, 18], 1])
  expect(plate.food_id).toBe(food.id)
  expect(plate.side_dishes).toEqual(['Egg', 'Dhal'])

  await page.getByRole('button', { name: 'Edit your post' }).click()
  const editor = page.getByRole('dialog', { name: 'Edit your post' })
  await expect(editor.getByLabel('Side dish 1', { exact: true })).toHaveValue('Egg')
  await editor.getByRole('button', { name: 'Remove side dish 1', exact: true }).click()
  await editor.getByRole('button', { name: 'Save changes' }).click()
  await expect(page.getByText('With Dhal', { exact: true })).toBeVisible()
  expect(plate.side_dishes).toEqual(['Dhal'])
})
