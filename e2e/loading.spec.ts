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
  firstLoad: boolean
  speakDoneAt: number | null
  voicePlayAt: number | null
  figureAt: Record<string, number>
}

function installProbe() {
  const w = window as unknown as { __m10?: Probe }
  if (w.__m10) return
  const p: Probe = { violations: [], held: false, loadingScreen: [], firstLoad: true, speakDoneAt: null, voicePlayAt: null, figureAt: {} }
  w.__m10 = p
  const add = (v: string) => p.violations.includes(v) || p.violations.push(v)
  const check = () => {
    const loading = document.querySelector('[data-testid=loading-screen] [role=status]')?.textContent
    if (loading && !p.loadingScreen.includes(loading)) p.loadingScreen.push(loading)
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
      if (!document.querySelector(`[data-testid=scene] figure[data-character-id="${id}"] img[data-layer=shown]`)) add(`bubble before its sprite: ${id}`)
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
    expect(p.loadingScreen).toEqual(['Writing your story…', 'Painting the first scene…'])
    expect(p.violations).toEqual([])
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
    await expect(game.input).toBeVisible({ timeout: 20_000 })
    expect(Date.now() - started).toBeLessThan(20_000)
    await expect(game.scene.getByRole('status').filter({ hasText: 'Some pictures could not be drawn.' })).toBeVisible()
    await expect(game.scene.locator('.shimmer')).toHaveCount(0)
  })
})
