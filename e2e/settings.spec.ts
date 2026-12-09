import type { Locator, Page } from '@playwright/test'
import { expect, test, type Game } from './fixtures'

/** Count updateSettings calls still on the wire. */
function trackSettingsCalls(page: Page) {
  const inflight = new Set<unknown>()
  page.on('request', (r) => r.url().includes('/updateSettings') && inflight.add(r))
  page.on('requestfinished', (r) => inflight.delete(r))
  page.on('requestfailed', (r) => inflight.delete(r))
  return inflight
}

/** Every change is on the server: nothing queued or on the wire, the screen says so. */
async function settingsSaved(page: Page, inflight: Set<unknown>) {
  await expect
    .poll(async () => inflight.size === 0 && (await page.getByTestId('settings-saving').getAttribute('data-saving')) === 'false', { timeout: 45_000, message: 'settings saved' })
    .toBe(true)
}

/** Reload with the local copy gone, so the screen shows what the server has. */
async function reloadFromServer(page: Page) {
  await page.evaluate(() => localStorage.clear())
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible()
  await expect(page.getByTestId('settings-saving')).toBeAttached() // loaded
}

const sw = (page: Page, name: string) => page.getByRole('switch', { name: new RegExp(`^${name}`) })

async function setSwitch(game: Game, name: string, on: boolean) {
  const s = sw(game.page, name)
  if ((await s.getAttribute('aria-checked')) !== String(on)) await game.tap(s)
  await expect(s).toHaveAttribute('aria-checked', String(on))
}

/** Move a range input with the keyboard (step 0.05) and wait for the shown value. */
async function slide(slider: Locator, key: 'ArrowLeft' | 'ArrowRight' | 'Home' | 'End', times: number, expected: string) {
  await slider.focus()
  for (let i = 0; i < times; i++) await slider.press(key)
  await expect(slider).toHaveValue(expected)
}

