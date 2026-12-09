import { expect, test, type Game } from './fixtures'

/**
 * M16: the phone layout. The scene fills the screen with one Story button; a full-screen transcript
 * slides up with everything else; tapping the picture shows what can be tapped, and a tapped
 * highlight puts its words in the input instead of playing them. Phone project only (the desktop
 * project is the check that the wide layout did not change). Set E2E_SHOTS_DIR for screenshots.
 */

async function shot(game: Game, name: string): Promise<void> {
  const dir = process.env.E2E_SHOTS_DIR
  if (!dir) return
  await game.page.waitForTimeout(300) // the slide and bubble layout settle
  await game.page.screenshot({ path: `${dir}/${test.info().project.name}-${name}.png` })
}

/** Remember the scene's DOM nodes, to prove later that opening the transcript did not rebuild them. */
const markScene = (game: Game) =>
  game.page.evaluate(() => {
    const w = window as unknown as { __m16: Element[] }
    w.__m16 = [document.querySelector('[data-testid=scene]')!, document.querySelector('[data-testid=scene-background] img[data-layer=shown]')!]
  })
const sceneKept = (game: Game) =>
  game.page.evaluate(() => {
    const w = window as unknown as { __m16: Element[] }
    return w.__m16[0] === document.querySelector('[data-testid=scene]') && w.__m16[1] === document.querySelector('[data-testid=scene-background] img[data-layer=shown]')
  })

