import { expect, test, type Game } from './fixtures'

async function shot(game: Game, name: string): Promise<void> {
  const dir = process.env.E2E_SHOTS_DIR
  if (!dir) return
  await game.page.screenshot({ path: `${dir}/${test.info().project.name}-${name}.png` })
}

/** Natural size of the background picture on show. */
async function backgroundSize(game: Game) {
  return game.scene.locator('[data-testid=scene-background] img[data-layer=shown]').evaluate((img: HTMLImageElement) => ({ w: img.naturalWidth, h: img.naturalHeight }))
}

/** Every open speech bubble shows its whole text (no scrolling needed) and lies inside the scene. */
async function expectWhole(game: Game): Promise<void> {
  await game.page.waitForTimeout(300) // the bubble layout settles after measuring
  const scene = (await game.scene.boundingBox())!
  for (const bubble of await game.page.getByTestId('speech-bubble').all()) {
    const box = (await bubble.boundingBox())!
    expect(box.y).toBeGreaterThanOrEqual(scene.y - 1)
    expect(box.x).toBeGreaterThanOrEqual(scene.x - 1)
    expect(box.x + box.width).toBeLessThanOrEqual(scene.x + scene.width + 1)
    const text = bubble.getByTestId('speech-text')
    const fits = await text.evaluate((el) => el.scrollHeight <= el.clientHeight + 1)
    expect(fits, `whole text visible: ${await text.textContent()}`).toBe(true)
  }
}

