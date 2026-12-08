import { readFile } from 'node:fs/promises'
import { expect, test, type Game } from './fixtures'

/** Width and height from a PNG's IHDR chunk. */
function pngSize(buf: Buffer): { width: number; height: number } {
  expect(buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), 'PNG signature').toBe(true)
  expect(buf.subarray(12, 16).toString('ascii')).toBe('IHDR')
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) }
}

/** Download the postcard in one shape and check the file. */
async function downloadPostcard(game: Game, shape: 'Phone' | 'Wide') {
  const { page } = game
  const dialog = page.getByTestId('postcard-dialog')
  await game.tap(dialog.getByRole('radio', { name: shape }))
  await expect(dialog.getByRole('radio', { name: shape })).toHaveAttribute('aria-checked', 'true')
  // The postcard is painted on a canvas from the story's pictures.
  await expect(page.getByTestId('postcard-preview')).toBeVisible({ timeout: 60_000 })
  const downloadPromise = page.waitForEvent('download')
  await game.tap(dialog.getByRole('button', { name: 'Download PNG' }))
  const download = await downloadPromise
  const suffix = shape === 'Phone' ? 'phone' : 'wide'
  expect(download.suggestedFilename()).toBe(`the-lantern-of-hollowmere-postcard-${suffix}.png`)
  await expect(dialog.getByRole('status')).toHaveText(`Saved as the-lantern-of-hollowmere-postcard-${suffix}.png.`)
  const size = pngSize(await readFile(await download.path()))
  expect(size).toEqual(shape === 'Phone' ? { width: 1080, height: 1920 } : { width: 1920, height: 1080 })
  // The preview is the same picture.
  const preview = await page.getByTestId('postcard-preview').evaluate((img: HTMLImageElement) => ({ width: img.naturalWidth, height: img.naturalHeight }))
  expect(preview).toEqual(size)
}

test.describe('the ending', () => {
  test('play to the end: end screen, postcards in both shapes, a read-only finished save', async ({ game, page }) => {
    test.slow() // about 50 turns to an ending the pacing rules allow (M13)
    await game.newAdventure()
    await game.turn('hello, is anyone there?') // someone to remember on the postcard
    const end = page.getByTestId('ending-screen')
    // "finish the quest" pushes the story through the acts; the ending comes when the pacing allows.
    // (The ended card shows at once; the end screen itself is loaded on demand a moment later.)
    const endedCard = page.getByTestId('ended-card')
    for (let i = 0; i < 100 && !(await endedCard.count()); i++) {
      // M13: the act's fights come up on the way; the player answers them with the combat buttons.
      const attack = page.getByTestId('combat-controls').getByRole('button', { name: 'Attack', exact: true })
      if (await attack.isVisible()) await game.act(attack)
      else await game.turn('finish the quest')
    }
    await expect(end).toBeVisible()
    await expect(end).toHaveAttribute('data-outcome', 'victory')
    await expect(end).toHaveAccessibleName('Victory')
    await expect(page.getByTestId('epilogue')).toContainText(/^You managed to /)
    // The numbers come from reading the whole story back.
    const stats = page.getByTestId('end-stats')
    await expect(stats).toHaveAttribute('aria-busy', 'false', { timeout: 30_000 })
    await expect(stats).not.toContainText('…')
    await expect(stats).toContainText(/turns\s*\d+/)
    // The Weary Traveller, the trader and the foes of the act's fights (M13).
    await expect.poll(async () => Number(/met\s*(\d+)/.exec(await stats.innerText())?.[1] ?? 0)).toBeGreaterThanOrEqual(3)
    // M11: "finish" worked through the main quest on the way; the end screen lists it.
    await expect(end.getByTestId('end-quests')).toContainText('Relight the great lantern')

    // Postcard in both shapes, each downloaded as a PNG of the right size.
    await game.tap(end.getByRole('button', { name: 'Postcard' }))
    await expect(page.getByTestId('postcard-dialog')).toBeVisible()
    await downloadPostcard(game, 'Phone')
    await downloadPostcard(game, 'Wide')
    await game.tap(page.getByRole('button', { name: 'Close postcard' }))
    await expect(page.getByTestId('postcard-dialog')).toHaveCount(0)

    // "Read the story": the log stays readable; nothing can be played any more.
    await game.tap(end.getByRole('button', { name: 'Read the story' }))
    await expect(end).toHaveCount(0)
    const ended = page.getByTestId('ended-card')
    await expect(ended).toContainText('The adventure has ended — victory.')
    await expect(game.input).toHaveCount(0)
    await expect(game.hotbar).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Look for things to examine' })).toHaveCount(0)
    await expect(game.entries.last()).toBeVisible()

    // The saves screen marks it finished; it still uses a slot.
    await game.tap(ended.getByRole('link', { name: 'Back to your adventures' }))
    const card = page.getByRole('article', { name: 'The Lantern of Hollowmere' })
    await expect(card).toHaveAttribute('data-status', 'ended')
    await expect(card.getByTestId('finished-badge')).toHaveText(/Finished\s*Victory\s*· still uses a slot until deleted/)
    await expect(page.getByTestId('save-count')).toContainText('1 / 5 save slots used')

    // Reopening shows the ending again, read-only.
    await game.tap(card.getByRole('button', { name: 'View ending' }))
    await expect(end).toBeVisible({ timeout: 30_000 })
    await game.tap(end.getByRole('button', { name: 'Read the story' }))
    await expect(page.getByTestId('ended-card')).toBeVisible()
    await expect(game.input).toHaveCount(0)

    // The postcard straight from the saves screen.
    await game.tap(page.getByTestId('ended-card').getByRole('link', { name: 'Back to your adventures' }))
    await game.tap(card.getByRole('button', { name: 'Postcard of The Lantern of Hollowmere' }))
    await expect(page.getByTestId('postcard-dialog')).toBeVisible()
    await expect(page.getByTestId('postcard-preview')).toBeVisible({ timeout: 60_000 })
  })
})
