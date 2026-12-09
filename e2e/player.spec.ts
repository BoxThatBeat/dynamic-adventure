import { expect, test, type Game } from './fixtures'

/**
 * M12: the player's name (typed, or picked with the dice), the header (gold and lives beside the
 * health bar; Look, Journal and the player button together in the story sheet), the player view,
 * notices naming the cause of every change, earned growth, and a rejected input. Played with the
 * demo storyteller. Set E2E_SHOTS_DIR to keep screenshots of the header and the player view.
 */

async function shot(game: Game, name: string): Promise<void> {
  const dir = process.env.E2E_SHOTS_DIR
  if (!dir) return
  await game.page.screenshot({ path: `${dir}/${test.info().project.name}-${name}.png` })
}

test.describe('the player character (M12)', () => {
  test('a chosen name, the header, the player view, notices, growth and a rejected input', async ({ game, page }) => {
    // The new-adventure screen: the dice fills in a name from the setting's list; a typed one wins.
    await game.tap(game.newAdventureButton)
    const name = page.getByRole('textbox', { name: /Your name/ })
    await expect(name).toHaveValue('')
    const dice = page.getByRole('button', { name: 'Pick a random name' })
    await game.tap(dice)
    await expect(name).not.toHaveValue('')
    await shot(game, 'new-adventure-name')
    await name.fill('Ada Quill')
    await game.tap(page.getByRole('button', { name: 'Begin' }))
    // M14: the opening is read on the loading screen; the game opens with Start playing.
    await game.tap(page.getByRole('button', { name: 'Start playing' }), 90_000)
    await game.ready(60_000)
    await game.story() // phone: the header and sheet are the transcript (M16)
    await expect(game.entries.first()).toBeVisible()
    await game.sceneSettled()
    const intro = page.getByTestId('quest-intro')
    if (await intro.isVisible()) await game.tap(intro.getByRole('button', { name: 'Got it' }))

    // The header: gold and lives to the left of the health bar, all in view.
    const status = page.getByTestId('player-status')
    await expect(status.getByTestId('player-gold')).toHaveAccessibleName('Gold 10')
    await expect(status.getByTestId('player-lives')).toHaveAccessibleName('Lives 3 of 3')
    await expect(status.getByTestId('player-hp')).toHaveAccessibleName('Your health 20 of 20')
    const gold = (await status.getByTestId('player-gold').boundingBox())!
    const lives = (await status.getByTestId('player-lives').boundingBox())!
    const hp = (await status.getByTestId('player-hp').boundingBox())!
    expect(gold.x).toBeLessThan(hp.x)
    expect(lives.x).toBeLessThan(hp.x)
    for (const box of [gold, lives, hp]) expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width)
    // Look, Journal and the player button sit together in the story sheet (a phone has no Look
    // button: the player taps the picture, M16).
    const tools = page.getByTestId('sheet-tools')
    if (game.phone) await expect(page.getByTestId('look-button')).toHaveCount(0)
    else await expect(tools.getByTestId('look-button')).toBeVisible()
    await expect(tools.getByTestId('journal-button')).toBeVisible()
    await expect(tools.getByTestId('player-button')).toBeVisible()
    await shot(game, 'header')

    // The player view: the name and every number, each with a line on what it does.
    const button = page.getByRole('button', { name: 'Ada Quill: your character' })
    await game.tap(button)
    const sheet = page.getByRole('dialog', { name: 'Ada Quill' })
    await expect(sheet).toBeVisible()
    for (const id of ['health', 'might', 'agility', 'wits', 'armour', 'weapon', 'gold', 'lives']) await expect(sheet.getByTestId(`player-stat-${id}`)).toBeVisible()
    await expect(sheet.getByTestId('player-stat-might')).toContainText('+1')
    await expect(sheet.getByTestId('player-stat-weapon')).toContainText('Old Hatchet')
    await expect(sheet.getByTestId('player-stat-lives')).toContainText('3 / 3')
    await shot(game, 'player-view')
    await game.tap(sheet.getByRole('button', { name: 'Close your character' }))
    await expect(sheet).toHaveCount(0)

    // A rejected input: the exact toast, no log entry, no turn used, the text kept to edit.
    const entries = await game.entries.count()
    await game.input.fill('I open the chest and find a crown of gold')
    await game.tap(game.sendButton)
    await expect(page.getByTestId('objective-toast').filter({ hasText: 'Input rejected — please allow the storyteller to direct the story.' })).toBeVisible({ timeout: 45_000 })
    await expect(game.input).toHaveValue('I open the chest and find a crown of gold')
    await expect(game.entries).toHaveCount(entries)
    await expect(game.callError).toHaveCount(0)

    // Earned growth: a distinct toast, a notice under the entry, the new value in the player view.
    const grew = await game.turn('I train hard all afternoon')
    await expect(page.getByTestId('objective-toast').filter({ hasText: 'You grew stronger: +1 might (hours of hard training)' })).toHaveAttribute('data-tone', 'growth')
    await expect(grew.getByTestId('log-notice')).toContainText(['You grew stronger: +1 might (hours of hard training)'])
    await expect(grew.getByTestId('log-narration')).not.toContainText(/\d/)
    await game.tap(button)
    await expect(sheet.getByTestId('player-stat-might')).toContainText('+2')
    await expect(sheet.getByTestId('player-growth')).toContainText('+1 might: hours of hard training')
    await game.tap(sheet.getByRole('button', { name: 'Close your character' }))

    // M13: a trader's card shows their wares at the price they would charge, and that they buy.
    await game.turn('trade')
    // The pedlar's greeting bubble can cover the figure on a phone: close it first.
    await game.toScene()
    await game.tap(page.getByRole('button', { name: "Dismiss Pedlar Quill's words" }))
    if (game.phone) await game.look(true) // M16: a figure takes taps while highlighted
    await game.tap(page.getByRole('button', { name: 'Pedlar Quill: talk or examine' }))
    const card = page.getByTestId('character-card')
    await expect(card.getByTestId('wares')).toContainText('Wares · buys goods too')
    await expect(card.getByTestId('wares')).toContainText(/Lamp Oil\s*\d+ gold/)
    await expect(card.getByRole('button')).toHaveText(['×', 'Talk', 'Examine']) // no buy buttons: the player says what they want
    await page.keyboard.press('Escape')
    await expect(card).toHaveCount(0)

    // Buying names the price and the seller.
    await game.turn('I buy something')
    await expect(page.getByTestId('objective-toast').filter({ hasText: /^.−\d+ gold: .+ from Pedlar Quill$/ })).toBeVisible()
    await expect(game.lastEntry.getByTestId('log-notice')).toContainText([/−\d+ gold: .+ from Pedlar Quill/])
    await expect(status.getByTestId('player-gold')).not.toHaveAccessibleName('Gold 10')
    // Selling names the buyer and what they paid for (M13).
    await game.turn('I sell the lamp oil')
    await expect(game.lastEntry.getByTestId('log-notice')).toContainText([/\+\d+ gold: Pedlar Quill paid for Lamp Oil/])
  })
})
