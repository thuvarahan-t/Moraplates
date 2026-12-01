import { expect, test } from '@playwright/test'
import { startModerationTestServer, supabaseUrl, useTestSession } from './moderation-fixtures'

const firstUserId = 'ddf91794-e85d-4367-8e07-95771fa517a8'
const secondUserId = 'f3af025b-cfa1-4305-9d70-e7af5e7e8ef6'
const canteen = { id: 'it', name: 'IT canteen', location: 'Near the IT faculty' }
const food = { id: 'kottu', canteen_id: 'it', name: 'Chicken kottu', price: 450 }

async function openComposer(page) {
  await page.getByRole('button', { name: 'Post your plate', exact: true }).last().click()
  const dialog = page.getByRole('dialog', { name: 'Post your plate' })
  await expect(dialog).toBeVisible()
  return dialog
}

const captionField = dialog => dialog.getByPlaceholder('Spicy? Cold? Worth the queue?')

async function selectDish(dialog) {
  await dialog.getByRole('button', { name: 'Canteen', exact: true }).click()
  await dialog.getByRole('option', { name: /^IT canteen/ }).click()
  await dialog.getByRole('option', { name: /^Chicken kottu/ }).click()
}

async function addPhoto(dialog) {
  const image = '<svg xmlns="http://www.w3.org/2000/svg" width="180" height="240"><rect width="100%" height="100%" fill="orange"/></svg>'
  await dialog.getByLabel('Photo of your plate', { exact: true }).setInputFiles({
    name: 'plate.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(image),
  })
  const photo = dialog.getByAltText('Your plate', { exact: true })
  await expect(photo).toBeVisible()
  return photo
}

