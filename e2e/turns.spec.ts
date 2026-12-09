import { expect, patchFirestoreDoc, test } from './fixtures'

test.describe('the turn loop', () => {
  test('a typed turn shows pending, lands in the log, auto-saves, and survives a reload', async ({ game }) => {
    const { page } = game
    await game.newAdventure()
    await game.story() // phone: the story is in the transcript (M16)
    const header = game.header
    await expect(header.getByRole('heading', { level: 1 })).toHaveText('The Lantern of Hollowmere')
    await expect(game.entries).toHaveCount(1)
    await expect(game.entries.first()).toHaveAttribute('data-n', '0') // the opening
    await expect(game.entries.first()).toContainText('You stand at Hollowmere Gate.')
    await expect(game.sendButton).toBeDisabled() // nothing typed yet

    // Send: the line shows as pending ("The story unfolds…") until the server has answered.
    await game.input.fill('look around')
    await game.tap(game.sendButton)
    const pending = page.getByTestId('log-pending')
    await expect(pending).toContainText('look around')
    await expect(pending).toContainText('The story unfolds…')
    await expect(pending).toHaveCount(0, { timeout: 45_000 })
    await expect(game.entries).toHaveCount(2)
    const entry = game.lastEntry
    await expect(entry).toHaveAttribute('data-n', '1')
    await expect(entry).toContainText('look around')
    await expect(game.input).toHaveValue('')
    // Every step saves on the server: "Saved" flashes, then a quiet "Auto-saved …".
    const saved = page.getByTestId('saved-indicator')
    await expect(saved).toHaveText('Saved')
    if (!game.touch) await expect(saved).toBeVisible() // phones have no room for it in the header
    await expect(saved).toHaveText(/^Auto-saved /, { timeout: 10_000 })
    if (!game.touch) await expect(header).toContainText('Turn 1')

    // Enter sends too (Shift+Enter would be a new line).
    await game.input.fill('go north')
    const before = await game.lastN()
    await game.input.press('Enter')
    await game.waitForStep(before)
    await expect(game.lastEntry).toContainText('go north')
    await expect(game.scene.getByRole('heading', { level: 2 })).not.toHaveText('Hollowmere Gate')
    const room = await game.scene.getByRole('heading', { level: 2 }).innerText()

    // State lives on the server: a reload shows the same log, room and turn.
    await page.reload()
    await game.ready()
    await game.story()
    await expect(game.entries).toHaveCount(3)
    await expect(game.lastEntry).toHaveAttribute('data-n', '2')
    await expect(game.scene.getByRole('heading', { level: 2 })).toHaveText(room)
    if (!game.touch) await expect(header).toContainText('Turn 2')

    // Hide the log: only the newest entry stays; Show brings the rest back. (A phone's transcript
    // is the whole log, full screen: there is nothing to hide it for, M16.)
    if (game.phone) {
      await expect(page.getByRole('button', { name: /Hide log|Show log/ })).toHaveCount(0)
      return
    }
    await game.tap(page.getByRole('button', { name: 'Hide log' }))
    await expect(game.entries).toHaveCount(1)
    await expect(game.entries.first()).toHaveAttribute('data-n', '2')
    await game.tap(page.getByRole('button', { name: 'Show log' }))
    await expect(game.entries).toHaveCount(3)
  })

  test('going offline shows a banner; back online the game carries on', async ({ game, context }) => {
    const { page } = game
    await game.newAdventure()
    const banner = page.getByTestId('offline-banner')
    await expect(banner).toHaveCount(0)

    await context.setOffline(true)
    await expect(banner).toHaveText("You're offline. The game will reconnect by itself; your progress is saved.")
    await context.setOffline(false)
    await expect(banner).toHaveText('Back online.')
    await expect(banner).toHaveCount(0, { timeout: 10_000 })

    // The connection really came back: a turn goes through.
    await game.turn('look around')
    await expect(game.lastEntry).toContainText('look around')
  })

  test('the server rate limit shows a friendly message, and Retry goes through once allowed', async ({ game }) => {
    const { page } = game
    await game.newAdventure()
    await game.turn('look around')

    // Empty this player's turn bucket on the server (as five quick turns in a row would). The
    // refill rate is production's (one turn per 3 s), so the next turn is refused for real.
    const uid = await game.uid()
    await patchFirestoreDoc(
      `users/${uid}`,
      { rate: { mapValue: { fields: { turn: { mapValue: { fields: { tokens: { doubleValue: 0 }, atMs: { integerValue: String(Date.now()) } } } } } } } },
      ['rate.turn'],
    )
    const before = await game.lastN()
    await game.input.fill('search the room')
    await game.tap(game.sendButton)
    const alert = game.callError
    await expect(alert).toContainText(/You're going a little fast\. Try again in (\d+ seconds|a moment)\./)
    await expect(alert.getByRole('button', { name: 'Retry' })).toBeVisible()
    // Nothing was played or lost: the text is still in the box, no new entry.
    await expect(game.input).toHaveValue('search the room')
    expect(await game.lastN()).toBe(before)
    await expect(page.getByTestId('log-pending')).toHaveCount(0)

    // Retry until the bucket has a token again (about 3 s); a too-early Retry just says so again.
    await expect(async () => {
      if (await alert.isVisible()) await game.tap(alert.getByRole('button', { name: 'Retry' }))
      await expect.poll(() => game.lastN(), { timeout: 2_000 }).toBeGreaterThan(before)
    }).toPass({ timeout: 20_000, intervals: [1_000] })
    await expect(alert).toHaveCount(0)
    await expect(game.lastEntry).toContainText('search the room')
    await expect(game.input).toHaveValue('')
  })
})
