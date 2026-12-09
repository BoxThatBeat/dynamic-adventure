import { expect, test } from './fixtures'

test.describe('saves management', () => {
  test('create, resume, rename and delete an adventure', async ({ game }) => {
    const { page } = game
    await game.newAdventure({ preset: 'Noir', premise: 'A jazz singer vanished from the Blue Lantern club.' })
    await game.story() // phone: title and saves link are in the transcript (M16)
    await expect(page.getByRole('heading', { name: 'Rain Over Pier Nine', level: 1 })).toBeVisible()
    await game.turn('look around')

    await game.tap(page.getByRole('link', { name: 'Back to your adventures' }))
    await expect(page.getByRole('heading', { name: 'Your adventures' })).toBeVisible()
    await expect(page.getByTestId('save-count')).toContainText('1 / 5 save slots used')
    const card = page.getByRole('article', { name: 'Rain Over Pier Nine' })
    await expect(card).toContainText('Noir · Act 1 · Turn 1')
    // The card shows the current room's thumbnail once it is drawn.
    await expect(card.locator('img')).toHaveJSProperty('complete', true)

    // Rename (Cancel first, then for real).
    await game.tap(card.getByRole('button', { name: 'Rename Rain Over Pier Nine' }))
    await expect(page.getByLabel('New title')).toHaveValue('Rain Over Pier Nine')
    await game.tap(page.getByRole('button', { name: 'Cancel' }))
    await game.tap(card.getByRole('button', { name: 'Rename Rain Over Pier Nine' }))
    await page.getByLabel('New title').fill('The Case of the Blue Lantern')
    await game.tap(page.getByRole('button', { name: 'Save', exact: true }))
    const renamed = page.getByRole('article', { name: 'The Case of the Blue Lantern' })
    await expect(renamed).toBeVisible()
    await expect(page.getByRole('article', { name: 'Rain Over Pier Nine' })).toHaveCount(0)

    // Resume shows the renamed adventure with its log.
    await game.tap(renamed.getByRole('button', { name: 'Resume' }))
    await game.ready()
    await game.story()
    await expect(page.getByRole('heading', { name: 'The Case of the Blue Lantern', level: 1 })).toBeVisible()
    await expect(game.entries).toHaveCount(2)
    await game.tap(page.getByRole('link', { name: 'Back to your adventures' }))

    // Delete asks first; Cancel keeps it, Delete removes it.
    await game.tap(renamed.getByRole('button', { name: 'Delete The Case of the Blue Lantern' }))
    const confirm = page.getByRole('alertdialog', { name: 'Delete this adventure?' })
    await expect(confirm).toContainText('The Case of the Blue Lantern')
    await expect(confirm.getByRole('button', { name: 'Cancel' })).toBeFocused()
    await game.tap(confirm.getByRole('button', { name: 'Cancel' }))
    await expect(confirm).toHaveCount(0)
    await expect(renamed).toBeVisible()
    await game.tap(renamed.getByRole('button', { name: 'Delete The Case of the Blue Lantern' }))
    await game.tap(confirm.getByRole('button', { name: 'Delete' }))
    await expect(renamed).toHaveCount(0)
    await expect(page.getByText('No adventures yet.')).toBeVisible()
    await expect(page.getByTestId('save-count')).toContainText('0 / 5 save slots used')
  })

  test('five saves fill every slot: New adventure is disabled until one is deleted', async ({ game }) => {
    test.slow() // five adventures are set up through the real create call
    const { page } = game
    const presets = ['Fantasy', 'Sci-fi', 'Noir', 'Horror', 'Fantasy']
    for (const [i, preset] of presets.entries()) {
      await game.newAdventure({ preset })
      await game.story()
      await game.tap(page.getByRole('link', { name: 'Back to your adventures' }))
      await expect(page.getByTestId('save-count')).toContainText(`${i + 1} / 5 save slots used`)
    }
    await expect(page.getByRole('article')).toHaveCount(5)
    await expect(game.newAdventureButton).toBeDisabled()
    await expect(page.getByRole('note')).toHaveText('All 5 slots are full. Delete an adventure to start a new one.')

    await game.tap(page.getByRole('button', { name: 'Delete Signal From Kepler Dock' }))
    await game.tap(page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }))
    await expect(page.getByTestId('save-count')).toContainText('4 / 5 save slots used')
    await expect(game.newAdventureButton).toBeEnabled()
    await expect(page.getByRole('note')).toHaveCount(0)
  })
})
