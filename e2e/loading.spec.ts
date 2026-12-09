import { expect, patchFirestoreDoc, test, type Game } from './fixtures'
import { FIRESTORE_URL, PROJECT_ID } from './env'

// M10 (first live playtest): scenes appear only when they are complete. A probe in the page checks
// the DOM after every change: no shimmer, no sprite without its picture, no speech bubble before
// its speaker's sprite, no hotbar icon still being drawn on the first screen, never a game screen
// without its background; and it notes when the old scene was held back, when the first voice clip
// was fetched and played, and when each character first appeared.

interface Probe {
  violations: string[]
  held: boolean
  loadingScreen: string[]
  /** M14: the opening shown on the loading screen. */
  intro: string | null
  firstLoad: boolean
  speakDoneAt: number | null
  voicePlayAt: number | null
  figureAt: Record<string, number>
  /** M14: when each speaker's bubble first appeared. */
  bubbleAt: Record<string, number>
  /** M14: when the fight controls first appeared. */
  fightAt: number | null
}

function installProbe() {
  const w = window as unknown as { __m10?: Probe }
  if (w.__m10) return
  const p: Probe = { violations: [], held: false, loadingScreen: [], intro: null, firstLoad: true, speakDoneAt: null, voicePlayAt: null, figureAt: {}, bubbleAt: {}, fightAt: null }
  w.__m10 = p
  const add = (v: string) => p.violations.includes(v) || p.violations.push(v)
  const check = () => {
    const loading = document.querySelector('[data-testid=loading-screen] [role=status]')?.textContent
    if (loading && !p.loadingScreen.includes(loading)) p.loadingScreen.push(loading)
    const intro = document.querySelector('[data-testid=loading-intro]')?.textContent
    if (intro) p.intro = intro
    const root = document.querySelector('[data-scene]')
    if (!root) return
    if (root.getAttribute('data-scene') === 'loading') p.held = true
    if (document.querySelector('[data-testid=scene] .shimmer, [data-testid=hotbar] .shimmer')) add('shimmer')
    if (!document.querySelector('[data-testid=scene-background] img[data-layer=shown]')) add('scene without its background')
    if (p.firstLoad && document.querySelector('[data-testid=hotbar] [data-drawing]')) add('hotbar icon still drawing on the first screen')
    for (const f of document.querySelectorAll('[data-testid=scene] figure[data-state=standing]')) {
      const id = f.getAttribute('data-character-id') ?? '?'
      p.figureAt[id] ??= performance.now()
      if (!f.querySelector('img[data-layer=shown]')) add(`sprite without its picture: ${id}`)
    }
    for (const b of document.querySelectorAll('[data-testid=speech-bubble]')) {
      const id = b.getAttribute('data-speaker-id')
      if (id) p.bubbleAt[id] ??= performance.now()
      if (!document.querySelector(`[data-testid=scene] figure[data-character-id="${id}"] img[data-layer=shown]`)) add(`bubble before its sprite: ${id}`)
    }
    // M14: the fight controls never show before the scene and the enemy they target are drawn.
    const fight = document.querySelector('[data-testid=combat-controls]')
    if (fight) {
      p.fightAt ??= performance.now()
      if (root.getAttribute('data-scene') === 'loading') add('fight controls over a scene still loading')
      const targets = [...fight.querySelectorAll('[data-testid=target-card]')].map((t) => t.getAttribute('data-enemy-id'))
      if (!targets.length) add('fight controls without an enemy')
      for (const id of targets) {
        if (!document.querySelector(`[data-testid=scene] figure[data-character-id="${id}"] img[data-layer=shown]`)) add(`fight controls before the enemy is drawn: ${id}`)
      }
    }
  }
  new MutationObserver(check).observe(document, { subtree: true, childList: true, attributes: true })
  // When the opening line's clip was fetched (speakLine) and when a voice started playing.
  const fetch0 = window.fetch
  window.fetch = async function (...args: Parameters<typeof fetch>) {
    const res = await fetch0.apply(this, args)
    // Stamped when the answer arrives (the app parses the body right after; a second read of a
    // clone could finish later than the app's own and stamp a time after the reveal).
    if (String(args[0] instanceof Request ? args[0].url : args[0]).includes('/speakLine')) p.speakDoneAt ??= performance.now()
    return res
  }
  const play0 = HTMLMediaElement.prototype.play
  HTMLMediaElement.prototype.play = function (this: HTMLMediaElement) {
    if (this.src && !this.src.startsWith('data:') && !this.src.includes('themes')) p.voicePlayAt ??= performance.now()
    return play0.call(this)
  }
}

const probe = (game: Game) => game.page.evaluate(() => (window as unknown as { __m10: Probe }).__m10)

async function readDoc(path: string): Promise<Record<string, { stringValue?: string }>> {
  const res = await fetch(`${FIRESTORE_URL}/v1/projects/${PROJECT_ID}/databases/(default)/documents/${path}`, { headers: { Authorization: 'Bearer owner' } })
  if (!res.ok) throw new Error(`Firestore emulator GET ${path}: ${res.status}`)
  return ((await res.json()) as { fields: Record<string, { stringValue?: string }> }).fields
}

