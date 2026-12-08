/**
 * Shared audio playback (M8; M9 reuses it for character themes). One `AudioEngine` per page
 * owns named channels ("speech", later "music"), each with its own reusable media element and
 * volume, under a master volume and mute.
 *
 * Mobile browsers (iOS Safari above all) only let a media element play after it has been
 * started inside a user gesture once. `installUnlock()` listens for the first tap / key press
 * and plays a short silent clip on every channel's element right then; after that the same
 * elements may play from async code (a turn's response, a Firestore update). Nothing ever plays
 * before that first gesture, and audio never blocks anything: every call is fire-and-forget.
 */

export type PlayResult = 'ended' | 'stopped' | 'error'

/** The part of HTMLAudioElement we use (fakeable in tests). */
export interface MediaLike {
  src: string
  volume: number
  muted: boolean
  loop: boolean
  preload: string
  /** Seconds (real elements; fakes may omit them). Used to fade out just before a clip ends. */
  currentTime?: number
  duration?: number
  play(): Promise<void> | void
  pause(): void
  addEventListener(type: 'ended' | 'error' | 'timeupdate', listener: () => void): void
  removeEventListener(type: 'ended' | 'error' | 'timeupdate', listener: () => void): void
}

/** 10 ms of silence (8 kHz mono WAV), played inside the first gesture to unlock each element. */
export const SILENT_WAV =
  'data:audio/wav;base64,UklGRsQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YaAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'

export interface PlayOptions {
  /** Ramp the volume up from 0 over this long (music themes). */
  fadeInMs?: number
  /** Ramp the volume down to 0 over the last this-many ms of the clip (M9 themes: no abrupt end). */
  fadeOutAtEndMs?: number
  /**
   * Called once when the clip has really started playing (M14: a speech bubble appears with its
   * voice). Never called when the clip cannot start (no gesture yet, refused, failed): the play
   * promise then resolves 'stopped' or 'error' at once.
   */
  onStart?: () => void
}

export class AudioChannel {
  private readonly el: MediaLike
  private ownVolume = 1
  private gain = 1
  private finish: ((r: PlayResult) => void) | null = null
  private fadeTimer: ReturnType<typeof setInterval> | null = null
  private fadeEnd: (() => void) | null = null
  private duckGain = 1
  private duckTimer: ReturnType<typeof setInterval> | null = null
  private endFadeMs = 0
  private endFading = false
  /** Number of the latest play() (a late start or failure of an earlier clip is ignored). */
  private seq = 0
  private onStart: (() => void) | null = null
  /** Paused because the app went to the background (resumed when it comes back). */
  suspended = false
  /** URL currently playing, or null. */
  playing: string | null = null

  constructor(
    readonly name: string,
    el: MediaLike,
    private readonly engine: AudioEngine,
  ) {
    this.el = el
    this.el.preload = 'auto'
    this.el.addEventListener('ended', () => this.settle('ended'))
    this.el.addEventListener('error', () => this.settle('error'))
    this.el.addEventListener('timeupdate', () => this.checkEndFade())
  }

  get volume(): number {
    return this.ownVolume
  }

  setVolume(v: number): void {
    this.ownVolume = clamp01(v)
    this.apply()
  }

  /** Effective volume (own × master × fade × duck), muted when the engine is muted. */
  apply(): void {
    const m = this.engine.master
    this.el.muted = m.muted
    this.el.volume = clamp01(this.ownVolume * m.volume * this.gain * this.duckGain)
  }

  /** Current duck factor (1 = not ducked). */
  get ducked(): number {
    return this.duckGain
  }

  /** Lower (or restore) this channel under another one, ramped over `ms` (music under voices, M9). */
  duck(factor: number, ms = 250): void {
    const to = clamp01(factor)
    if (this.duckTimer) clearInterval(this.duckTimer)
    this.duckTimer = null
    const from = this.duckGain
    const steps = Math.max(1, Math.round(ms / 50))
    if (ms <= 0 || from === to) {
      this.duckGain = to
      this.apply()
      return
    }
    let i = 0
    this.duckTimer = setInterval(() => {
      i++
      this.duckGain = from + ((to - from) * i) / steps
      this.apply()
      if (i >= steps) {
        clearInterval(this.duckTimer!)
        this.duckTimer = null
      }
    }, 50)
  }