test.describe('the phone layout (M16)', () => {
  test.skip(({ isMobile }) => !isMobile, 'phone layout only')

  test('the scene alone first; the Story button slides up the whole story; its button, Escape and Back close it', async ({ game, page }) => {
    await game.newAdventure()
    await game.sceneSettled()
    // The scene fills the screen: no header, no sheet, no Look button; one button at the bottom.
    await expect(page.locator('[data-layout=phone]')).toBeVisible()
    expect(await game.scene.boundingBox()).toEqual({ x: 0, y: 0, width: 390, height: 844 })
    await expect(game.storyButton).toBeVisible()
    await expect(game.transcript).toHaveAttribute('data-open', 'false')
    for (const hidden of [game.input, game.hotbar, page.getByTestId('player-status'), page.getByTestId('sound-button')]) await expect(hidden).toBeHidden()
    await expect(page.getByTestId('look-button')).toHaveCount(0)
    await expect(page.getByTestId('look-hint')).toHaveText('Tap the picture to see what you can do.')
    const bottom = await page.evaluate(() => document.elementFromPoint(195, 844 - 40)?.closest('[data-testid=story-button]') !== null)
    expect(bottom).toBe(true)
    await shot(game, 'm16-scene-only')
    await markScene(game)
    const url = page.url()

    // Open: a modal dialog covering the whole screen, with everything that was in the sheet and header.
    await game.tap(game.storyButton)
    await expect(game.transcript).toHaveAttribute('data-open', 'true')
    await expect(game.transcript).toHaveAttribute('role', 'dialog')
    await expect(game.transcript).toHaveAttribute('aria-modal', 'true')
    await expect(game.transcript).toBeInViewport({ ratio: 0.99 })
    await expect.poll(() => game.transcript.boundingBox()).toEqual({ x: 0, y: 0, width: 390, height: 844 }) // once the slide is over
    await expect(game.transcript).toBeFocused()
    for (const shown of [
      game.input,
      game.hotbar,
      page.getByTestId('player-status'),
      page.getByTestId('sound-button'),
      page.getByRole('link', { name: 'Back to your adventures' }),
      page.getByTestId('player-button'),
      page.getByTestId('journal-button'),
      page.getByTestId('ground-items'),
      game.entries.first(),
    ])
      await expect(shown).toBeVisible()
    await expect(page.getByRole('button', { name: /Hide log|Show log/ })).toHaveCount(0) // the log is the whole screen
    await shot(game, 'm16-transcript')
    // The scene underneath was neither rebuilt nor sent back through the scene gate.
    await expect(page.locator('[data-scene]')).toHaveAttribute('data-scene', 'shown')
    expect(await sceneKept(game)).toBe(true)

    // Its own button closes it (the slide back down), and focus goes back to the Story button.
    await game.tap(game.sceneButton)
    await expect(game.transcript).toHaveAttribute('data-open', 'false')
    await expect(game.input).toBeHidden()
    await expect(game.storyButton).toBeFocused()

    // Browser Back closes it and stays in the game.
    await game.story()
    await page.goBack()
    await expect(game.transcript).toHaveAttribute('data-open', 'false')
    expect(page.url()).toBe(url)
    await expect(game.storyButton).toBeVisible()

    // Escape closes it too.
    await game.story()
    await page.keyboard.press('Escape')
    await expect(game.transcript).toHaveAttribute('data-open', 'false')
    expect(await sceneKept(game)).toBe(true)
  })

  test('tap the picture to look; a highlight puts its words in the input; sent unedited it counts as the tap, edited it does not', async ({ game, page }) => {
    await game.newAdventure()
    await game.turn('hello, is anyone there?') // the Weary Traveller: someone to highlight
    await game.toScene()
    await game.sceneSettled({ sprites: 1 })
    const scene = page.locator('[data-looking]')
    const spots = page.getByTestId('hotspot')
    await expect(scene).toHaveAttribute('data-looking', 'false')
    await expect(spots).toHaveCount(0) // nothing to find by accident: a tap on the picture is Look

    // A tap on a bubble is the bubble's, not Look.
    await page.getByRole('region', { name: 'Weary Traveller says' }).getByTestId('speech-text').tap()
    await expect(scene).toHaveAttribute('data-looking', 'false')

    // Tap the picture: every hotspot and the character are highlighted; tap it again: gone.
    await game.look(true)
    await expect(spots.and(page.locator('[data-shown=true]'))).toHaveCount(3)
    await expect(page.getByTestId('hotspot-layer')).toContainText('Rusty lever')
    await expect(game.scene.locator('figure[data-highlighted=true]')).toHaveCount(1)
    await expect(page.getByTestId('look-hint')).toHaveText('Tap a highlight to act. Tap elsewhere to stop looking.')
    await shot(game, 'm16-highlights')
    await game.look(false)
    await expect(spots).toHaveCount(0)
    await expect(game.scene.locator('figure[data-highlighted=true]')).toHaveCount(0)

    // A highlighted character: the card, and Examine puts its words in the input. (The greeting's
    // bubble covers the figure on a phone: close it first.)
    await game.tap(page.getByRole('button', { name: "Dismiss Weary Traveller's words" }))
    await game.look(true)
    await game.tap(page.getByRole('button', { name: 'Weary Traveller: talk or examine' }))
    const card = page.getByTestId('character-card')
    await expect(card).toBeVisible()
    await expect(scene).toHaveAttribute('data-looking', 'false')
    let before = await game.lastN()
    await game.tap(card.getByRole('button', { name: 'Examine' }))
    await expect(game.transcript).toHaveAttribute('data-open', 'true')
    await expect(game.input).toHaveValue('I take a closer look at Weary Traveller')
    await game.tap(game.sendButton)
    await game.waitForStep(before)
    await expect(game.lastEntry).toContainText('You tapped: I take a closer look at Weary Traveller')
    await expect(game.input).toHaveValue('')

    // The lever: its words wait in the input; nothing is played until Send.
    await game.look(true)
    const lever = page.locator('[data-hotspot-id=rusty-lever]')
    before = await game.lastN()
    await lever.tap()
    await expect(game.transcript).toHaveAttribute('data-open', 'true')
    await expect(game.input).toHaveValue('I examine the rusty lever')
    await expect(scene).toHaveAttribute('data-looking', 'false')
    await shot(game, 'm16-inserted')
    await page.waitForTimeout(1_000)
    expect(await game.lastN()).toBe(before)
    await expect(page.getByTestId('log-pending')).toHaveCount(0)
    // Sent as it was put in: the hotspot's own action (dice card, marked used).
    await game.tap(game.sendButton)
    await game.waitForStep(before)
    await expect(game.lastEntry).toContainText('You tapped: I examine the rusty lever')
    await expect(game.lastEntry.getByTestId('dice-result')).toHaveAttribute('aria-label', /^examine the rusty lever: rolled/)
    await game.look(true)
    await expect(spots).toHaveCount(2)
    await expect(lever).toHaveCount(0)

    // Another one (a feature, not the way out, which would leave the room), edited before sending:
    // an ordinary typed turn; the hotspot stays on offer.
    // (Tapped where no character stands over it: sprites are drawn above hotspots, M13.)
    const other = page.locator('[data-testid=hotspot][aria-label^="I examine"]').first()
    const id = (await other.getAttribute('data-hotspot-id'))!
    const words = (await other.getAttribute('aria-label'))!
    const spot = await other.evaluate((el) => {
      const r = el.getBoundingClientRect()
      for (let y = r.top + 4; y < r.bottom; y += 6) for (let x = r.left + 4; x < r.right; x += 6) if (document.elementFromPoint(x, y)?.closest('[data-testid=hotspot]') === el) return { x, y }
      throw new Error('hotspot entirely covered')
    })
    await page.touchscreen.tap(spot.x, spot.y)
    await expect(game.input).toHaveValue(words)
    await game.input.fill(`${words} very carefully`)
    before = await game.lastN()
    await game.tap(game.sendButton)
    await game.waitForStep(before)
    await expect(game.lastEntry).toContainText(`${words} very carefully`)
    await expect(game.lastEntry).not.toContainText('You tapped:')
    await game.look(true)
    await expect(page.locator(`[data-hotspot-id="${id}"]`)).toHaveCount(1)

    // The server keeps it that way.
    await page.reload()
    await game.ready()
    await game.look(true)
    await expect(spots).toHaveCount(2)
    await expect(lever).toHaveCount(0)
    await expect(page.locator(`[data-hotspot-id="${id}"]`)).toHaveCount(1)
  })

  test('Reply jumps to the transcript; a changed scene is cued; draft, scroll and sound survive close and open', async ({ game, page }) => {
    await game.newAdventure()
    await game.story()
    await expect(game.sceneButton).toHaveAttribute('data-cue', '')

    // Someone arrives while the player reads: the "back to the scene" button says so.
    await game.turn('hello, is anyone there?')
    await expect(game.transcript).toHaveAttribute('data-open', 'true') // the transcript stays up after a turn
    await expect(game.sceneButton).toHaveAttribute('data-cue', 'arrival')
    await expect(game.sceneButton).toHaveAccessibleName('Back to the scene: someone has arrived')
    await expect(page.getByTestId('scene-cue')).toContainText('Someone has arrived')
    await shot(game, 'm16-cue')
    // Looking at the scene clears the cue.
    await game.tap(page.getByTestId('scene-cue'))
    await expect(game.transcript).toHaveAttribute('data-open', 'false')
    await expect(page.getByRole('region', { name: 'Weary Traveller says' })).toBeVisible()

    // Reply: straight to the transcript, talking to them, the keyboard's input focused.
    await game.tap(page.getByRole('button', { name: 'Reply to Weary Traveller' }))
    await expect(game.transcript).toHaveAttribute('data-open', 'true')
    await expect(game.sceneButton).toHaveAttribute('data-cue', '')
    await expect(page.getByTestId('addressee')).toHaveText(/Talking to Weary Traveller/)
    await expect(game.input).toBeFocused()
    await expect(game.input).toHaveAttribute('placeholder', 'Say something to Weary Traveller…')
    const before = await game.lastN()
    await game.input.fill('pleased to meet you')
    await game.tap(game.sendButton)
    await game.waitForStep(before)
    await expect(game.lastEntry).toContainText('To Weary Traveller:')
    await expect(game.sceneButton).toHaveAttribute('data-cue', '') // same scene: no cue

    // A new place.
    await game.turn('go north')
    await expect(game.sceneButton).toHaveAttribute('data-cue', 'place')

    // A half-typed line and the log's scroll position survive closing and opening; nothing re-plays.
    await game.turn('look around')
    await game.turn('look around again')
    const log = game.transcript.locator('[data-log-scroll]')
    await expect.poll(() => log.evaluate((el) => el.scrollHeight > el.clientHeight + 80)).toBe(true)
    await page.waitForTimeout(2_000) // the smooth scroll to the newest entry and the last turn's voices are done
    await log.evaluate((el) => (el.scrollTop = 60))
    await game.input.fill('a thought half')
    const scrolled = await log.evaluate((el) => el.scrollTop)
    const plays = (await game.audio()).plays.length
    await markScene(game)
    await game.toScene()
    await game.story()
    await expect(game.input).toHaveValue('a thought half')
    expect(await log.evaluate((el) => el.scrollTop)).toBe(scrolled)
    await page.waitForTimeout(1_000)
    expect((await game.audio()).plays.length).toBe(plays)
    expect(await sceneKept(game)).toBe(true)
  })

  test('a fight on a phone: the cue, the enemy on the scene, the controls in the transcript', async ({ game, page }) => {
    await game.newAdventure()
    await game.turn('I challenge the champion of this place')
    const controls = page.getByTestId('combat-controls')
    await expect(controls).toBeVisible()
    await expect(game.sceneButton).toHaveAttribute('data-cue', 'fight')
    await shot(game, 'm16-combat-transcript')

    // On the scene: the champion and his health plate; the controls are not.
    await game.toScene()
    await expect(game.scene.getByRole('figure', { name: 'Pit Champion' })).toBeVisible()
    const plate = page.getByTestId('enemy-hp')
    await expect(plate).toBeVisible()
    await expect(controls).toBeHidden()
    await shot(game, 'm16-combat-scene')
    // Tapping the enemy targets him (it is not Look).
    await game.tap(plate)
    await expect(plate).toHaveAttribute('aria-pressed', 'true')
    await expect(page.locator('[data-looking]')).toHaveAttribute('data-looking', 'false')

    // Back in the transcript: Attack plays a round and the transcript stays.
    await game.story()
    const entry = await game.act(controls.getByRole('button', { name: 'Attack', exact: true }))
    await expect(entry.getByTestId('attack-result').first()).toBeVisible()
    await expect(game.transcript).toHaveAttribute('data-open', 'true')
  })

  test('rotation, a small phone, the keyboard and a tablet: the layout follows, nothing typed is lost', async ({ game, page }) => {
    await game.newAdventure()
    await game.story()
    await game.input.fill('a line to keep')

    // Sideways: still the phone layout (two columns inside the transcript).
    await page.setViewportSize({ width: 844, height: 390 })
    await expect(page.locator('[data-layout=phone]')).toBeVisible()
    await expect(game.transcript).toHaveAttribute('data-open', 'true')
    await expect(game.input).toHaveValue('a line to keep')
    await expect(game.input).toBeInViewport()
    await expect(game.entries.last()).toBeInViewport()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    await shot(game, 'm16-landscape-transcript')
    await game.toScene()
    await expect(game.storyButton).toBeInViewport()
    await shot(game, 'm16-landscape-scene')

    // A small phone.
    await page.setViewportSize({ width: 360, height: 640 })
    await game.sceneSettled()
    await shot(game, 'm16-small-scene')
    await game.story()
    await expect(game.input).toBeInViewport()
    await expect(game.sendButton).toBeInViewport()
    await shot(game, 'm16-small-transcript')

    // The on-screen keyboard (as Android resizes the page; iOS is covered by the visual viewport,
    // which headless Chromium cannot show): the input stays in sight above it, the log scrolls.
    await page.setViewportSize({ width: 390, height: 844 })
    await game.input.focus()
    await page.setViewportSize({ width: 390, height: 500 })
    await expect(game.input).toBeInViewport()
    await expect(game.sendButton).toBeInViewport()
    await expect(game.input).toBeFocused()
    await expect(game.entries.last()).toBeInViewport()
    await shot(game, 'm16-keyboard')
    await page.setViewportSize({ width: 390, height: 844 })

    // A tablet keeps the old layout (story sheet), with the same line still typed.
    await page.setViewportSize({ width: 820, height: 1180 })
    await expect(page.locator('[data-layout=standard]')).toBeVisible()
    await expect(game.transcript).toHaveCount(0)
    await expect(game.input).toBeVisible()
    await expect(game.input).toHaveValue('a line to keep')
    await expect(page.getByRole('button', { name: 'Look for things to examine' })).toBeVisible()
    await shot(game, 'm16-tablet')
    // And back.
    await page.setViewportSize({ width: 390, height: 844 })
    await expect(page.locator('[data-layout=phone]')).toBeVisible()
    await game.story()
    await expect(game.input).toHaveValue('a line to keep')
  })
})
