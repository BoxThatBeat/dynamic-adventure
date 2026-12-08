import type { PlayOptions, PlayResult } from './engine'

/**
 * Character theme playback (M9) on the audio engine's "music" channel. A pure state machine over
 * a small engine interface, so every rule is unit-tested with a fake engine.
 *
 * Rules
 *  - A *meeting* is a stretch of time in which a character is in the player's room. Entering a
 *    room where they are, or them arriving, starts one; them leaving or the player moving on ends
 *    it. Meeting the same character again (another room, another session) is a new meeting.
 *  - At the start of a meeting their theme plays ONCE (M14): a ~3-second sting, trimmed and faded
 *    by the server, with a tiny fade-in against clicks. It never loops or repeats; the room then
 *    stays quiet until the cast changes. Anything longer (a theme stored before M14, a damaged
 *    file) is faded out at THEME_MAX_MS whatever the file says.
 *  - If the theme is still being generated at the first meeting, it starts when it is ready,
 *    as long as they are still there and the room has not already had its theme.
 *  - One track at a time. Several themed characters present: the highest priority plays
 *    (boss > the one who just spoke > merchant / ally / named npc > named enemy), ties by who was
 *    met first. A playing theme is not interrupted by a newcomer unless the newcomer outranks it
 *    by PREEMPT_MARGIN (a boss walking in); the old theme fades out first.
 *  - When the character leaves or the player moves on, the theme fades out (THEME_FADE_OUT_MS).
 *    The meeting itself ends only after MEETING_GRACE_MS away (M14): a blip in the live data never
 *    replays a theme.
 *  - Fights: only themes of characters in the fight may play (the caller filters candidates);
 *    a friendly character's theme fades out when a fight starts and is not replayed afterwards.
 *  - Voices duck the music to DUCK_LEVEL while a line is read, and restore it after.
 *  - Nothing plays before the first user gesture (the engine refuses; we start once unlocked),
 *    nothing when themes are off / muted / the story has ended (`enabled: false`), and nothing
 *    ever waits on a turn. The app going to the background is handled by the engine (paused,
 *    resumed when it comes back).
 */

/** A sting starts at once: only a few ms of ramp against a click (the file is faded in too). */
export const THEME_FADE_IN_MS = 60
export const THEME_FADE_OUT_MS = 800
/** Extra fade over a clip's last moments (the server already fades the sting out). */
export const THEME_END_FADE_MS = 400
export const THEME_DISABLE_FADE_MS = 400
/** The longest a theme may sound (ms): a sting is ~3 s; anything longer is faded out here. */
export const THEME_MAX_MS = 3_600
/**
 * A character must be gone this long for their meeting to end (ms). Real comings and goings take a
 * turn (seconds); shorter gaps are blips in the live data and must not replay a theme.
 */
export const MEETING_GRACE_MS = 600
export const DUCK_LEVEL = 0.3
export const PREEMPT_MARGIN = 2

/** Priority weights (see the rules above). */
export const THEME_PRIORITY = { boss: 5, merchant: 2, ally: 2, npc: 2, enemy: 1, spokeBonus: 1 } as const

export interface MusicChannelLike {
  playing: string | null
  play(url: string, opts?: PlayOptions): Promise<PlayResult>
  stop(fadeOutMs?: number): void
  duck(factor: number, ms?: number): void
}

export interface ThemeEngineLike {
  unlocked: boolean
  channel(name: 'music'): MusicChannelLike
  /** Whether a voice line is playing right now. */
  speaking(): boolean
  subscribe(listener: () => void): () => void
}

export interface ThemeCandidate {
  characterId: string
  /** null while the theme is still being generated. */
  url: string | null
  priority: number
  /** Tie-break: lower first (when they were met). */
  order: number
}

export interface ThemeScene {
  /** Every character present in the player's room (meetings are tracked for all of them). */
  present: readonly string[]
  /** Who may play now (themed characters, filtered for fights by the caller). */
  candidates: readonly ThemeCandidate[]
  /** Themes on, not muted, story not ended. */
  enabled: boolean
}

export interface ThemeSnapshot {
  playing: string | null
  /** Themes started so far (M14: each meeting plays at most one, once). */
  plays: number
  heard: string[]
  ducked: boolean
}

type Timers = { setTimeout: (fn: () => void, ms: number) => unknown; clearTimeout: (id: unknown) => void }

export class ThemePlayer {
  private scene: ThemeScene = { present: [], candidates: [], enabled: false }
  private current: { id: string; url: string; priority: number } | null = null
  private maxTimer: unknown = null
  private heard = new Set<string>()
  /** When a heard character was last seen leaving (their meeting ends MEETING_GRACE_MS later). */
  private leftAt = new Map<string, number>()
  private token = 0
  private wasUnlocked: boolean
  private ducked = false
  private waitUntil = 0
  private waitTimer: unknown = null
  private unsubscribe: (() => void) | null = null
  private readonly listeners = new Set<() => void>()

  constructor(
    private readonly engine: ThemeEngineLike,
    private readonly timers: Timers = { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (id) => clearTimeout(id as ReturnType<typeof setTimeout>) },
    private readonly now: () => number = () => Date.now(),
  ) {
    this.wasUnlocked = engine.unlocked
  }

  /**
   * Start following the engine (unlock, voices for ducking). Returns the teardown (= dispose).
   * Done in an effect rather than the constructor, so a React StrictMode mount / unmount / mount
   * leaves exactly one live subscription.
   */
  connect(): () => void {
    if (!this.unsubscribe) {
      this.unsubscribe = this.engine.subscribe(() => this.onEngine())
      this.wasUnlocked = this.engine.unlocked
      this.onEngine()
      this.tick()
    }
    return () => this.dispose()
  }