  /** Near the end of a clip played with fadeOutAtEndMs: ramp down over what is left. */
  private checkEndFade(): void {
    if (!this.playing || !this.endFadeMs || this.endFading || this.suspended) return
    const { currentTime, duration } = this.el
    if (typeof currentTime !== 'number' || typeof duration !== 'number' || !Number.isFinite(duration) || duration <= 0) return
    const leftMs = (duration - currentTime) * 1000
    if (leftMs > this.endFadeMs) return
    this.endFading = true
    this.fade(0, Math.max(50, leftMs))
  }

  /** App went to the background: pause where we are (resume() continues). */
  suspend(): void {
    if (!this.playing || this.suspended) return
    this.suspended = true
    // Finish any running fade at once (a fade-out-then-stop stops now).
    if (this.fadeTimer) {
      const end = this.fadeEnd
      this.clearFade()
      end?.()
      if (!this.playing) return
    }
    try {
      this.el.pause()
    } catch {
      // ignore
    }
    this.engine.notify()
  }

  resume(): void {
    if (!this.suspended) return
    this.suspended = false
    if (!this.playing) return
    this.startPlayback(this.seq)
    this.engine.notify()
  }

  /**
   * Play `url`; resolves when it ends, is stopped (another play, stop(), navigation) or fails.
   * Before the first user gesture nothing plays: resolves 'stopped' at once.
   */
  play(url: string, opts: PlayOptions = {}): Promise<PlayResult> {
    this.stop()
    if (!this.engine.unlocked) return Promise.resolve('stopped')
    this.playing = url
    this.suspended = false
    this.endFadeMs = opts.fadeOutAtEndMs ?? 0
    this.endFading = false
    // M14: nothing ever loops (character themes are one short sting).
    this.el.loop = false
    this.el.src = url
    const seq = ++this.seq
    this.onStart = opts.onStart ?? null
    this.gain = opts.fadeInMs ? 0 : 1
    this.apply()
    const done = new Promise<PlayResult>((resolve) => {
      this.finish = resolve
    })
    if (this.engine.suspended) {
      // In the background: keep it queued (resume() starts it when the app is back, without a fade).
      this.suspended = true
      this.gain = 1
      this.apply()
      this.engine.notify()
      return done
    }
    this.startPlayback(seq)
    if (opts.fadeInMs) this.fade(1, opts.fadeInMs)
    this.engine.notify()
    return done
  }

  /** el.play(), reporting the real start (promise resolved) or the failure for play number `seq`. */
  private startPlayback(seq: number): void {
    try {
      const started = this.el.play()
      if (started && typeof started.then === 'function') {
        started.then(
          () => this.started(seq),
          () => seq === this.seq && this.settle('error'),
        )
      } else {
        this.started(seq)
      }
    } catch {
      this.settle('error')
    }
  }

  private started(seq: number): void {
    if (seq !== this.seq || !this.playing || this.suspended) return
    const cb = this.onStart
    this.onStart = null
    cb?.()
  }

  /** Stop now, or after fading out over `fadeOutMs` (music themes). */
  stop(fadeOutMs = 0): void {
    if (!this.playing) return
    if (fadeOutMs > 0) {
      const url = this.playing
      this.fade(0, fadeOutMs, () => this.playing === url && this.stop())
      return
    }
    this.clearFade()
    try {
      this.el.pause()
    } catch {
      // ignore
    }
    this.settle('stopped')
  }

  private fade(to: number, ms: number, then?: () => void): void {
    this.clearFade()
    const from = this.gain
    const steps = Math.max(1, Math.round(ms / 50))
    let i = 0
    const end = () => {
      this.gain = to
      this.apply()
      then?.()
    }
    this.fadeEnd = end
    this.fadeTimer = setInterval(() => {
      i++
      this.gain = from + ((to - from) * i) / steps
      this.apply()
      if (i >= steps) {
        this.clearFade()
        then?.()
      }
    }, 50)
  }

