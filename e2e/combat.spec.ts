import { expect, test, type Game } from './fixtures'

/** Health shown in the header, e.g. { hp: 17, max: 20 }. */
async function health(game: Game) {
  const label = (await game.page.getByTestId('player-hp').getAttribute('aria-label')) ?? ''
  const m = /Your health (\d+) of (\d+)/.exec(label)
  if (!m) throw new Error(`no health in "${label}"`)
  return { hp: Number(m[1]), max: Number(m[2]) }
}

test.describe('combat, scars and changed looks', () => {
  test('a fight: defend, heal, attack to victory, take the loot', async ({ game, page }) => {
    await game.newAdventure()
    await game.sceneSettled()
    const controls = page.getByTestId('combat-controls')
    // "attack" brings out a Shadow Lurker and strikes; it is weak and may fall to the first blow
    // (the dice are the server's), so provoke until a fight is on.
    for (let i = 0; i < 8 && !(await controls.isVisible()); i++) await game.turn(i === 0 ? 'attack whatever lurks here' : 'attack it')
    await expect(controls).toBeVisible()
    await expect(controls.getByRole('radiogroup', { name: 'Target' }).getByRole('radio', { checked: true })).toContainText('Shadow Lurker')
    await expect(controls.getByTestId('attack-weapon')).toContainText('Attack Shadow Lurker with Old Hatchet')
    if (!game.touch) await expect(page.getByTestId('combat-badge')).toHaveText(/Fight · R\d+/)
    await expect(game.scene.getByRole('figure', { name: 'Shadow Lurker' })).toBeVisible()

    // Defend: the round passes with the guard up.
    const defended = await game.act(controls.getByRole('button', { name: 'Defend', exact: true }))
    await expect(defended).toContainText('Defend')

    // Heal with the tonic (one of its two uses).
    const drink = controls.getByRole('button', { name: /Bitter Tonic/ })
    await expect(drink).toBeEnabled()
    const healed = await game.act(drink)
    await expect(healed).toContainText('Bitter Tonic')
    await expect(game.hotbarItem('Bitter Tonic, 1 left')).toBeVisible()

    // Attack until the lurker falls (the hatchet hits hard; the lurker has 6 HP).
    for (let i = 0; i < 20 && (await controls.isVisible()); i++) {
      const entry = await game.act(controls.getByRole('button', { name: 'Attack', exact: true }))
      await expect(entry.getByTestId('attack-result').first()).toHaveAttribute('aria-label', /^You attacks? Shadow Lurker with Old Hatchet: rolled/)
    }
    await expect(controls).toHaveCount(0)
    const over = page.getByTestId('fight-over')
    await expect(over.getByRole('heading', { name: 'Victory!' })).toBeVisible()
    await expect(game.scene.getByRole('figure', { name: 'Shadow Lurker (defeated)' })).toBeVisible()

    // The loot lies on the ground: one tap to take it (the card has done its job then).
    await expect(over).toContainText('Loot on the ground:')
    await game.tap(over.getByRole('button', { name: 'Take Lurker Fang' }))
    await expect(game.hotbarItem('Lurker Fang')).toBeVisible()
    await expect(over).toHaveCount(0)
  })

  test('dying to the Pit Champion: "You fell", Get up restores you (the champion is still here: the fight resumes, M20), it stays dismissed', async ({ game, page }) => {
    await game.newAdventure()
    await game.turn('I challenge the champion of this place')
    const controls = page.getByTestId('combat-controls')
    await expect(controls).toBeVisible()
    await expect(game.scene.getByRole('figure', { name: 'Pit Champion' })).toBeVisible()

    // Free text in a fight passes the turn; the champion swings each time.
    const fell = page.getByRole('dialog', { name: 'You fell' })
    for (let i = 0; i < 40 && !(await fell.isVisible()); i++) {
      if (!(await controls.isVisible())) break
      await game.turn('I wait')
    }
    await expect(fell).toBeVisible()
    await expect(fell.getByTestId('death-restore')).toBeVisible()
    await expect(fell.getByTestId('lives-left')).toBeVisible()
    // The dialog takes the focus (keyboard and screen-reader users land in it).
    await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest('[role=dialog]'))).toBe(true)

    await game.tap(fell.getByRole('button', { name: 'Get up' }))
    await expect(fell).toHaveCount(0)
    // M20: no place to fall back to (the first room) and the champion still stands here, so the
    // fight begins again at once, the player moving first.
    await expect(controls).toBeVisible()
    await expect(controls.getByRole('status')).toHaveText(/Your turn/)
    const { hp, max } = await health(game)
    expect(hp).toBeGreaterThan(0)
    expect(hp).toBeLessThanOrEqual(max)
    await expect(game.input).toBeEnabled()

    // Dismissed for good on this device: a reload does not show it again.
    await page.reload()
    await game.ready()
    await expect(fell).toHaveCount(0)
  })

  test('a scarred room and a changed look are still there after leaving and coming back', async ({ game, page }) => {
    await game.newAdventure()
    await game.sceneSettled()
    await game.turn('hello, is anyone there?')
    await game.sceneSettled({ sprites: 1 })
    const travellerImg = game.scene.getByRole('figure', { name: 'Weary Traveller' }).locator('img[data-layer=shown]')
    const plainLook = await travellerImg.getAttribute('src')

    // Appearance change: the traveller puts on armour (an edit of their sprite).
    const armour = await game.turn('give the traveller some armour')
    await expect(armour).toContainText('Heavy, but I feel safer already.')
    await expect.poll(() => travellerImg.getAttribute('src'), { timeout: 60_000, message: 'the armoured sprite' }).not.toBe(plainLook)
    await game.sceneSettled({ sprites: 1 })
    const armouredLook = await travellerImg.getAttribute('src')

    // Scar: the room is burnt (an edit of the background).
    const plainRoom = await game.backgroundSrc()
    const burnt = await game.turn('burn the old notice board')
    await expect(burnt).toContainText(/scorched/i)
    await expect.poll(() => game.backgroundSrc(), { timeout: 60_000, message: 'the scarred background' }).not.toBe(plainRoom)
    await game.sceneSettled({ sprites: 1 })
    const scarredRoom = await game.backgroundSrc()

    // Leave and come back.
    await game.turn('go north')
    await expect(game.scene.getByRole('heading', { level: 2 })).not.toHaveText('Hollowmere Gate')
    await game.sceneSettled()
    expect(await game.backgroundSrc()).not.toBe(scarredRoom)
    await game.turn('go back')
    await expect(game.scene.getByRole('heading', { level: 2 })).toHaveText('Hollowmere Gate')
    await game.sceneSettled({ sprites: 1 })
    expect(await game.backgroundSrc()).toBe(scarredRoom)
    await expect(travellerImg).toHaveAttribute('src', armouredLook!)

    // And after a reload (all from the server).
    await page.reload()
    await game.ready()
    await game.sceneSettled({ sprites: 1 })
    expect(await game.backgroundSrc()).toBe(scarredRoom)
    await expect(travellerImg).toHaveAttribute('src', armouredLook!)
  })
})
