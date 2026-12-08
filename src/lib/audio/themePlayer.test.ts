import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PlayOptions, PlayResult } from './engine'
import { DUCK_LEVEL, THEME_END_FADE_MS, THEME_FADE_IN_MS, THEME_FADE_OUT_MS, THEME_MAX_MS, MEETING_GRACE_MS, ThemePlayer, type ThemeCandidate, type ThemeEngineLike } from './themePlayer'

/** Fake music channel: records plays / stops / ducks; tests end clips by hand. */
class FakeEngine implements ThemeEngineLike {
  unlocked = true
  isSpeaking = false
  plays: Array<{ url: string; opts: PlayOptions | undefined }> = []
  stops: number[] = []
  ducks: number[] = []
  private resolve: ((r: PlayResult) => void) | null = null
  private listeners = new Set<() => void>()
  readonly music = {
    playing: null as string | null,
    play: (url: string, opts?: PlayOptions) => {
      this.resolve?.('stopped')
      this.plays.push({ url, opts })
      this.music.playing = url
      return new Promise<PlayResult>((r) => (this.resolve = r))
    },
    stop: (ms = 0) => {
      this.stops.push(ms)
      this.music.playing = null
      const r = this.resolve
      this.resolve = null
      r?.('stopped')
    },
    duck: (f: number) => {
      this.ducks.push(f)
    },
  }
  channel() {
    return this.music
  }
  speaking() {
    return this.isSpeaking
  }
  subscribe(l: () => void) {
    this.listeners.add(l)
    return () => this.listeners.delete(l)
  }
  notify() {
    for (const l of this.listeners) l()
  }
  /** The current clip played to its end. */
  async end(result: PlayResult = 'ended') {
    const r = this.resolve
    this.resolve = null
    this.music.playing = null
    r?.(result)
    await Promise.resolve()
    await Promise.resolve()
  }
}

const cand = (characterId: string, url: string | null, priority = 2, order = 0): ThemeCandidate => ({ characterId, url, priority, order })
const flush = () => Promise.resolve().then(() => Promise.resolve())

let engine: FakeEngine
let player: ThemePlayer
let clock = 0
beforeEach(() => {
  vi.useFakeTimers()
  clock = 0
  engine = new FakeEngine()
  player = new ThemePlayer(engine, { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (id) => clearTimeout(id as ReturnType<typeof setTimeout>) }, () => clock)
  player.connect()
})
afterEach(() => vi.useRealTimers())
const advance = async (ms: number) => {
  clock += ms
  vi.advanceTimersByTime(ms)
  await flush()
}

