import { expect, patchFirestoreDoc, test, type Game } from './fixtures'

/**
 * M11: the main quest and the journal, a quest toast, a quest item that cannot be dropped, one
 * player health bar in and out of a fight, no tension display, and losing the main quest running
 * the death flow (a life, the checkpoint) and in the end the defeat ending, in its own words.
 * Played with the demo storyteller, whose main quest starts with "Find the old map" and asks that
 * the Weary Traveller lives. Set E2E_SHOTS_DIR to keep screenshots of the journal and the HUD.
 */

async function shot(game: Game, name: string): Promise<void> {
  const dir = process.env.E2E_SHOTS_DIR
  if (!dir) return
  await game.page.screenshot({ path: `${dir}/${test.info().project.name}-${name}.png` })
}

/** Player health readouts on screen: only the header's (M11). */
const healthBars = (game: Game) => game.page.getByLabel(/^(Your health|Health) \d+ of \d+$/)

test.describe('objectives (M11)', () => {
  test('the quest intro and journal, a toast, a quest item kept safe, one health bar, no tension', async ({ game, page }) => {
    await game.newAdventure()
    await game.sceneSettled()
    await game.story() // phone: the story sheet is the transcript (M16)

    // The main quest is shown once, after the loading screen, in the story sheet.
    const intro = page.getByTestId('quest-intro')
    await expect(intro).toContainText('Relight the great lantern')
    await expect(intro).toContainText('Keep Weary Traveller alive: if they fall, the quest is lost.')
    await game.tap(intro.getByRole('button', { name: 'Got it' }))
    await expect(intro).toHaveCount(0)

    // One health bar (the header's), no tension anywhere.
    await expect(healthBars(game)).toHaveCount(1)
    await expect(page.getByTestId('player-hp')).toBeVisible()
    await expect(page.locator('[data-tension]')).toHaveCount(0)
    await expect(page.getByTestId('progress-cue')).not.toHaveAccessibleName(/tension/i)
    await shot(game, 'journal-closed')

    // The journal: the main quest, this chapter's steps unticked, the warning, no side quests yet.
    const button = page.getByRole('button', { name: 'Journal: your quests' })
    await game.tap(button)
    const journal = page.getByRole('dialog', { name: 'Journal' })
    await expect(journal).toBeVisible()
    const main = journal.getByTestId('journal-main')
    await expect(main).toContainText('Relight the great lantern')
    await expect(main.locator('[data-step-state=open]')).toHaveText(['Find the old map(to do)', 'Reach the mossy passage(to do)'])
    await expect(main.getByTestId('quest-warning')).toContainText('Keep Weary Traveller alive')
    await expect(journal).toContainText('None right now.')
    await expect(journal).not.toContainText(/\d/)
    await shot(game, 'journal-open')
    await game.tap(journal.getByRole('button', { name: 'Close the journal' }))
    await expect(journal).toHaveCount(0)
    if (!game.touch) await expect(button).toBeFocused()

    // "onward" works on the quest: the map turns up, and a toast says the step is done.
    await game.turn('onward')
    await expect(page.getByTestId('objective-toast').filter({ hasText: 'Find the old map' })).toBeVisible()
    await expect(game.hotbarItem('Old Map')).toBeVisible()
    // The toast never takes a tap meant for the scene.
    await expect(page.getByTestId('objective-toasts')).toHaveCSS('pointer-events', 'none')
    await game.tap(button)
    await expect(journal.locator('[data-step-state=done]')).toHaveText(['✓Find the old map(done)'])
    await page.keyboard.press('Escape')
    await expect(journal).toHaveCount(0)

    // The map is needed: no Drop, Combine or Drink, and the panel says why.
    await game.tap(game.hotbarItem('Old Map'))
    const panel = page.getByTestId('item-panel')
    await expect(panel.getByTestId('item-needed')).toContainText('Needed for the quest “Relight the great lantern”')
    await expect(panel.getByRole('button', { name: /Drop|Combine/ })).toHaveCount(0)
    await game.tap(panel.getByRole('button', { name: 'Deselect item' }))

    // A fight: still one health bar (the header's); the journal sits in the combat controls.
    const controls = page.getByTestId('combat-controls')
    for (let i = 0; i < 8 && !(await controls.isVisible()); i++) await game.turn(i === 0 ? 'attack whatever lurks here' : 'attack it')
    await expect(controls).toBeVisible()
    await expect(healthBars(game)).toHaveCount(1)
    await expect(controls.getByLabel(/Your health/)).toHaveCount(0)
    await expect(controls.getByRole('button', { name: 'Journal: your quests' })).toBeVisible()
    await shot(game, 'hud-combat')
  })

  test('losing the main quest: the death flow in its own words, then the defeat ending', async ({ game, page }) => {
    test.slow()
    const id = await game.newAdventure()
    await game.sceneSettled()
    await game.turn('hello, is anyone there?') // the Weary Traveller, who must live
    await game.sceneSettled({ sprites: 1 })
    await expect(page.getByTestId('quest-intro')).toHaveCount(0) // gone after the first turn

    const lost = page.getByRole('dialog', { name: 'The quest is lost' })
    const controls = page.getByTestId('combat-controls')
    const strike = async () => {
      await game.turn('attack the traveller')
      for (let i = 0; i < 20 && !(await lost.isVisible()) && !(await page.getByTestId('ended-card').count()); i++) {
        if (!(await controls.isVisible())) break
        await game.act(controls.getByRole('button', { name: 'Attack', exact: true }))
      }
    }
    await strike()
    await expect(lost).toBeVisible()
    await expect(lost).toContainText('Weary Traveller has fallen, and with them the quest.')
    await expect(lost.getByTestId('death-restore')).toContainText(/^Time turns back\. You find yourself in Hollowmere Gate/)
    await expect(lost.getByTestId('lives-left')).toHaveText('2 of 3 lives left')
    await game.tap(lost.getByRole('button', { name: 'Try again' }))
    await expect(lost).toHaveCount(0)
    // Time turned back: the traveller stands again, the quest is still open.
    await expect(game.scene.getByRole('figure', { name: 'Weary Traveller' })).toBeVisible()

    // The last life: the same flow ends the story with a defeat.
    await patchFirestoreDoc(`adventures/${id}`, { player: { mapValue: { fields: { deaths: { integerValue: '2' } } } } }, ['player.deaths'])
    await expect(page.getByTestId('player-lives')).toHaveAccessibleName('Lives 1 of 3')
    await strike()
    const end = page.getByTestId('ending-screen')
    await expect(end).toBeVisible({ timeout: 30_000 })
    await expect(end).toHaveAttribute('data-outcome', 'defeat')
    await expect(end).toContainText('Your quest was lost for good.')
    await expect(end.getByTestId('end-quests')).toHaveCount(0)
  })
})
