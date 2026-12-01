import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'
import { startModerationTestServer, supabaseUrl, useTestSession } from './moderation-fixtures.js'

const studentId = 'ddd5053c-51d4-4fcb-8cfb-3d6fb163461a'
const student = { id: studentId, full_name: 'Signed-in Student' }
const canteen = { id: 'it', name: 'IT canteen', opens_at: 6, closes_at: 21, votes_this_week: 5 }
const food = { id: 'kottu', canteen_id: canteen.id, name: 'Cheese kottu', price: 550 }
let server

test.use({ reducedMotion: 'reduce', viewport: { width: 390, height: 844 } })
test.beforeAll(async () => { server = await startModerationTestServer() })
test.afterAll(async () => { await server?.close() })

test('canteen reports require a photo and show as distinct feed cards', async ({ page }) => {
  const appUrl = server.resolvedUrls.local[0]
  const photos = new Set()
  const submitted = []
  const posts = [{
    id: randomUUID(), user_id: studentId, canteen_id: canteen.id, food_id: food.id, food,
    rating: 'super', caption: 'Lunch today', created_at: new Date(Date.now() - 60_000).toISOString(),
    author: student, likes: [], comments: [],
  }]

  await useTestSession(page, studentId)
  await page.addInitScript(() => { delete window.IntersectionObserver })
  await page.route('https://fonts.googleapis.com/**', route => route.abort())
  await page.route(`${supabaseUrl}/**`, async route => {
    const request = route.request()
    const { pathname } = new URL(request.url())
    if (request.method() === 'HEAD') return route.fulfill({ headers: { 'content-range': '*/0' } })

    const storagePrefix = '/storage/v1/object/photos/'
    if (pathname.startsWith(storagePrefix) && request.method() === 'POST') {
      const path = pathname.slice(storagePrefix.length)
      photos.add(path)
      return route.fulfill({ json: { Key: `photos/${path}` } })
    }

    switch (pathname) {
      case '/rest/v1/rpc/account_access_status':
        return route.fulfill({ json: 'active' })
      case '/rest/v1/rpc/is_content_moderator':
        return route.fulfill({ json: false })
      case '/rest/v1/rpc/my_vote':
        return route.fulfill({ json: null })
      case '/rest/v1/profiles':
        return route.fulfill({ json: request.headers().accept?.includes('object+json') ? student : [] })
      case '/rest/v1/canteen_standings':
        return route.fulfill({ json: [canteen] })
      case '/rest/v1/food_stats':
        return route.fulfill({ json: [food] })
      case '/rest/v1/posts': {
        if (request.method() === 'GET') return route.fulfill({ json: posts })
        const report = request.postDataJSON()
        submitted.push(report)
        expect(photos.has(report.photo_path)).toBe(true)
        posts.unshift({
          ...report, id: randomUUID(), user_id: studentId, rating: null, food_id: null, food: null,
          created_at: new Date().toISOString(), author: student, likes: [], comments: [],
        })
        return route.fulfill({ status: 201, body: '' })
      }
      default:
        return route.fulfill({ json: [] })
    }
  })

  await page.goto(new URL('canteens/it', appUrl).href)
  const latest = await page.getByRole('heading', { name: 'Latest from here' }).elementHandle()
  const heading = page.getByRole('heading', { name: 'Report a canteen issue' })
  await expect(heading).toBeVisible()
  expect(await heading.evaluate((element, previous) => Boolean(
    previous.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING,
  ), latest)).toBe(true)

  const photoData = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 120
    canvas.height = 80
    const context = canvas.getContext('2d')
    context.fillStyle = '#e8492f'
    context.fillRect(0, 0, canvas.width, canvas.height)
    return canvas.toDataURL('image/png').split(',')[1]
  })
  const photo = Buffer.from(photoData, 'base64')
  await page.route(`${supabaseUrl}/functions/v1/photo?path=*`, route => route.fulfill({ contentType: 'image/png', body: photo }))

  const openReport = page.getByRole('button', { name: 'Report an issue', exact: true })
  const typeSelect = page.getByRole('combobox', { name: /^Report type/ })
  const submit = page.getByRole('button', { name: 'Post report', exact: true })
  const reports = [
    { type: 'crowd', option: 'Crowded canteen', title: 'Crowd report', details: 'The lunch queue reaches the entrance.' },
    { type: 'food_issue', option: 'Food issue', title: 'Food issue report', details: 'Found a worm in the rice.' },
    { type: 'other', option: 'Other', title: 'Other issue report', details: 'The handwashing tap is broken.' },
  ]

  for (const { type, option, details } of reports) {
    await openReport.click()
    await expect(page.getByRole('button', { name: 'Cancel report', exact: true })).toBeVisible()
    await typeSelect.click()
    await page.getByRole('listbox', { name: 'Report type' }).getByRole('option', { name: option, exact: true }).click()
    const isOther = type === 'other'
    const description = page.getByLabel(isOther ? 'Describe the issue (required)' : 'Details (optional)', { exact: true })
    const writeCount = submitted.length
    if (isOther) {
      await description.fill('   ')
      await submit.click()
      await expect(page.getByRole('form', { name: 'Report a canteen issue' }).getByRole('alert'))
        .toHaveText('Describe the issue before posting.')
      expect(submitted).toHaveLength(writeCount)
    }
    await description.fill(details)
    await submit.click()
    await expect(page.getByText('Attach a photo to submit your report.')).toBeVisible()
    expect(submitted).toHaveLength(writeCount)
    expect(photos.size).toBe(writeCount)

    await page.getByLabel('Report photo (required)', { exact: true }).setInputFiles({
      name: 'evidence.png', mimeType: 'image/png', buffer: photo,
    })
    await submit.click()
    await expect(page.locator('#toast')).toContainText('Report posted to the feed')
    await expect(typeSelect).toBeHidden()
    expect(submitted.at(-1)).toMatchObject({
      canteen_id: canteen.id, report_type: isOther ? 'food_issue' : type, caption: details,
      ...(isOther ? { report_other: true } : {}),
    })
    expect(submitted.at(-1).photo_path).toMatch(new RegExp(`^${studentId}/[0-9a-f-]+\\.(webp|jpg)$`))
  }

  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Feed', exact: true }).click()
  const feed = page.locator('#feed')
  const reportCards = feed.locator('article.canteen-report-post')
  await expect(reportCards).toHaveCount(reports.length)
  for (const [index, { title, details }] of reports.entries()) {
    const card = reportCards.filter({ has: page.getByRole('heading', { name: title, exact: true }) })
    await expect(card.getByText(details, { exact: true })).toBeVisible()
    await expect(card.getByText(canteen.name, { exact: true })).toBeVisible()
    const path = encodeURIComponent(submitted[index].photo_path)
    const image = card.getByRole('img', { name: `${title} photo`, exact: true })
    await expect(image).toHaveAttribute('src', `${supabaseUrl}/functions/v1/photo?path=${path}`)
    await image.scrollIntoViewIfNeeded()
    await expect.poll(() => image.evaluate(element => element.naturalWidth)).toBe(120)
    await expect(card.locator('.post-food')).toHaveCount(0)
  }
  await expect(feed.locator('article.social-post .post-food b')).toHaveText(food.name)
})