describe('ThemePlayer (M9)', () => {
  it('M14: meeting a themed character plays the sting ONCE (tiny fade-in, end fade), never looped, then quiet', async () => {
    player.update({ present: ['mira'], candidates: [cand('mira', 'mira.mp3')], enabled: true })
    expect(engine.plays).toEqual([{ url: 'mira.mp3', opts: { fadeInMs: THEME_FADE_IN_MS, fadeOutAtEndMs: THEME_END_FADE_MS } }])
    expect(THEME_FADE_IN_MS).toBeLessThanOrEqual(100) // a sting starts at once
    expect(player.snapshot()).toMatchObject({ playing: 'mira', plays: 1 })
    await engine.end()
    expect(player.snapshot()).toMatchObject({ playing: null, plays: 1, heard: ['mira'] })
    expect(engine.plays).toHaveLength(1)
    // Same meeting, later updates and time passing: still quiet (no repeat, no loop).
    player.update({ present: ['mira'], candidates: [cand('mira', 'mira.mp3')], enabled: true })
    await advance(60_000)
    expect(engine.plays).toHaveLength(1)
  })

  it('M14: anything longer than a sting (an old 30 s theme) is faded out at THEME_MAX_MS and not replayed', async () => {
    player.update({ present: ['mira'], candidates: [cand('mira', 'mira-30s.mp3')], enabled: true })
    await advance(THEME_MAX_MS - 10)
    expect(engine.stops).toEqual([])
    await advance(10)
    expect(engine.stops).toEqual([THEME_FADE_OUT_MS])
    expect(player.snapshot()).toMatchObject({ playing: null, heard: ['mira'] })
    await advance(THEME_FADE_OUT_MS + 10_000)
    expect(engine.plays).toHaveLength(1)
  })

  it('leaving fades out; meeting the same character again (another room, another session) plays again', async () => {
    player.update({ present: ['mira'], candidates: [cand('mira', 'mira.mp3')], enabled: true })
    player.update({ present: [], candidates: [], enabled: true })
    expect(engine.stops).toEqual([THEME_FADE_OUT_MS])
    expect(player.snapshot().playing).toBeNull()
    await advance(Math.max(THEME_FADE_OUT_MS, MEETING_GRACE_MS))
    player.update({ present: ['mira'], candidates: [cand('mira', 'mira.mp3')], enabled: true })
    expect(engine.plays).toHaveLength(2)
    expect(player.snapshot().playing).toBe('mira')
    // A fresh player (new session / reload) also plays on meeting.
    const again = new ThemePlayer(engine)
    again.connect()
    again.update({ present: ['mira'], candidates: [cand('mira', 'mira.mp3')], enabled: true })
    expect(again.snapshot().playing).toBe('mira')
  })

  it('a heard theme plays again after the character left and came back', async () => {
    player.update({ present: ['mira'], candidates: [cand('mira', 'mira.mp3')], enabled: true })
    await engine.end()
    player.update({ present: [], candidates: [], enabled: true })
    await advance(MEETING_GRACE_MS)
    player.update({ present: ['mira'], candidates: [cand('mira', 'mira.mp3')], enabled: true })
    expect(engine.plays).toHaveLength(2)
  })

  it('M14: a blip in who is present (gone and back within the grace) is the same meeting: never a replay', async () => {
    player.update({ present: ['mira'], candidates: [cand('mira', 'mira.mp3')], enabled: true })
    await engine.end()
    player.update({ present: [], candidates: [], enabled: true })
    await advance(MEETING_GRACE_MS - 100)
    player.update({ present: ['mira'], candidates: [cand('mira', 'mira.mp3')], enabled: true })
    await advance(10_000)
    expect(engine.plays).toHaveLength(1)
    // A blip while it plays stops it, and it is not started over either.
    const p2 = new ThemePlayer(engine, { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (id) => clearTimeout(id as ReturnType<typeof setTimeout>) }, () => clock)
    p2.connect()
    p2.update({ present: ['ana'], candidates: [cand('ana', 'ana.mp3')], enabled: true })
    p2.update({ present: [], candidates: [], enabled: true })
    p2.update({ present: ['ana'], candidates: [cand('ana', 'ana.mp3')], enabled: true })
    await advance(10_000)
    expect(engine.plays.filter((p) => p.url === 'ana.mp3')).toHaveLength(1)
  })

  it('first meeting while the theme is still generating: starts when ready if they are still here', async () => {
    player.update({ present: ['quill'], candidates: [cand('quill', null)], enabled: true })
    expect(engine.plays).toEqual([])
    player.update({ present: ['quill'], candidates: [cand('quill', 'quill.mp3')], enabled: true })
    expect(engine.plays.map((p) => p.url)).toEqual(['quill.mp3'])
  })

  it('several themed characters: one track, highest priority, ties by who was met first; no overlap', async () => {
    player.update({ present: ['a', 'b', 'boss'], candidates: [cand('b', 'b.mp3', 2, 2), cand('a', 'a.mp3', 2, 1), cand('boss', null, 5, 3)], enabled: true })
    expect(engine.plays.map((p) => p.url)).toEqual(['a.mp3'])
    // An equal-rank newcomer does not interrupt.
    player.update({ present: ['a', 'b', 'boss', 'c'], candidates: [cand('a', 'a.mp3', 2, 1), cand('b', 'b.mp3', 2, 2), cand('c', 'c.mp3', 3, 4), cand('boss', null, 5, 3)], enabled: true })
    expect(player.snapshot().playing).toBe('a')
    // The boss's theme becomes ready: it outranks and takes over after a fade-out.
    player.update({ present: ['a', 'b', 'boss'], candidates: [cand('a', 'a.mp3', 2, 1), cand('b', 'b.mp3', 2, 2), cand('boss', 'boss.mp3', 5, 3)], enabled: true })
    expect(engine.stops).toEqual([THEME_FADE_OUT_MS])
    expect(engine.plays).toHaveLength(1)
    await advance(THEME_FADE_OUT_MS)
    expect(engine.plays.map((p) => p.url)).toEqual(['a.mp3', 'boss.mp3'])
    // When it has played out, the whole room is quiet (b does not start a second track).
    await engine.end()
    expect(engine.plays).toHaveLength(2)
    expect(player.snapshot().playing).toBeNull()
  })

  it('a fight: a friendly theme no longer allowed fades out and is not replayed after the fight', async () => {
    player.update({ present: ['mira', 'brute'], candidates: [cand('mira', 'mira.mp3')], enabled: true })
    player.update({ present: ['mira', 'brute'], candidates: [], enabled: true })
    expect(engine.stops).toEqual([THEME_FADE_OUT_MS])
    await advance(THEME_FADE_OUT_MS)
    player.update({ present: ['mira'], candidates: [cand('mira', 'mira.mp3')], enabled: true })
    expect(engine.plays).toHaveLength(1)
  })

  it('voices duck the music and restore it', () => {
    player.update({ present: ['mira'], candidates: [cand('mira', 'mira.mp3')], enabled: true })
    engine.isSpeaking = true
    engine.notify()
    expect(engine.ducks).toEqual([DUCK_LEVEL])
    expect(player.snapshot().ducked).toBe(true)
    engine.notify()
    expect(engine.ducks).toEqual([DUCK_LEVEL])
    engine.isSpeaking = false
    engine.notify()
    expect(engine.ducks).toEqual([DUCK_LEVEL, 1])
  })

  it('nothing before the first gesture; starts once unlocked if still present', () => {
    engine.unlocked = false
    const p = new ThemePlayer(engine)
    p.connect()
    p.update({ present: ['mira'], candidates: [cand('mira', 'mira.mp3')], enabled: true })
    expect(engine.plays).toEqual([])
    engine.unlocked = true
    engine.notify()
    expect(engine.plays.map((x) => x.url)).toEqual(['mira.mp3'])
  })

  it('switched off, muted or the story ended: fades out and plays nothing', async () => {
    player.update({ present: ['mira'], candidates: [cand('mira', 'mira.mp3')], enabled: true })
    player.update({ present: ['mira'], candidates: [cand('mira', 'mira.mp3')], enabled: false })
    expect(engine.stops).toHaveLength(1)
    await advance(2000)
    player.update({ present: ['mira'], candidates: [cand('mira', 'mira.mp3')], enabled: false })
    expect(engine.plays).toHaveLength(1)
  })

  it('a clip that fails to load is skipped quietly', async () => {
    player.update({ present: ['mira'], candidates: [cand('mira', 'bad.mp3')], enabled: true })
    await engine.end('error')
    expect(player.snapshot()).toMatchObject({ playing: null, heard: ['mira'] })
    expect(engine.plays).toHaveLength(1)
  })

  it('dispose fades out and unducks', () => {
    player.update({ present: ['mira'], candidates: [cand('mira', 'mira.mp3')], enabled: true })
    player.dispose()
    expect(engine.stops).toEqual([THEME_FADE_OUT_MS])
    expect(engine.ducks.at(-1)).toBe(1)
  })

  it('React StrictMode (connect, teardown, connect): one live subscription; unlock and ducking still work', () => {
    player.dispose()
    engine = new FakeEngine()
    engine.unlocked = false
    const p = new ThemePlayer(engine)
    const teardown = p.connect()
    teardown()
    p.connect()
    p.update({ present: ['mira'], candidates: [cand('mira', 'mira.mp3')], enabled: true })
    expect(engine.plays).toEqual([])
    engine.unlocked = true
    engine.notify()
    expect(engine.plays.map((x) => x.url)).toEqual(['mira.mp3'])
    engine.isSpeaking = true
    engine.notify()
    expect(p.snapshot().ducked).toBe(true)
    expect(engine.ducks).toEqual([1, DUCK_LEVEL])
  })
})
