import { expect, test } from './fixtures'

test.describe('sign-in and the auth gate', () => {
  test('signed-out visitors only see the sign-in screen, even on deep links', async ({ anon }) => {
    const { page } = anon
    await expect(page.getByRole('heading', { name: 'Find Your Own Adventure' })).toBeVisible()
    for (const hash of ['#/new', '#/settings', '#/play/some-adventure']) {
      await page.goto(`/${hash}`)
      await expect(page.getByRole('button', { name: 'Sign in with Google' })).toBeVisible()
      await expect(page.getByRole('heading', { name: 'Your adventures' })).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'Sign out' })).toHaveCount(0)
    }
  })

  test('signs in with the emulator Google popup, stays signed in across a reload, signs out', async ({ anon }) => {
    const { page } = anon
    await anon.signIn()
    await expect(page.getByRole('heading', { name: 'Your adventures' })).toBeVisible()
    await expect(page.getByTestId('save-count')).toContainText('0 / 5 save slots used')
    await expect(page.getByText('No adventures yet.')).toBeVisible()
    if (!anon.touch) await expect(page.getByTestId('user-name')).toHaveText(anon.name)

    await page.reload()
    await expect(page.getByRole('heading', { name: 'Your adventures' })).toBeVisible()

    await anon.tap(page.getByRole('button', { name: 'Sign out' }))
    await expect(page.getByRole('button', { name: 'Sign in with Google' })).toBeVisible()
    await page.reload()
    await expect(page.getByRole('button', { name: 'Sign in with Google' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Your adventures' })).toHaveCount(0)
  })
})
