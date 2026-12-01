import { expect, test } from '@playwright/test'

test('each star has a distinct visible and accessible verdict', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Post your plate', exact: true }).last().click()
  const dialog = page.getByRole('dialog', { name: 'Post your plate' })
  const labels = ['Terrible', 'Poor', 'Okay', 'Good', 'Excellent']
  for (const [index, label] of labels.entries()) {
    const count = index + 1
    const star = dialog.getByRole('radio', { name: new RegExp(`^${count} stars?: ${label},`) })
    await star.check()
    await expect(star).toBeChecked()
    await expect(dialog.locator('.st-verdict b')).toHaveText(label)
  }
})
