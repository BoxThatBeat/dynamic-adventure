import { expect, test, type Game } from './fixtures'

const slotNames = (game: Game) => game.page.getByTestId('hotbar-slot').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') ?? ''))

/**
 * M22: wearing things is the game's own (no storyteller, no daily turn). The demo storyteller's
 * "wardrobe" hands out a Leather Cap (head, armour +1), a Felt Hat (head, wits +1) and a Copper
 * Ring (fingers, max health +2). Equip from the selected hotbar item; the You page shows the six
 * slots on a faded figure, the worn item's stats and Remove; the numbers show what worn things add.
 */
test.describe('wearing things (M22)', () => {
  test('equip from the hotbar, swap, see it on the You page, remove it back to the hotbar; saved', async ({ game, page }) => {
    await game.newAdventure()
    await game.sceneSettled()
    await game.turn('I open the old wardrobe and look for clothes')
    for (const name of ['Leather Cap', 'Felt Hat', 'Copper Ring']) await expect(game.hotbarItem(name)).toBeVisible()
    const status = page.getByTestId('player-status')
    await expect(status.getByTestId('player-hp')).toHaveAccessibleName('Your health 20 of 20')

    // Select the cap: its slot and bonus, and Equip.
    await game.tap(game.hotbarItem('Leather Cap'))
    const panel = page.getByTestId('item-panel')
    await expect(panel).toContainText('Worn: head')
    await expect(panel).toContainText('Armour +1')
    await expect(panel.getByTestId('item-wear-note')).toContainText('wear it on your head')
    const turnsBefore = await game.entries.count()
    const put = await game.act(panel.getByRole('button', { name: 'Equip Leather Cap (head)' }))
    await expect(put).toContainText('Put on Leather Cap')
    await expect(put.getByTestId('log-notice')).toContainText([/\+1 armour: put on Leather Cap/])
    expect(await game.entries.count()).toBe(turnsBefore + 1)
    await expect(game.hotbarItem('Leather Cap')).toHaveCount(0)
    // The hotbar closed the gap.
    let names = await slotNames(game)
    let firstEmpty = names.findIndex((s) => /^Empty slot/.test(s))
    expect(names.slice(firstEmpty).every((s) => /^Empty slot/.test(s)), JSON.stringify(names)).toBe(true)

    // The ring: max health up, health not (no free healing).
    await game.tap(game.hotbarItem('Copper Ring'))
    await game.act(panel.getByRole('button', { name: 'Equip Copper Ring (fingers)' }))
    await expect(status.getByTestId('player-hp')).toHaveAccessibleName('Your health 20 of 22')

    // The hat goes on instead of the cap: the cap is back in the hotbar.
    await game.tap(game.hotbarItem('Felt Hat'))
    await expect(panel.getByTestId('item-wear-note')).toContainText('instead of the Leather Cap')
    await game.act(panel.getByRole('button', { name: 'Equip Felt Hat (head)' }))
    await expect(game.hotbarItem('Leather Cap')).toBeVisible()
    await expect(game.hotbarItem('Felt Hat')).toHaveCount(0)

    // The You page: six slots on the figure, the hat and the ring worn, the numbers with them.
    await game.story()
    await game.tap(page.getByTestId('player-button').filter({ visible: true }).first())
    const sheet = page.getByTestId('player-sheet')
    await expect(sheet).toBeVisible()
    const figure = sheet.getByTestId('worn-figure')
    await expect(figure.getByRole('button')).toHaveCount(6)
    await expect(figure.getByRole('button', { name: 'Head: Felt Hat' })).toBeVisible()
    await expect(figure.getByRole('button', { name: 'Fingers: Copper Ring' })).toBeVisible()
    await expect(figure.getByRole('button', { name: 'Feet: nothing worn' })).toBeVisible()
    await expect(sheet.getByTestId('player-stat-wits')).toContainText('(+1)')
    await expect(sheet.getByTestId('player-stat-health')).toContainText('20 / 22')
    await expect(sheet.getByTestId('player-stat-armour')).not.toContainText('(+')

    // Select the ring and remove it: back in the hotbar, max health back to 20.
    await game.tap(figure.getByRole('button', { name: 'Fingers: Copper Ring' }))
    await expect(sheet.getByTestId('worn-detail')).toContainText('Max health +2')
    await game.act(sheet.getByRole('button', { name: 'Remove Copper Ring (back to your hotbar)' }))
    await expect(game.lastEntry).toContainText('Take off Copper Ring')
    await expect(figure.getByRole('button', { name: 'Fingers: nothing worn' })).toBeVisible()
    await expect(sheet.getByTestId('player-stat-health')).toContainText('20 / 20')
    await game.tap(sheet.getByRole('button', { name: 'Close your character' }))
    await expect(sheet).toHaveCount(0)
    await expect(game.hotbarItem('Copper Ring')).toBeVisible()
    await expect(status.getByTestId('player-hp')).toHaveAccessibleName('Your health 20 of 20')

    // Saved: a reload shows the same hotbar and the hat still worn.
    names = await slotNames(game)
    await page.reload()
    await game.ready()
    await game.story()
    expect(await slotNames(game)).toEqual(names)
    await game.tap(page.getByTestId('player-button').filter({ visible: true }).first())
    await expect(page.getByTestId('worn-figure').getByRole('button', { name: 'Head: Felt Hat' })).toBeVisible()
    firstEmpty = names.findIndex((s) => /^Empty slot/.test(s))
    expect(firstEmpty).toBeGreaterThan(0)
  })
})
