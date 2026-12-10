import { expect, test, type Game } from './fixtures'

const slotNames = (game: Game) => game.page.getByTestId('hotbar-slot').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') ?? ''))

test.describe('items', () => {
  test('pick up, inspect, use on a hotspot (dice card), combine, drop', async ({ game, page }) => {
    await game.newAdventure()
    await game.sceneSettled()
    await game.story() // phone: hotbar and ground are in the transcript (M16)
    await expect(game.hotbarItem('Old Hatchet')).toBeVisible()
    await expect(game.hotbarItem('Tinderbox')).toBeVisible()
    await expect(game.hotbarItem('Bitter Tonic, 2 left')).toBeVisible()

    // Pick up from the ground.
    const ground = page.getByTestId('ground-items')
    await game.tap(ground.getByRole('button', { name: 'Pick up Coil of Rope' }))
    await expect(game.hotbarItem('Coil of Rope')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Pick up Coil of Rope' })).toHaveCount(0)
    // Its icon is drawn too.
    await expect(game.hotbarItem('Coil of Rope').locator('img')).toHaveJSProperty('complete', true, { timeout: 30_000 })

    // Inspect: the item panel.
    await game.tap(game.hotbarItem('Coil of Rope'))
    const panel = page.getByTestId('item-panel')
    await expect(panel).toHaveAccessibleName('Coil of Rope')
    await expect(panel).toContainText('tool')
    await expect(panel.getByRole('list', { name: 'Tags' })).toHaveText(/rope\s*climbing/)
    await expect(panel).toContainText('Sturdy and long.')
    await expect(game.input).toHaveAttribute('placeholder', 'What do you do with it?')

    // Use it on the hidden lever: the hotspot now offers the item, and the result has a dice card.
    // (Phone, M16: on the scene, tap the picture, then the lever: the words wait in the input.)
    const lever = page.locator('[data-hotspot-id=rusty-lever]')
    if (game.phone) await game.look(true)
    await expect(lever).toHaveAccessibleName(/Coil of Rope/)
    const before = await game.lastN()
    if (game.phone) {
      await lever.tap()
      await expect(game.input).toHaveValue('I use the Coil of Rope on the rusty lever')
      await game.tap(game.sendButton)
    } else {
      await page.mouse.move(1, 1)
      await lever.hover()
      await expect(lever).toContainText('Use Coil of Rope on rusty lever')
      await lever.click()
    }
    await game.waitForStep(before)
    const used = game.lastEntry
    await expect(used).toContainText(/Coil of Rope/)
    await expect(used.getByTestId('dice-result')).toHaveCount(1)
    await expect(used.getByTestId('dice-result')).toHaveAttribute('aria-label', /rolled \d+, total -?\d+ against \d+, (success|failure)/)
    await expect(panel).toHaveCount(0) // a use is done once played

    // Combine the hatchet and the rope: both are used up, a new item takes their place.
    const beforeCraft = await slotNames(game)
    await game.tap(game.hotbarItem('Old Hatchet'))
    await game.tap(panel.getByRole('button', { name: 'Combine…' }))
    await expect(panel).toHaveAccessibleName('Combine items')
    await expect(panel.getByRole('button', { name: 'Combine', exact: true })).toBeDisabled()
    await game.tap(game.hotbarItem('Coil of Rope'))
    await expect(panel).toContainText('Combine Old Hatchet and Coil of Rope? Both are used up.')
    const crafted = await game.act(panel.getByRole('button', { name: 'Combine', exact: true }))
    await expect(game.hotbarItem('Old Hatchet')).toHaveCount(0)
    await expect(game.hotbarItem('Coil of Rope')).toHaveCount(0)
    const afterCraft = await slotNames(game)
    const made = afterCraft.find((s) => s && !beforeCraft.includes(s) && !/^Empty slot/.test(s))
    expect(made, `a new item in ${JSON.stringify(afterCraft)}`).toBeTruthy()
    await expect(crafted).toContainText(made!.replace(/, \d+ left$/, ''))

    // Drop asks first (Keep cancels), then the item lies on the ground.
    await game.tap(game.hotbarItem('Tinderbox'))
    await game.tap(panel.getByRole('button', { name: 'Drop…' }))
    const confirm = page.getByRole('group', { name: 'Confirm drop' })
    await expect(confirm).toContainText('Drop it here?')
    await game.tap(confirm.getByRole('button', { name: 'Keep' }))
    await expect(confirm).toHaveCount(0)
    await expect(game.hotbarItem('Tinderbox')).toBeVisible()
    await game.tap(panel.getByRole('button', { name: 'Drop…' }))
    await game.tap(confirm.getByRole('button', { name: 'Drop', exact: true }))
    await expect(page.getByRole('button', { name: 'Pick up Tinderbox' })).toBeVisible()
    await expect(game.hotbarItem('Tinderbox')).toHaveCount(0)
    // M21: no Move, and no gaps: the items after the Tinderbox moved left.
    const tidy = await slotNames(game)
    const firstEmpty = tidy.findIndex((s) => /^Empty slot/.test(s))
    expect(tidy.slice(firstEmpty).every((s) => /^Empty slot/.test(s)), JSON.stringify(tidy)).toBe(true)
    await game.tap(game.hotbarItem(tidy[0]!))
    await expect(panel.getByRole('button', { name: 'Move' })).toHaveCount(0)
    await game.tap(game.hotbarItem(tidy[0]!))

    // State is on the server: the hotbar and the ground survive a reload.
    await page.reload()
    await game.ready()
    await game.story()
    await expect(game.hotbarItem(made!.replace(/, \d+ left$/, ''))).toBeVisible()
    await expect(page.getByRole('button', { name: 'Pick up Tinderbox' })).toBeVisible()
  })
})
