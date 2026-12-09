import type { Request } from '@playwright/test'
import { expect, test, type Game } from './fixtures'

// Headless Chromium plays media without sound, so these tests check what the app asks for and
// does: speakLine calls and their answers, HTMLMediaElement.play() / 'ended' (fixtures.ts
// audioProbe) and the audio engine's state (window.__fyoaThemes, emulator builds only).

interface ThemeState {
  playing: string | null
  plays: number
  heard: string[]
  ducked: boolean
  gain: number
  volume: number
  suspended: boolean
}

const themeState = (game: Game) =>
  game.page.evaluate((): ThemeState | null => {
    const t = (window as unknown as { __fyoaThemes?: { player: { snapshot(): Omit<ThemeState, 'gain' | 'volume' | 'suspended'> }; engine: { suspended: boolean; channel(n: string): { ducked: number; volume: number } } } }).__fyoaThemes
    if (!t) return null
    const music = t.engine.channel('music')
    return { ...t.player.snapshot(), gain: music.ducked, volume: music.volume, suspended: t.engine.suspended }
  })

/** Record the theme state every 50 ms from now on (window.__themeSamples), to catch short moments like ducking. */
const recordThemeState = (game: Game) =>
  game.page.evaluate(() => {
    const w = window as unknown as { __themeSamples: unknown[]; __fyoaThemes: { player: { snapshot(): Record<string, unknown> }; engine: { channel(n: string): { ducked: number } } } }
    w.__themeSamples = []
    setInterval(() => {
      const t = w.__fyoaThemes
      if (t) w.__themeSamples.push({ ...t.player.snapshot(), gain: t.engine.channel('music').ducked })
    }, 50)
  })

const themePlays = async (game: Game) => (await game.audio()).plays.filter((p) => p.kind === 'theme').length

/** speakLine calls made by the page, with what was asked. */
function watchSpeakLine(game: Game) {
  const calls: { kind: string; request: Request }[] = []
  game.page.on('request', (req) => {
    if (!req.url().includes('/speakLine')) return
    const body = req.postDataJSON() as { data?: { kind?: string } } | null
    calls.push({ kind: body?.data?.kind ?? 'line', request: req })
  })
  return calls
}