test.describe('scenes appear only when complete (M10)', () => {
  test('a new adventure: one loading screen, then the whole first screen at once', async ({ game, page }) => {
    await page.evaluate(installProbe)
    await game.newAdventure()
    const p = await probe(game)
    expect(p.loadingScreen).toEqual(['Writing your story…', 'Painting the first scene…', 'The first scene is ready.'])
    expect(p.violations).toEqual([])
    // M14: the opening was there to read while the pictures were made, and it is the story's first
    // log entry now (kept, not shown twice on screen).
    expect(p.intro?.length ?? 0).toBeGreaterThan(40)
    await game.story() // phone: the log is in the transcript (M16)
    const first = (await game.entries.first().getByTestId('log-narration').innerText()).replace(/\s+/g, ' ').trim()
    expect(p.intro!.replace(/\s+/g, ' ').trim()).toBe(first)
    await expect(page.getByTestId('loading-intro')).toHaveCount(0)
    // Everything was there when the game screen appeared: background on show, every starting icon drawn.
    await expect(game.scene.locator('[data-testid=scene-background] img[data-layer=shown]')).toHaveJSProperty('complete', true)
    const icons = game.hotbar.locator('[data-icon-status]')
    expect(await icons.count()).toBeGreaterThan(0)
    expect(await icons.evaluateAll((els) => els.map((e) => e.getAttribute('data-icon-status')))).toEqual(Array(await icons.count()).fill('ready'))
    await expect(game.hotbar.locator('[data-drawing]')).toHaveCount(0)
    await expect(game.scene.getByRole('status').filter({ hasText: /Painting|Updating|Redrawing/ })).toHaveCount(0)
  })

  test('a new room and a newcomer appear whole: the old scene waits, voice comes with the reveal', async ({ game, page }) => {
    await page.evaluate(installProbe)
    await game.newAdventure()
    await page.evaluate(() => ((window as unknown as { __m10: Probe }).__m10.firstLoad = false))

    // A new room (its background is painted while the old room stays on screen, veiled).
    const before = await game.backgroundSrc()
    await game.turn('go north')
    let p = await probe(game)
    expect(p.held).toBe(true)
    expect(p.violations).toEqual([])
    expect(await game.backgroundSrc()).not.toBe(before)
    await expect(game.scene.getByRole('heading', { level: 2 })).not.toHaveText('Hollowmere Gate')

    // Someone arrives and speaks: sprite, bubble and log entry together; the voice clip was fetched
    // before they appeared and starts playing only after (typing and sending was the first gesture).
    await page.evaluate(() => ((window as unknown as { __m10: Probe }).__m10.held = false))
    await game.turn('hello, is anyone there?')
    const traveller = game.scene.getByRole('figure', { name: 'Weary Traveller' })
    await expect(traveller.locator('img[data-layer=shown]')).toHaveJSProperty('complete', true)
    await expect(page.getByRole('region', { name: 'Weary Traveller says' })).toBeVisible()
    await expect.poll(async () => (await probe(game)).voicePlayAt, { message: 'a voice played' }).not.toBeNull()
    p = await probe(game)
    expect(p.held).toBe(true)
    expect(p.violations).toEqual([])
    const appeared = Object.entries(p.figureAt).find(([id]) => /traveller/i.test(id))?.[1]
    expect(appeared).toBeDefined()
    expect(p.speakDoneAt).not.toBeNull()
    expect(p.speakDoneAt!).toBeLessThanOrEqual(appeared!)
    expect(p.voicePlayAt!).toBeGreaterThanOrEqual(appeared!)
    // M14: the bubble appeared with its voice, not before it.
    const bubble = Object.entries(p.bubbleAt).find(([id]) => /traveller/i.test(id))?.[1]
    expect(bubble).toBeDefined()
    expect(bubble!).toBeGreaterThanOrEqual(p.voicePlayAt!)
  })

  test('a fight appears whole: no fight controls before the scene and the enemy are drawn (M14)', async ({ game, page }) => {
    await page.evaluate(installProbe)
    await game.newAdventure()
    await page.evaluate(() => ((window as unknown as { __m10: Probe }).__m10.firstLoad = false))
    // The Pit Champion is brought in and the fight starts in the same turn.
    await game.turn('I challenge the champion of this place')
    const controls = page.getByTestId('combat-controls')
    await expect(controls).toBeVisible()
    const champion = game.scene.getByRole('figure', { name: 'Pit Champion' })
    await expect(champion.locator('img[data-layer=shown]')).toHaveJSProperty('complete', true)
    const p = await probe(game)
    expect(p.held).toBe(true) // the newcomer's scene was held back while it loaded
    expect(p.violations).toEqual([])
    const appeared = Object.entries(p.figureAt).find(([id]) => /champion/i.test(id))?.[1]
    expect(appeared).toBeDefined()
    expect(p.fightAt!).toBeGreaterThanOrEqual(appeared!)
    if (process.env.E2E_SHOTS_DIR) await page.screenshot({ path: `${process.env.E2E_SHOTS_DIR}/${test.info().project.name}-fight-start.png` })
  })

  test('a picture that cannot be found never holds the game: a reopened save shows at once with a note', async ({ game, page }) => {
    const id = await game.newAdventure()
    const roomId = (await readDoc(`adventures/${id}`)).currentRoomId!.stringValue!
    const orientation = game.touch ? 'portrait' : 'landscape'
    // The room's picture now points at an asset that does not exist (as if it was lost).
    await patchFirestoreDoc(
      `adventures/${id}/rooms/${roomId}`,
      { background: { mapValue: { fields: { variants: { mapValue: { fields: { [orientation]: { mapValue: { fields: { assetId: { stringValue: 'm10-missing-picture' } } } } } } } } } } },
      [`background.variants.${orientation}.assetId`],
    )
    const started = Date.now()
    await page.reload()
    // Long before the 90 s safety timeout: a missing picture counts as settled.
    await game.ready(20_000)
    expect(Date.now() - started).toBeLessThan(20_000)
    await expect(game.scene.getByRole('status').filter({ hasText: 'Some pictures could not be drawn.' })).toBeVisible()
    await expect(game.scene.locator('.shimmer')).toHaveCount(0)
  })
})