  update(scene: ThemeScene): void {
    this.scene = scene
    this.tick()
  }

  snapshot(): ThemeSnapshot {
    return { playing: this.current?.id ?? null, plays: this.plays, heard: [...this.heard], ducked: this.ducked }
  }

  /** Themes started since this player was made (tests and the emulator test hook). */
  private plays = 0

  /** Notified whenever what is playing changes (for UI / test hooks). */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** Leaving the game screen: fade out and stop listening (connect() again to resume). */
  dispose(): void {
    this.unsubscribe?.()
    this.unsubscribe = null
    if (this.waitTimer) this.timers.clearTimeout(this.waitTimer)
    this.waitTimer = null
    this.clearMaxTimer()
    if (this.ducked) {
      this.ducked = false
      this.emit()
    }
    if (this.current) this.stopCurrent(THEME_FADE_OUT_MS, false)
    this.engine.channel('music').duck(1, 0)
  }

  private onEngine(): void {
    const speaking = this.engine.speaking()
    if (speaking !== this.ducked) {
      this.ducked = speaking
      this.engine.channel('music').duck(speaking ? DUCK_LEVEL : 1, speaking ? 200 : 600)
      this.emit()
    }
    if (this.engine.unlocked && !this.wasUnlocked) {
      this.wasUnlocked = true
      this.tick()
    }
  }

  private emit(): void {
    for (const l of [...this.listeners]) l()
  }

  private tick(): void {
    const { present, candidates, enabled } = this.scene
    const here = new Set(present)
    // A meeting ends when the character has been gone for MEETING_GRACE_MS: the next one plays
    // again. (M14: a gone-and-back blip of the live data within the grace is the same meeting, so
    // it never replays a theme.)
    const now = this.now()
    for (const id of [...this.leftAt.keys()]) if (here.has(id)) this.leftAt.delete(id)
    for (const id of [...this.heard]) {
      if (here.has(id)) continue
      const left = this.leftAt.get(id)
      if (left === undefined) {
        this.leftAt.set(id, now)
        this.timers.setTimeout(() => this.tick(), MEETING_GRACE_MS)
      } else if (now - left >= MEETING_GRACE_MS) {
        this.heard.delete(id)
        this.leftAt.delete(id)
      }
    }

    const cur = this.current
    if (cur) {
      if (!enabled) return this.stopCurrent(THEME_DISABLE_FADE_MS, false)
      // Leaving ends the sting (it counts as heard for this meeting, see the grace above).
      if (!here.has(cur.id)) return this.stopCurrent(THEME_FADE_OUT_MS, true, true)
      const still = candidates.find((c) => c.characterId === cur.id)
      if (!still) return this.stopCurrent(THEME_FADE_OUT_MS, true, true)
      const best = this.best()
      if (best && best.characterId !== cur.id && best.priority >= cur.priority + PREEMPT_MARGIN) return this.stopCurrent(THEME_FADE_OUT_MS, true, true)
      return
    }
    if (!enabled || !this.engine.unlocked) return
    const remaining = this.waitUntil - this.now()
    if (remaining > 0) {
      // Let the previous theme finish fading out before the next one starts.
      if (!this.waitTimer) {
        this.waitTimer = this.timers.setTimeout(() => {
          this.waitTimer = null
          this.tick()
        }, remaining)
      }
      return
    }
    const best = this.best()
    if (best?.url) this.start(best)
  }

  private best(): ThemeCandidate | null {
    const ready = this.scene.candidates.filter((c) => c.url && !this.heard.has(c.characterId))
    ready.sort((a, b) => b.priority - a.priority || a.order - b.order || a.characterId.localeCompare(b.characterId))
    return ready[0] ?? null
  }

  private start(c: ThemeCandidate): void {
    this.current = { id: c.characterId, url: c.url!, priority: c.priority }
    this.plays++
    const cur = this.current
    const token = ++this.token
    // A sting is short; anything still sounding after THEME_MAX_MS (an old 30 s theme, a damaged
    // file) fades out here and counts as heard.
    this.clearMaxTimer()
    this.maxTimer = this.timers.setTimeout(() => {
      this.maxTimer = null
      if (token === this.token && this.current === cur) this.stopCurrent(THEME_FADE_OUT_MS, true, true)
    }, THEME_MAX_MS)
    void this.engine
      .channel('music')
      .play(cur.url, { fadeInMs: THEME_FADE_IN_MS, fadeOutAtEndMs: THEME_END_FADE_MS })
      .then(() => {
        if (token !== this.token || this.current !== cur) return
        // Played (or failed, or stopped from outside: mute, stop all): the room goes quiet until
        // the cast changes. Never played again in this meeting, never looped.
        this.clearMaxTimer()
        for (const id of this.scene.present) this.heard.add(id)
        this.heard.add(cur.id)
        this.current = null
        this.emit()
        this.tick()
      })
    this.emit()
  }

  private clearMaxTimer(): void {
    if (this.maxTimer) this.timers.clearTimeout(this.maxTimer)
    this.maxTimer = null
  }

  /** Stop the current theme (fading); `markHeard`: don't replay it in this meeting. */
  private stopCurrent(fadeMs: number, markHeard: boolean, retick = false): void {
    const cur = this.current
    if (!cur) return
    this.token++
    this.clearMaxTimer()
    this.current = null
    if (markHeard) this.heard.add(cur.id)
    this.engine.channel('music').stop(fadeMs)
    this.waitUntil = this.now() + fadeMs
    this.emit()
    if (retick) this.tick()
  }
}