/** Open the settings screen from inside a game (quick panel → All settings). */
async function openSettingsFromGame(game: Game, adventureId: string) {
  const panel = await game.openSoundPanel()
  await game.tap(panel.getByTestId('all-settings'))
  await expect(game.page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible()
  await expect(game.page).toHaveURL(new RegExp(`#/settings/from/${adventureId}$`))
}

const engine = (page: Page) =>
  page.evaluate(() => {
    const t = (window as unknown as { __fyoaThemes: { engine: { master: { muted: boolean; volume: number }; suspended: boolean; channel(n: string): { volume: number } } } }).__fyoaThemes
    return { master: t.engine.master, music: t.engine.channel('music').volume, speech: t.engine.channel('speech').volume, suspended: t.engine.suspended }
  })

test.describe('settings', () => {
  test('display, play and picture settings are saved to the account and change the game', async ({ game, page }) => {
    test.slow()
    const inflight = trackSettingsCalls(page)
    const id = await game.newAdventure()
    await game.sceneSettled()
    await game.turn('hello, is anyone there?') // the traveller, for the look change below
    await game.sceneSettled({ sprites: 1 })

    await openSettingsFromGame(game, id)
    await expect(page.getByTestId('allowances')).toContainText(/story turns/i)
    await expect(page.getByTestId('account-name')).toHaveText(game.name)
    // Defaults.
    await expect(page.getByRole('radio', { name: 'Medium' })).toHaveAttribute('aria-checked', 'true')
    await expect(page.getByTestId('set-panel-opacity')).toHaveValue('0.85')
    for (const name of ['Show dice rolls', 'Ask before dropping items', 'Scroll to new story text', 'Wounded looks', 'Room changes', 'Character changes']) {
      await expect(sw(page, name)).toHaveAttribute('aria-checked', 'true')
    }
    await expect(sw(page, 'Reduce motion')).toHaveAttribute('aria-checked', 'false')

    // Change every display, play and picture setting.
    await slide(page.getByTestId('set-panel-opacity'), 'Home', 1, '0.6')
    await game.tap(page.getByRole('radio', { name: 'Extra large' }))
    await setSwitch(game, 'Reduce motion', true)
    await setSwitch(game, 'Show dice rolls', false)
    await game.tap(page.getByRole('radio', { name: 'Always outlined' }))
    await setSwitch(game, 'Ask before dropping items', false)
    await setSwitch(game, 'Scroll to new story text', false)
    await game.tap(page.getByRole('radio', { name: 'Noir' }))
    await setSwitch(game, 'Wounded looks', false)
    await setSwitch(game, 'Room changes', false)
    await setSwitch(game, 'Character changes', false)
    await settingsSaved(page, inflight)
    await expect(page.getByRole('alert')).toHaveCount(0)

    // All of it comes back from the server.
    await reloadFromServer(page)
    await expect(page.getByRole('radio', { name: 'Extra large' })).toHaveAttribute('aria-checked', 'true')
    await expect(page.getByRole('radio', { name: 'Always outlined' })).toHaveAttribute('aria-checked', 'true')
    await expect(page.getByRole('radio', { name: 'Noir' })).toHaveAttribute('aria-checked', 'true')
    await expect(page.getByTestId('set-panel-opacity')).toHaveValue('0.6')
    await expect(sw(page, 'Reduce motion')).toHaveAttribute('aria-checked', 'true')
    for (const name of ['Show dice rolls', 'Ask before dropping items', 'Scroll to new story text', 'Wounded looks', 'Room changes', 'Character changes']) {
      await expect(sw(page, name)).toHaveAttribute('aria-checked', 'false')
    }
    // Text size and motion apply everywhere, this screen included.
    await expect(page.locator('html')).toHaveCSS('font-size', '20px')
    await expect(page.locator('html')).toHaveAttribute('data-motion', 'reduce')

    // Back in the game.
    await game.tap(page.getByTestId('settings-back'))
    await game.ready()
    await expect(page.locator('html')).toHaveCSS('font-size', '20px')
    await expect(page.locator('section[aria-label=Story]')).toHaveCSS('--sheet-alpha', '60%')
    await expect(page.getByTestId('progress-cue').locator('[data-tension]')).toHaveCount(0) // M11: never shown
    await expect(sw(page, 'Show tension')).toHaveCount(0)
    // Hotspots always outlined: no Look button, every hotspot shown.
    await expect(page.getByRole('button', { name: 'Look for things to examine' })).toHaveCount(0)
    await expect(page.getByTestId('hotspot')).toHaveCount(3)
    await expect(page.getByTestId('hotspot').and(page.locator('[data-shown=false]'))).toHaveCount(0)

    // No dice cards in the log. (Phone: the outlined lever puts its words in the input, M16.)
    let examined
    if (game.phone) {
      await game.toScene()
      await game.tap(page.locator('[data-hotspot-id=rusty-lever]'))
      await expect(game.input).toHaveValue('I examine the rusty lever')
      examined = await game.act(game.sendButton)
    } else {
      examined = await game.act(page.locator('[data-hotspot-id=rusty-lever]'))
    }
    await expect(examined).toContainText('I examine the rusty lever')
    await expect(examined.getByTestId('dice-result')).toHaveCount(0)

    // Drop at once, without "Drop it here?".
    await game.story()
    await game.tap(game.hotbarItem('Tinderbox'))
    await game.tap(page.getByTestId('item-panel').getByRole('button', { name: 'Drop', exact: true }))
    await expect(page.getByRole('group', { name: 'Confirm drop' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Pick up Tinderbox' })).toBeVisible()

    // Room changes off: the scar is told in text and the room is not redrawn.
    const room = await game.backgroundSrc()
    const pictureRequests: string[] = []
    // Picture files: media/{uid}/{adventure}/images/… (M17; before, assets/…).
    page.on('request', (r) => /%2Fimages%2F|assets%2F(?!themes|tts)/.test(r.url()) && pictureRequests.push(r.url()))
    const burnt = await game.turn('burn the old notice board')
    await expect(burnt).toContainText(/scorched/i)
    // Character changes off: the traveller's armour is told, not drawn.
    const traveller = game.scene.getByRole('figure', { name: 'Weary Traveller' }).locator('img[data-layer=shown]')
    const look = await traveller.getAttribute('src')
    const armour = await game.turn('give the traveller some armour')
    await expect(armour).toContainText('Heavy, but I feel safer already.')
    // Redraws would show an "Updating the scene…" chip and new picture downloads within a
    // second or two (see combat.spec.ts); give them that long to (not) appear.
    await page.waitForTimeout(2_500)
    await expect(game.scene.getByRole('status').filter({ hasText: /Updating|Redrawing/ })).toHaveCount(0)
    expect(await game.backgroundSrc()).toBe(room)
    await expect(traveller).toHaveAttribute('src', look!)
    expect(pictureRequests).toEqual([])

    // New games start in the default world.
    await page.goto('/#/new')
    await expect(page.getByRole('radio', { name: 'Noir' })).toBeChecked()
  })

  test('sound settings are saved to the account and drive the audio engine', async ({ game, page }) => {
    test.slow()
    const inflight = trackSettingsCalls(page)
    const speak: string[] = []
    page.on('request', (r) => {
      if (r.url().includes('/speakLine')) speak.push((r.postDataJSON() as { data?: { kind?: string } } | null)?.data?.kind ?? 'line')
    })
    const id = await game.newAdventure()
    await openSettingsFromGame(game, id)
    await expect(sw(page, 'Character themes')).toHaveAttribute('aria-checked', 'true')
    await expect(sw(page, 'Character voices')).toHaveAttribute('aria-checked', 'true')
    await expect(sw(page, 'Narration voice')).toHaveAttribute('aria-checked', 'false')
    await expect(sw(page, 'Mute all sound')).toHaveAttribute('aria-checked', 'false')
    await expect(sw(page, 'Pause sound in the background')).toHaveAttribute('aria-checked', 'true')

    // Volumes first (they are disabled while muted), then the switches.
    await slide(page.getByTestId('set-master-volume'), 'ArrowLeft', 2, '0.9')
    await slide(page.getByTestId('set-theme-volume'), 'ArrowLeft', 4, '0.3')
    await slide(page.getByTestId('set-voice-volume'), 'ArrowLeft', 6, '0.7')
    await setSwitch(game, 'Character themes', false)
    await setSwitch(game, 'Character voices', false)
    await setSwitch(game, 'Narration voice', true)
    await setSwitch(game, 'Pause sound in the background', false)
    await setSwitch(game, 'Mute all sound', true)
    await expect(page.getByTestId('set-master-volume')).toBeDisabled()
    await settingsSaved(page, inflight)

    await reloadFromServer(page)
    await expect(page.getByTestId('set-master-volume')).toHaveValue('0.9')
    await expect(page.getByTestId('set-theme-volume')).toHaveValue('0.3')
    await expect(page.getByTestId('set-voice-volume')).toHaveValue('0.7')
    await expect(sw(page, 'Character themes')).toHaveAttribute('aria-checked', 'false')
    await expect(sw(page, 'Character voices')).toHaveAttribute('aria-checked', 'false')
    await expect(sw(page, 'Narration voice')).toHaveAttribute('aria-checked', 'true')
    await expect(sw(page, 'Pause sound in the background')).toHaveAttribute('aria-checked', 'false')
    await expect(sw(page, 'Mute all sound')).toHaveAttribute('aria-checked', 'true')

    // In the game: the engine has the volumes and the mute; the speaker button says muted.
    await game.tap(page.getByTestId('settings-back'))
    await game.ready()
    await game.story()
    await expect(page.getByTestId('sound-button')).toHaveAccessibleName('Sound: muted')
    await expect.poll(() => engine(page)).toMatchObject({ master: { muted: true, volume: 0.9 }, music: 0.3, speech: 0.7 })
    // Background pause off: hiding the page does not suspend the engine.
    const suspended = await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' })
      document.dispatchEvent(new Event('visibilitychange'))
      const s = (window as unknown as { __fyoaThemes: { engine: { suspended: boolean } } }).__fyoaThemes.engine.suspended
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' })
      document.dispatchEvent(new Event('visibilitychange'))
      return s
    })
    expect(suspended).toBe(false)

    // Muted: nothing is read, not even with narration on.
    await game.turn('hello, is anyone there?')
    await expect(page.getByRole('region', { name: 'Weary Traveller says' })).toBeVisible()
    await expect(page.getByTestId('bubble-voice')).toHaveCount(0) // character voices are off
    // Readers ask within milliseconds of a new entry when they may (see below): wait that long.
    await page.waitForTimeout(2_000)
    expect(speak).toEqual([])

    // Unmute in the quick panel: narration is read (character voices stay off).
    const panel = await game.openSoundPanel()
    await expect(panel.getByRole('switch', { name: /Narration voice/ })).toHaveAttribute('aria-checked', 'true')
    await expect(panel.getByRole('switch', { name: /Character themes/ })).toHaveAttribute('aria-checked', 'false')
    await game.tap(panel.getByRole('switch', { name: /Mute all sound/ }))
    await expect(page.getByTestId('sound-button')).toHaveAccessibleName('Sound: on')
    await page.keyboard.press('Escape')
    const narration = page.waitForRequest((r) => r.url().includes('/speakLine'))
    await game.turn('hello again')
    await narration
    await expect.poll(() => speak).toContain('narration')
    expect(speak).not.toContain('line')
  })

  test('Reset to defaults puts everything back, on the server too', async ({ game, page }) => {
    const inflight = trackSettingsCalls(page)
    await game.tap(page.getByTestId('settings-link'))
    await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible()
    await game.tap(page.getByRole('radio', { name: 'Large', exact: true }))
    await setSwitch(game, 'Reduce motion', true)
    await setSwitch(game, 'Narration voice', true)
    await setSwitch(game, 'Room changes', false)
    await game.tap(page.getByRole('radio', { name: 'Horror' }))
    await settingsSaved(page, inflight)
    await expect(page.locator('html')).toHaveCSS('font-size', '18px')

    // Reset asks first; Cancel keeps the changes.
    await game.tap(page.getByTestId('reset-settings'))
    const confirm = page.getByRole('alertdialog', { name: 'Reset all settings?' })
    await game.tap(confirm.getByRole('button', { name: 'Cancel' }))
    await expect(confirm).toHaveCount(0)
    await expect(page.getByRole('radio', { name: 'Large', exact: true })).toHaveAttribute('aria-checked', 'true')
    await game.tap(page.getByTestId('reset-settings'))
    await game.tap(confirm.getByRole('button', { name: 'Reset' }))
    await expect(page.getByRole('radio', { name: 'Medium' })).toHaveAttribute('aria-checked', 'true')
    await settingsSaved(page, inflight)

    await reloadFromServer(page)
    await expect(page.getByRole('radio', { name: 'Medium' })).toHaveAttribute('aria-checked', 'true')
    await expect(page.getByRole('radio', { name: 'Fantasy' })).toHaveAttribute('aria-checked', 'true')
    await expect(sw(page, 'Reduce motion')).toHaveAttribute('aria-checked', 'false')
    await expect(sw(page, 'Narration voice')).toHaveAttribute('aria-checked', 'false')
    await expect(sw(page, 'Room changes')).toHaveAttribute('aria-checked', 'true')
    await expect(page.locator('html')).toHaveCSS('font-size', '16px')
    await expect(page.locator('html')).not.toHaveAttribute('data-motion', 'reduce')

    // Back to the saves.
    await game.tap(page.getByTestId('settings-back'))
    await expect(page.getByRole('heading', { name: 'Your adventures' })).toBeVisible()
  })
})
