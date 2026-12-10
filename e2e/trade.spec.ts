import { expect, test, type Game } from './fixtures'

const slotNames = (game: Game) => game.page.getByTestId('hotbar-slot').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') ?? ''))

/**
 * M21: buying and selling are the game's own (no storyteller, no daily turn). Pedlar Quill (the
 * demo storyteller's trader, trust 0) sells Lamp Oil (worth 6: costs 6, fetches 1) and Travel
 * Bread (worth 4: costs 4). The panel opens from the trader's card on the scene and from the
 * Trade chip in the story sheet (the phone's transcript); the hotbar closes the gap a sold item
 * leaves.
 */
test.describe('trading (M21)', () => {
  test('buy from the card, sell from the story sheet; gold, notices, log lines, stock and a gapless hotbar', async ({ game, page }) => {
    await game.newAdventure()
    await game.sceneSettled()
    await game.turn('trade')
    const status = page.getByTestId('player-status')
    await expect(status.getByTestId('player-gold')).toHaveAccessibleName('Gold 10')

    // From the scene: the trader's card has Trade.
    await game.toScene()
    await game.tap(page.getByRole('button', { name: "Dismiss Pedlar Quill's words" }))
    if (game.phone) await game.look(true) // M16: a figure takes taps while highlighted
    await game.tap(page.getByRole('button', { name: 'Pedlar Quill: talk or examine' }))
    await game.tap(page.getByTestId('character-card').getByRole('button', { name: 'Trade with Pedlar Quill' }))
    const panel = page.getByRole('dialog', { name: 'Trade with Pedlar Quill' })
    await expect(panel).toBeVisible()
    await expect(panel.getByTestId('trade-gold')).toHaveAccessibleName('Your gold 10')
    await expect(panel.getByTestId('trade-ware')).toHaveCount(2)
    await expect(panel.getByTestId('trade-own').first()).toBeVisible()

    // Buy the oil, then the bread: each a step with its own log line and gold notice.
    await game.act(panel.getByRole('button', { name: 'Buy Lamp Oil for 6 gold' }))
    await expect(game.lastEntry).toContainText('You buy Lamp Oil from Pedlar Quill for 6 gold.')
    await expect(game.lastEntry.getByTestId('log-notice')).toContainText([/−6 gold: bought Lamp Oil from Pedlar Quill/])
    await expect(page.getByTestId('objective-toast').filter({ hasText: /−6 gold: bought Lamp Oil from Pedlar Quill/ })).toBeVisible()
    await expect(panel.getByTestId('trade-gold')).toHaveAccessibleName('Your gold 4')
    await expect(panel.getByTestId('trade-ware')).toHaveCount(1)
    await game.act(panel.getByRole('button', { name: 'Buy Travel Bread for 4 gold' }))
    await expect(panel.getByTestId('trade-gold')).toHaveAccessibleName('Your gold 0')
    await expect(panel.getByText('Pedlar Quill has nothing left to sell.')).toBeVisible()
    const bought = await slotNames(game)
    const oilSlot = bought.findIndex((s) => s.startsWith('Lamp Oil'))
    expect(oilSlot, JSON.stringify(bought)).toBeGreaterThanOrEqual(0)
    expect(bought[oilSlot + 1]).toMatch(/^Travel Bread/)
    await game.tap(panel.getByRole('button', { name: 'Close trade' }))
    await expect(panel).toHaveCount(0)

    // From the story sheet (the phone's transcript): the Trade chip. Sell the oil back.
    await game.story()
    await game.tap(page.getByTestId('trade-chip').filter({ hasText: 'Pedlar Quill' }))
    await expect(panel).toBeVisible()
    await game.act(panel.getByRole('button', { name: 'Sell Lamp Oil for 1 gold' }))
    await expect(game.lastEntry).toContainText('You sell Lamp Oil to Pedlar Quill for 1 gold.')
    await expect(game.lastEntry.getByTestId('log-notice')).toContainText([/\+1 gold: sold Lamp Oil to Pedlar Quill/])
    await expect(panel.getByTestId('trade-gold')).toHaveAccessibleName('Your gold 1')
    // It joined the pedlar's stock, at the buy price: a disabled row that says why.
    const oil = panel.getByTestId('trade-ware').filter({ hasText: 'Lamp Oil' })
    await expect(oil).toContainText('Not enough gold: Lamp Oil costs 6 and you have 1')
    await expect(oil.getByRole('button', { name: 'Buy Lamp Oil for 6 gold' })).toBeDisabled()
    await game.tap(panel.getByRole('button', { name: 'Close trade' }))

    // The bread moved left into the oil's slot: no gap.
    const after = await slotNames(game)
    expect(after[oilSlot]).toMatch(/^Travel Bread/)
    const firstEmpty = after.findIndex((s) => /^Empty slot/.test(s))
    expect(after.slice(firstEmpty).every((s) => /^Empty slot/.test(s)), JSON.stringify(after)).toBe(true)
    await expect(status.getByTestId('player-gold')).toHaveAccessibleName('Gold 1')

    // The trades are saved: a reload shows the same hotbar and gold.
    await page.reload()
    await game.ready()
    await game.story()
    await expect(page.getByTestId('player-status').getByTestId('player-gold')).toHaveAccessibleName('Gold 1')
    expect(await slotNames(game)).toEqual(after)
  })
})