  private clearFade(): void {
    if (this.fadeTimer) clearInterval(this.fadeTimer)
    this.fadeTimer = null
    this.fadeEnd = null
  }

  private settle(result: PlayResult): void {
    const finish = this.finish
    this.finish = null
    if (!this.playing && !finish) return
    this.playing = null
    this.suspended = false
    this.onStart = null
    this.endFadeMs = 0
    this.endFading = false
    this.clearFade()
    this.gain = 1
    finish?.(result)
    this.engine.notify()
  }

  /** Inside a user gesture: start (and immediately finish) a silent clip so later plays are allowed. */
  unlock(): void {
    if (this.playing) return
    try {
      this.el.src = SILENT_WAV
      this.el.muted = true
      const p = this.el.play()
      if (p && typeof p.catch === 'function') p.catch(() => {})
      this.el.pause()
    } catch {
      // ignore: some environments have no media support
    }
    this.apply()
  }
}

function clamp01(v: number): number {
  return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0
}

export class AudioEngine {
  private readonly channels = new Map<string, AudioChannel>()
  private readonly listeners = new Set<() => void>()
  private version = 0
  unlocked = false
  /** Paused for the background (see setSuspended). New plays start paused too. */
  suspended = false
  master = { muted: false, volume: 1 }

  constructor(private readonly createElement: () => MediaLike = defaultElement) {}

  channel(name: string): AudioChannel {
    let ch = this.channels.get(name)
    if (!ch) {
      ch = new AudioChannel(name, this.createElement(), this)
      this.channels.set(name, ch)
      if (this.unlocked) ch.unlock()
    }
    return ch
  }

  setMaster(master: { muted: boolean; volume: number }): void {
    this.master = { muted: master.muted, volume: clamp01(master.volume) }
    for (const ch of this.channels.values()) ch.apply()
    this.notify()
  }

  /** Call inside a user gesture (installUnlock does it for the first one). */
  unlock(): void {
    for (const ch of this.channels.values()) ch.unlock()
    if (!this.unlocked) {
      this.unlocked = true
      this.notify()
    }
  }

  /** Unlock on the first tap / click / key press. Returns a cleanup function. */
  installUnlock(target: Pick<Window, 'addEventListener' | 'removeEventListener'> = window): () => void {
    const events = ['pointerdown', 'touchend', 'keydown'] as const
    const handler = () => {
      this.unlock()
      cleanup()
    }
    const cleanup = () => events.forEach((e) => target.removeEventListener(e, handler, true))
    if (!this.unlocked) events.forEach((e) => target.addEventListener(e, handler, true))
    return cleanup
  }

  stopAll(): void {
    for (const ch of this.channels.values()) ch.stop()
  }

  /** The app went to the background (true) or came back (false): pause / resume every channel. */
  setSuspended(suspended: boolean): void {
    if (suspended === this.suspended) return
    this.suspended = suspended
    for (const ch of this.channels.values()) {
      if (suspended) ch.suspend()
      else ch.resume()
    }
    this.notify()
  }

  /** Name → channel, for observers (the theme player watches "speech" to duck "music"). */
  has(name: string): boolean {
    return this.channels.has(name)
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** Changes whenever playback, unlock or master state changes (for useSyncExternalStore). */
  getVersion(): number {
    return this.version
  }

  notify(): void {
    this.version++
    for (const l of [...this.listeners]) l()
  }
}

function defaultElement(): MediaLike {
  return typeof Audio === 'undefined' ? nullElement() : new Audio()
}

/** No media support (SSR / some test environments): never plays. */
function nullElement(): MediaLike {
  return { src: '', volume: 1, muted: false, loop: false, preload: '', currentTime: 0, duration: 0, play: () => Promise.reject(new Error('no audio')), pause: () => {}, addEventListener: () => {}, removeEventListener: () => {} }
}

/** The page's engine. */
export const audioEngine = new AudioEngine()