test.describe('sound', () => {
  test('character voices: a clip is made and played after the first tap; the off switch stops them', async ({ game, page }) => {
    const speak = watchSpeakLine(game)
    await game.newAdventure()
    expect(speak).toHaveLength(0) // the opening has no spoken lines and narration is off

    // Typing and sending is the first gesture; the traveller's greeting is then read aloud.
    const answer = page.waitForResponse((r) => r.url().includes('/speakLine'))
    await game.turn('hello, is anyone there?')
    const body = (await (await answer).json()) as { result?: { status?: string; url?: string } }
    expect(body.result?.status).toBe('ready')
    expect(body.result?.url).toMatch(/\.mp3/)
    await expect.poll(async () => (await game.audio()).plays.filter((p) => p.kind === 'voice').length, { message: 'a voice clip played' }).toBeGreaterThan(0)
    await expect.poll(async () => (await game.audio()).ended.filter((p) => p.kind === 'voice').length, { message: 'a voice clip played to the end', timeout: 30_000 }).toBeGreaterThan(0)
    expect((await game.audio()).errors).toEqual([]) // nothing refused by the autoplay policy

    // Each bubble can replay its line, and stop it.
    await game.toScene() // phone: the bubbles are on the scene (M16)
    const play = page.getByRole('button', { name: "Play Weary Traveller's voice" })
    const before = (await game.audio()).plays.length
    await game.tap(play)
    await expect.poll(async () => (await game.audio()).plays.length).toBeGreaterThan(before)
    const stop = page.getByRole('button', { name: "Stop Weary Traveller's voice" })
    await expect(stop).toHaveAttribute('aria-pressed', 'true')
    await game.tap(stop)
    await expect(play).toHaveAttribute('aria-pressed', 'false')

    // Voices off in the quick panel: no more clips are requested, and bubbles lose their play button.
    const panel = await game.openSoundPanel()
    const voices = panel.getByRole('switch', { name: /Character voices/ })
    await expect(voices).toHaveAttribute('aria-checked', 'true')
    await game.tap(voices)
    await expect(voices).toHaveAttribute('aria-checked', 'false')
    await page.keyboard.press('Escape')
    await expect(panel).toHaveCount(0)
    const requested = speak.length
    await game.turn('hello again')
    await expect(page.getByRole('region', { name: 'Weary Traveller says' })).toContainText('You ask about "hello again"?')
    await expect(page.getByTestId('bubble-voice')).toHaveCount(0)
    // Proving that nothing is requested needs a moment of quiet: the reader asks within
    // milliseconds of a new line when voices are on (see the turn above and below).
    await page.waitForTimeout(2_000)
    expect(speak.length).toBe(requested)

    // On again: the next line is read.
    await game.openSoundPanel()
    await game.tap(voices)
    await expect(voices).toHaveAttribute('aria-checked', 'true')
    await page.keyboard.press('Escape')
    const again = page.waitForRequest((r) => r.url().includes('/speakLine'))
    await game.turn('hello once more')
    await again
    await expect(page.getByTestId('bubble-voice')).toHaveCount(1)
  })

  test('character themes: a short sting once on meeting, never looped or repeated, again on the next meeting, off switch, wait for a gesture', async ({ game, page }) => {
    const themeFiles: number[] = []
    page.on('response', (r) => {
      if (r.url().includes('themes')) themeFiles.push(r.status())
    })
    await game.newAdventure()
    const root = page.locator('[data-theme-playing]')
    await expect(root).toHaveAttribute('data-theme-playing', '')
    await game.turn('hello, is anyone there?') // the Weary Traveller: a generic name, no theme
    await recordThemeState(game)
    await game.turn('I want to trade') // Pedlar Quill, a merchant: always gets a theme

    // The theme is made on this first meeting and starts as soon as it is ready.
    await expect.poll(() => page.evaluate(() => (window as unknown as { __themeSamples: { playing: string | null }[] }).__themeSamples.find((s) => s.playing)?.playing ?? null), { timeout: 60_000 }).toMatch(/quill/i)
    const quill = await page.evaluate(() => (window as unknown as { __themeSamples: { playing: string | null }[] }).__themeSamples.find((s) => s.playing)!.playing!)
    // The audio element may start before its file's response event reaches the test: poll.
    await expect.poll(() => themeFiles.some((s) => s === 200 || s === 206)).toBe(true)
    await expect.poll(() => themePlays(game)).toBe(1)

    // M14: a ~3 s sting, played once, not looped: it ends by itself within a few seconds.
    const element = await page.evaluate(() => {
      const el = (window as unknown as { __audio: { lastTheme: HTMLMediaElement | null } }).__audio.lastTheme
      return el ? { loop: el.loop, duration: el.duration } : null
    })
    expect(element?.loop).toBe(false)
    if (element && Number.isFinite(element.duration)) expect(element.duration).toBeLessThan(3.5)
    await expect.poll(async () => (await themeState(game))?.playing ?? null, { timeout: 8_000 }).toBeNull()
    await expect.poll(async () => (await game.audio()).ended.filter((p) => p.kind === 'theme').length, { timeout: 8_000 }).toBe(1)
    expect((await themeState(game))?.heard).toContain(quill)
    await expect(root).toHaveAttribute('data-theme-playing', '')

    // The same meeting stays quiet: another turn with the pedlar does not play it again.
    await game.turn('hello pedlar, what do you sell?')
    await page.waitForTimeout(2_000)
    expect(await themePlays(game)).toBe(1)
    await expect(root).toHaveAttribute('data-theme-playing', '')

    // Leave (silence) and come back: a new meeting plays it again.
    await game.turn('go north path')
    await expect(root).toHaveAttribute('data-theme-playing', '')
    // A meeting ends only after the character has been gone a moment (MEETING_GRACE_MS, 600 ms, so a
    // blip in the live data never replays a theme); a warm emulator can bring us back faster than a
    // person could type, so stay in the other room for a second like a player would.
    await page.waitForTimeout(1_000)
    await recordThemeState(game)
    await game.turn('go back')
    await expect
      .poll(() => page.evaluate((id) => (window as unknown as { __themeSamples: { playing: string | null }[] }).__themeSamples.some((s) => s.playing === id), quill), { timeout: 15_000 })
      .toBe(true)
    await expect.poll(() => themePlays(game)).toBe(2)

    // Themes off in the quick panel stop it at once.
    const panel = await game.openSoundPanel()
    const themes = panel.getByRole('switch', { name: /Character themes/ })
    await game.tap(themes)
    await expect(themes).toHaveAttribute('aria-checked', 'false')
    await expect(root).toHaveAttribute('data-theme-playing', '')
    // Back on, and wait until the server has it: the reload below reads the settings from there.
    const saved = page.waitForResponse((r) => r.url().includes('/updateSettings') && /"themes":true/.test(r.request().postData() ?? ''))
    await game.tap(themes)
    await expect(themes).toHaveAttribute('aria-checked', 'true')
    expect((await saved).ok()).toBe(true)
    await page.keyboard.press('Escape')

    // A new visit (reload): nothing plays before the player touches the page; the first tap starts it.
    await page.reload()
    await game.ready()
    await expect.poll(() => themeState(game).then((s) => s !== null)).toBe(true)
    // Proving that nothing starts by itself needs a moment of quiet (the theme is cached and
    // would start within a second if the autoplay rules were ignored).
    await page.waitForTimeout(2_500)
    expect((await themeState(game))?.playing ?? null).toBeNull()
    expect(await themePlays(game)).toBe(0)
    await recordThemeState(game)
    if (game.phone) await game.story() // a tap on the Story button (or nothing, if it reopened open)
    await game.tap(page.getByTestId('progress-cue'))
    await expect
      .poll(() => page.evaluate((id) => (window as unknown as { __themeSamples: { playing: string | null }[] }).__themeSamples.some((s) => s.playing === id), quill), { timeout: 15_000 })
      .toBe(true)

    // App in the background: the engine pauses; back in front it resumes.
    const background = await page.evaluate(async () => {
      const set = (v: DocumentVisibilityState) => {
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => v })
        document.dispatchEvent(new Event('visibilitychange'))
      }
      const t = (window as unknown as { __fyoaThemes: { engine: { suspended: boolean } } }).__fyoaThemes
      const media = (window as unknown as { __audio: { lastTheme: HTMLMediaElement | null } }).__audio
      set('hidden')
      const hidden = { suspended: t.engine.suspended, paused: media.lastTheme?.paused ?? null }
      set('visible')
      await new Promise((r) => setTimeout(r, 200))
      return { hidden, visible: { suspended: t.engine.suspended } }
    })
    expect(background).toEqual({ hidden: { suspended: true, paused: true }, visible: { suspended: false } })
  })
})
