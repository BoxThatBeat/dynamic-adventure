import { expect, firestoreDocExists, test, type Game } from './fixtures'

const shot = async (game: Game, name: string) => {
  if (process.env.E2E_SHOTS_DIR) await game.page.screenshot({ path: `${process.env.E2E_SHOTS_DIR}/${test.info().project.name}-${name}.png` })
}

/**
 * The storybook (M15): written once (demo storyteller), one chapter per place with its picture,
 * opened complete (no half-loaded book), and every frame sized before its picture arrives.
 */
async function readStorybook(game: Game, opts: { minChapters: number }) {
  const { page } = game
  const book = page.getByTestId('storybook')
  // One calm loading state, then the whole book at once.
  await expect(book).toBeVisible({ timeout: 90_000 })
  await expect(page.getByTestId('storybook-loading')).toHaveCount(0)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('The Lantern of Hollowmere')
  await expect(page.getByTestId('storybook-hero')).toHaveText(/^The tale of \S/)
  await expect(page.getByTestId('storybook-outcome')).toContainText('Victory')
  const chapters = book.getByTestId('storybook-passage')
  const count = await chapters.count()
  expect(count).toBeGreaterThanOrEqual(opts.minChapters)
  // Every place once; its name heads the chapter and is the picture's alt text.
  const ids = await chapters.evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.roomId))
  expect(new Set(ids).size).toBe(count)
  await expect(page.getByRole('heading', { level: 2 })).toHaveCount(count)
  const first = chapters.first()
  const firstName = (await first.getByRole('heading', { level: 2 }).innerText()).split('\n').at(-1)!.trim()
  await expect(first.getByTestId('storybook-picture')).toHaveAttribute('alt', firstName)
  // The demo storyteller wrote every passage (named hero, no numbers), the last one with the ending.
  await expect(chapters.last()).toContainText('the story closed')
  // The first pictures were decoded before the book opened.
  const firstPicture = await first.getByTestId('storybook-picture').evaluate((img: HTMLImageElement) => ({ complete: img.complete, w: img.naturalWidth }))
  expect(firstPicture.complete && firstPicture.w > 0).toBe(true)
  await shot(game, 'storybook-title')
  // Scroll through: frames keep the size they had before their pictures loaded (no layout jumps).
  const frames = book.getByTestId('storybook-frame')
  const before = await frames.evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().height)))
  expect(before.length).toBeGreaterThanOrEqual(Math.ceil(count / 2))
  expect(before.every((h) => h > 100)).toBe(true)
  await first.scrollIntoViewIfNeeded()
  await shot(game, 'storybook-chapter')
  await chapters.last().scrollIntoViewIfNeeded()
  await expect.poll(() => frames.last().getByRole('img').evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0), { timeout: 30_000 }).toBe(true)
  const after = await frames.evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().height)))
  expect(after).toEqual(before)
  await shot(game, 'storybook-end')
}

test.describe('the ending', () => {
  test('play to the end: end screen, the storybook, a read-only finished save', async ({ game, page }) => {
    test.slow() // about 50 turns to an ending the pacing rules allow (M13)
    await game.newAdventure()
    await game.turn('hello, is anyone there?') // someone for the storybook to remember
    const end = page.getByTestId('ending-screen')
    // "finish the quest" pushes the story through the acts; the ending comes when the pacing allows.
    // (The ended card shows at once; the end screen itself is loaded on demand a moment later.)
    const endedCard = page.getByTestId('ended-card')
    for (let i = 0; i < 100 && !(await endedCard.count()); i++) {
      // M13: the act's fights come up on the way; the player answers them with the combat buttons.
      const attack = page.getByTestId('combat-controls').getByRole('button', { name: 'Attack', exact: true })
      // The dice can lose a fight: get back up from the checkpoint and carry on.
      const getUp = page.getByRole('button', { name: 'Get up', exact: true })
      if (await getUp.isVisible()) await getUp.click()
      else if (await attack.isVisible()) await game.act(attack)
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

    // M15: the storybook, from the end screen; closing it returns to the end screen.
    await game.tap(end.getByRole('button', { name: 'Storybook' }))
    await expect(page).toHaveURL(/#\/story\/[A-Za-z0-9_-]+\/from-ending$/)
    const adventureId = /#\/story\/([A-Za-z0-9_-]+)/.exec(page.url())![1]!
    await readStorybook(game, { minChapters: 10 })
    expect(await firestoreDocExists(`adventures/${adventureId}/storybook/book`)).toBe(true)
    await game.tap(page.getByRole('button', { name: 'Back to the ending' }).first())
    await expect(end).toBeVisible({ timeout: 30_000 })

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

    // The storybook straight from the saves screen: the stored book opens.
    await game.tap(page.getByTestId('ended-card').getByRole('link', { name: 'Back to your adventures' }))
    await game.tap(card.getByRole('button', { name: 'Storybook of The Lantern of Hollowmere' }))
    await expect(page).toHaveURL(/#\/story\/[A-Za-z0-9_-]+$/)
    await expect(page.getByTestId('storybook')).toBeVisible({ timeout: 30_000 })
    await expect(page.getByTestId('storybook').getByTestId('storybook-passage').first()).toBeVisible()
    await game.tap(page.getByRole('button', { name: 'Back to your adventures' }).first())
    await expect(card).toBeVisible()
  })
})