test.describe('the scene', () => {
  test('room background and character sprites are drawn; the phone redraws for landscape', async ({ game, page }) => {
    await game.newAdventure()
    await game.sceneSettled()
    const orientation = game.touch ? 'portrait' : 'landscape'
    await expect(game.scene).toHaveAttribute('data-orientation', orientation)
    await expect(game.scene.getByRole('heading', { level: 2 })).toHaveText('Hollowmere Gate')
    // Pictures come from Storage (the emulator), drawn for this screen's shape.
    expect(await game.backgroundSrc()).toContain('127.0.0.1:9199')
    const bg = await backgroundSize(game)
    expect(bg.w).toBeGreaterThan(0)
    expect(bg.h > bg.w).toBe(game.touch)

    // A character appears: a sprite with a transparent picture stands in the scene.
    await game.turn('hello, is anyone there?')
    const traveller = game.scene.getByRole('figure', { name: 'Weary Traveller' })
    await expect(traveller).toBeVisible()
    await game.sceneSettled({ sprites: 1 })
    await expect(traveller.locator('img[data-layer=shown]')).toHaveJSProperty('complete', true)
    expect(await traveller.locator('img[data-layer=shown]').getAttribute('src')).toContain('127.0.0.1:9199')
    await expect(traveller.locator('figcaption')).toHaveText('Weary Traveller')

    if (!game.touch) return
    // Rotate the phone: the client asks for the landscape picture (made on first use, with any
    // scars replayed) and shows the portrait one meanwhile; then rotate back.
    const ensure = page.waitForResponse((r) => r.url().includes('/ensureOrientation'))
    await page.setViewportSize({ width: 844, height: 390 })
    expect((await ensure).ok()).toBe(true)
    await expect(game.scene).toHaveAttribute('data-orientation', 'landscape', { timeout: 60_000 })
    await game.sceneSettled({ sprites: 1 })
    const wide = await backgroundSize(game)
    expect(wide.w).toBeGreaterThan(wide.h)
    await expect(game.input).toBeInViewport()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)

    await page.setViewportSize({ width: 390, height: 844 })
    await expect(game.scene).toHaveAttribute('data-orientation', 'portrait')
    await game.sceneSettled({ sprites: 1 })
  })

  test('speech bubbles: several speakers, Reply addresses one, dismiss, the character card', async ({ game, page }) => {
    await game.newAdventure()
    await game.turn('hello, is anyone there?') // the Weary Traveller arrives
    await game.turn('I want to trade') // Pedlar Quill arrives with his long pitch
    // M14: no "More": the long line is shown whole, the bubble inside the scene, nothing to scroll.
    const pitch = page.getByRole('region', { name: 'Pedlar Quill says' })
    await expect(pitch).toContainText('if you have enough gold.')
    await expect(page.getByRole('button', { name: /^More/ })).toHaveCount(0)
    await expectWhole(game)
    await shot(game, 'long-dialogue')
    await game.turn('hello everyone')
    const bubbles = page.getByTestId('speech-bubble')
    await expect(bubbles).toHaveCount(2)
    await expectWhole(game)
    await shot(game, 'two-bubbles')
    const quill = page.getByRole('region', { name: 'Pedlar Quill says' })
    await expect(quill).toContainText('Customers first, chatter later!')
    await expect(page.getByRole('region', { name: 'Weary Traveller says' })).toContainText('You ask about "hello everyone"?')
    // The same lines are in the log.
    await expect(game.lastEntry.getByTestId('log-speech')).toHaveCount(2)

    // Reply: the next line goes to Quill.
    await game.tap(quill.getByRole('button', { name: 'Reply to Pedlar Quill' }))
    await expect(page.getByTestId('addressee')).toHaveText(/Talking to Pedlar Quill/)
    await expect(game.input).toBeFocused()
    await expect(game.input).toHaveAttribute('placeholder', 'Say something to Pedlar Quill…')
    await game.input.fill('thank you, friend')
    const before = await game.lastN()
    await game.tap(game.sendButton)
    await game.waitForStep(before)
    await expect(game.lastEntry).toContainText('To Pedlar Quill:')
    await expect(page.getByRole('region', { name: 'Pedlar Quill says' })).toContainText("That is kind of you. I won't forget it.")
    await expect(page.getByTestId('addressee')).toHaveCount(0)

    // Dismiss closes a bubble (the line stays in the log).
    await game.tap(page.getByRole('button', { name: "Dismiss Pedlar Quill's words" }))
    await expect(page.getByRole('region', { name: 'Pedlar Quill says' })).toHaveCount(0)
    await expect(game.lastEntry.getByTestId('log-speech')).toContainText("That is kind of you.")

    // Tap a sprite: the character card, with Talk and Examine.
    await game.tap(page.getByRole('button', { name: 'Weary Traveller: talk or examine' }))
    const card = page.getByTestId('character-card')
    await expect(card).toBeVisible()
    await expect(card.getByTestId('attitude')).toBeVisible()
    const examined = await game.act(card.getByRole('button', { name: 'Examine' }))
    await expect(examined).toContainText('Weary Traveller')
    await expect(examined.getByTestId('dice-result')).toHaveCount(1)
    await expect(page.getByRole('region', { name: 'Weary Traveller says' })).toContainText('Something on my face?')
  })

  test('hidden hotspots: Look reveals them; hover or tap-twice finds one and examines it', async ({ game, page }) => {
    await game.newAdventure()
    await game.sceneSettled()
    const spots = page.getByTestId('hotspot')
    await expect(spots).toHaveCount(3)
    // The mouse still rests where Begin was, which may be over a hotspot now: move it away.
    if (!game.touch) await page.mouse.move(1, 1)
    await expect(spots.and(page.locator('[data-shown=true]'))).toHaveCount(0) // hidden until found

    await game.tap(page.getByRole('button', { name: 'Look for things to examine' }))
    await expect(spots.and(page.locator('[data-shown=true]'))).toHaveCount(3)
    await expect(page.getByTestId('hotspot-layer')).toContainText('Rusty lever')
    await game.tap(page.getByRole('button', { name: 'Stop looking' }))
    await expect(spots.and(page.locator('[data-shown=true]'))).toHaveCount(0)

    const lever = page.locator('[data-hotspot-id=rusty-lever]')
    await expect(lever).toHaveAccessibleName('I examine the rusty lever')
    const before = await game.lastN()
    if (game.touch) {
      // First tap reveals it ("Tap again"), the second acts.
      await lever.tap()
      await expect(lever).toHaveAttribute('data-shown', 'true')
      await expect(lever).toContainText('Tap again: Examine rusty lever')
      expect(await game.lastN()).toBe(before)
      await lever.tap()
    } else {
      // A mouse reveals it on hover; a click acts.
      await lever.hover()
      await expect(lever).toHaveAttribute('data-shown', 'true')
      await expect(lever).toContainText('Examine rusty lever')
      await lever.click()
    }
    await game.waitForStep(before)
    await expect(game.lastEntry).toContainText('I examine the rusty lever')
    await expect(game.lastEntry.getByTestId('dice-result')).toHaveAttribute('aria-label', /^examine the rusty lever: rolled/)

    // M10: a used hotspot is no longer highlighted or tappable (the others are), also after a reload.
    await expect(lever).toHaveCount(0)
    await game.tap(page.getByRole('button', { name: 'Look for things to examine' }))
    await expect(spots.and(page.locator('[data-shown=true]'))).toHaveCount(2)
    await expect(page.getByTestId('hotspot-layer')).not.toContainText('Rusty lever')
    await page.reload()
    await expect(game.input).toBeVisible({ timeout: 30_000 })
    await expect(spots).toHaveCount(2)
    await expect(page.locator('[data-hotspot-id=rusty-lever]')).toHaveCount(0)
    // The player can still do it in words.
    const typed = await game.turn('examine the rusty lever again')
    await expect(typed).toContainText('examine the rusty lever again')
  })

  test('M13: a room with five hotspots and three ways out: hotspots apart, under the characters, every way out reachable', async ({ game, page }) => {
    test.slow()
    await game.newAdventure()
    await game.sceneSettled()
    // The demo's third new room has four features, a stair with its own hotspot and three ways out.
    // ("onward" would push the story instead of walking: take the side doors.)
    await game.turn('go north')
    await game.turn('go side-door')
    await game.turn('go side-door')
    await expect(page.getByTestId('exit-chip')).toHaveCount(3)
    await game.turn('hello, is anyone there?')
    await game.turn('trade')
    await game.sceneSettled({ sprites: 2 })
    await game.tap(page.getByRole('button', { name: "Dismiss Pedlar Quill's words" }))
    if (!game.touch) await page.mouse.move(1, 1)
    await game.tap(page.getByRole('button', { name: 'Look for things to examine' }))
    const spots = page.getByTestId('hotspot')
    await expect(spots.and(page.locator('[data-shown=true]'))).toHaveCount(5)
    await shot(game, 'm13-five-hotspots')

    // No two painted areas overlap.
    const outlines = await spots.evaluateAll((els) => els.map((el) => (el.firstElementChild as HTMLElement).getBoundingClientRect().toJSON() as DOMRect))
    for (let i = 0; i < outlines.length; i++) {
      for (let j = i + 1; j < outlines.length; j++) {
        const [a, b] = [outlines[i]!, outlines[j]!]
        const overlapX = Math.min(a.right, b.right) - Math.max(a.left, b.left)
        const overlapY = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)
        expect(overlapX <= 0.5 || overlapY <= 0.5, `hotspots ${i} and ${j} overlap`).toBe(true)
      }
    }
    // Characters are drawn above hotspots: the middle of each sprite is the sprite, never a hotspot.
    for (const name of ['Weary Traveller', 'Pedlar Quill']) {
      const figure = game.scene.getByRole('figure', { name })
      const box = (await figure.locator('img[data-layer=shown]').boundingBox())!
      const hit = await page.evaluate(([x, y]) => {
        const el = document.elementFromPoint(x!, y!)
        return { inFigure: !!el?.closest('figure'), hotspot: !!el?.closest('[data-testid=hotspot]') }
      }, [box.x + box.width / 2, box.y + box.height / 2])
      expect(hit, name).toEqual({ inFigure: true, hotspot: false })
    }
    await game.tap(page.getByRole('button', { name: 'Stop looking' }))

    // Three ways out, each a chip the player can reach (scrolled into view if the row is full).
    const viewport = page.viewportSize()!
    const chips = page.getByTestId('exit-chip')
    await expect(chips).toHaveCount(3)
    for (let i = 0; i < 3; i++) {
      const chip = chips.nth(i)
      await chip.scrollIntoViewIfNeeded()
      const b = (await chip.boundingBox())!
      expect(b.x).toBeGreaterThanOrEqual(0)
      expect(b.x + b.width).toBeLessThanOrEqual(viewport.width)
      expect(b.height).toBeGreaterThanOrEqual(game.touch ? 32 : 24)
    }
    await chips.first().scrollIntoViewIfNeeded()
    await shot(game, 'm13-three-ways-out')
  })
})