test('closing and reloading restore the fields and accepted photo crop until discard', async ({ page }) => {
  await page.goto('/')
  let dialog = await openComposer(page)
  await selectDish(dialog)
  await dialog.getByRole('radio').nth(3).check()
  await captionField(dialog).fill('Keep this plate as a draft.')
  const photo = await addPhoto(dialog)
  await dialog.getByRole('button', { name: 'Edit photo', exact: true }).click()
  await dialog.getByRole('button', { name: 'Square', exact: true }).click()
  await dialog.getByRole('button', { name: 'Done', exact: true }).click()
  await expect.poll(() => photo.evaluate(image => image.naturalWidth / image.naturalHeight)).toBe(1)

  await dialog.getByRole('button', { name: 'Close', exact: true }).click()
  dialog = await openComposer(page)
  await expect(captionField(dialog)).toHaveValue('Keep this plate as a draft.')

  // Reload immediately after changing a field, without waiting for a save timer.
  await captionField(dialog).fill('Latest draft caption')
  await page.reload()
  dialog = await openComposer(page)
  await expect(captionField(dialog)).toHaveValue('Latest draft caption')
  await expect(dialog.getByRole('button', { name: 'Canteen', exact: true })).toContainText('IT canteen')
  await expect(dialog.getByRole('button', { name: 'Food', exact: true })).toContainText('Chicken kottu')
  await expect(dialog.getByRole('radio').nth(3)).toBeChecked()
  await expect.poll(() => dialog.getByAltText('Your plate', { exact: true })
    .evaluate(image => image.naturalWidth / image.naturalHeight)).toBe(1)
  await dialog.getByRole('button', { name: 'Edit photo', exact: true }).click()
  await expect(dialog.getByRole('button', { name: 'Square', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()

  page.once('dialog', prompt => prompt.dismiss())
  await dialog.getByRole('button', { name: 'Discard draft', exact: true }).click()
  await expect(captionField(dialog)).toHaveValue('Latest draft caption')

  page.once('dialog', prompt => prompt.accept())
  await dialog.getByRole('button', { name: 'Discard draft', exact: true }).click()
  await expect(dialog).toBeHidden()
  await page.reload()
  dialog = await openComposer(page)
  await expect(captionField(dialog)).toHaveValue('')
  await expect(dialog.getByAltText('Your plate', { exact: true })).toHaveCount(0)
  await expect(dialog.getByRole('button', { name: 'Discard draft', exact: true })).toHaveCount(0)
  await dialog.getByRole('button', { name: 'Close', exact: true }).click()

  await page.goto('/canteens/it/foods/kottu')
  await page.getByRole('button', { name: 'Post this plate', exact: true }).click()
  await expect(dialog.getByRole('button', { name: 'Canteen', exact: true })).toContainText('IT canteen')
  await expect(dialog.getByRole('button', { name: 'Food', exact: true })).toContainText('Chicken kottu')
})

test('new-post drafts are account scoped and a successful post clears only its draft', async ({ context }) => {
  const server = await startModerationTestServer()
  const submitted = []
  let canPost = false
  try {
    async function openAs(userId) {
      const page = await context.newPage()
      await useTestSession(page, userId)
      await page.route(`${supabaseUrl}/**`, route => {
        const request = route.request()
        const { pathname } = new URL(request.url())
        if (pathname === '/rest/v1/rpc/account_access_status') return route.fulfill({ json: 'active' })
        if (pathname === '/rest/v1/canteens') return route.fulfill({ json: [canteen] })
        if (pathname === '/rest/v1/foods') return route.fulfill({ json: [food] })
        if (pathname === '/rest/v1/posts' && request.method() === 'POST') {
          if (!canPost) return route.fulfill({ status: 500, json: { message: 'Try posting again.' } })
          submitted.push(request.postDataJSON())
          return route.fulfill({ status: 201, body: '' })
        }
        if (pathname.startsWith('/storage/v1/object/photos/')) {
          return route.fulfill({ json: { Key: pathname.split('/').at(-1) } })
        }
        if (pathname === '/rest/v1/profiles' && request.headers().accept?.includes('object+json')) {
          return route.fulfill({ json: { id: userId, full_name: 'Test Student' } })
        }
        if (request.method() === 'HEAD') return route.fulfill({ headers: { 'content-range': '*/0' } })
        return route.fulfill({ json: [] })
      })
      await page.goto(server.resolvedUrls.local[0])
      return { page, dialog: await openComposer(page) }
    }

    const first = await openAs(firstUserId)
    await selectDish(first.dialog)
    await first.dialog.getByRole('radio').nth(3).check()
    await captionField(first.dialog).fill('A private plate draft')
    await addPhoto(first.dialog)
    await first.page.close()

    const second = await openAs(secondUserId)
    await expect(captionField(second.dialog)).toHaveValue('')
    await expect(second.dialog.getByAltText('Your plate', { exact: true })).toHaveCount(0)
    await captionField(second.dialog).fill('Second account draft')
    await second.page.close()

    const returning = await openAs(firstUserId)
    await expect(captionField(returning.dialog)).toHaveValue('A private plate draft')
    await expect(returning.dialog.getByAltText('Your plate', { exact: true })).toBeVisible()
    await returning.dialog.getByRole('button', { name: 'Post to feed' }).click()
    await expect(returning.dialog.getByRole('alert')).toHaveText('Try posting again.')
    await returning.page.reload()
    const retry = await openComposer(returning.page)
    await expect(captionField(retry)).toHaveValue('A private plate draft')
    canPost = true
    await retry.getByRole('button', { name: 'Post to feed' }).click()
    await expect(retry).toBeHidden()
    expect(submitted).toHaveLength(1)
    expect(submitted[0]).toMatchObject({ canteen_id: 'it', food_id: 'kottu', caption: 'A private plate draft' })

    await returning.page.reload()
    const cleared = await openComposer(returning.page)
    await expect(captionField(cleared)).toHaveValue('')
    await expect(cleared.getByAltText('Your plate', { exact: true })).toHaveCount(0)
    await returning.page.close()

    const secondAgain = await openAs(secondUserId)
    await expect(captionField(secondAgain.dialog)).toHaveValue('Second account draft')
  } finally {
    await server.close()
  }
})
