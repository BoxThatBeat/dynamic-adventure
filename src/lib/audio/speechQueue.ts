import type { PlayResult } from './engine'

/**
 * Plays voice clips one after another, in order (M8). Each item resolves its clip URL lazily
 * (a `speakLine` call); the next couple are resolved ahead while the current one plays, so lines
 * follow each other without gaps but nothing is fetched for lines that get cancelled far ahead.
 * Never throws: a clip that cannot be fetched or played is skipped.
 */

export type ClipLookup = { kind: 'url'; url: string } | { kind: 'limit'; resetsAtMs: number | null } | { kind: 'none' }

export interface SpeechItem {
  /** Stable id, e.g. `${n}:${characterId}` or `${n}:narration` (bubbles show play/stop by it). */
  key: string
  resolve: () => Promise<ClipLookup>
}

export interface SpeechOutput {
  /** `onStart`: the clip really started playing (see AudioChannel.play). */
  play(url: string, onStart?: () => void): Promise<PlayResult>
  stop(): void
}

export interface SpeechQueueEvents {
  /** The playing key changed (null when idle). */
  onChange?: (key: string | null) => void
  /** The daily voice cap was reached: the queue stops and stays quiet. */
  onLimit?: (resetsAtMs: number | null) => void
  /**
   * M14: the line `key` may be shown now. Called exactly once per queued key: when its clip starts
   * playing, or when it will not play at all (no clip, failure, autoplay refused, daily limit,
   * stopped or dropped from the queue), or when its clip took too long to start.
   */
  onReveal?: (key: string) => void
}

const LOOKAHEAD = 2

/**
 * M14: a line whose clip has not started this long after its turn came (fetching, buffering, a
 * stalled play) is shown anyway, and one waiting in the queue is shown after HOLD_MAX_MS whatever
 * happens: a bubble may wait for its voice, but never get lost.
 */
export const CLIP_START_TIMEOUT_MS = 6_000
export const HOLD_MAX_MS = 45_000

export class SpeechQueue {
  private items: SpeechItem[] = []
  private lookups = new Map<string, Promise<ClipLookup>>()
  private running = false
  private generation = 0
  /** Keys still waiting for onReveal, with their safety timers. */
  private held = new Map<string, ReturnType<typeof setTimeout>>()
  private startTimer: ReturnType<typeof setTimeout> | null = null
  current: string | null = null

  constructor(
    private readonly output: SpeechOutput,
    private readonly events: SpeechQueueEvents = {},
  ) {}

  /** Add items to the end (duplicates of queued or playing keys are ignored). */
  enqueue(items: SpeechItem[]): void {
    for (const item of items) {
      if (item.key === this.current || this.items.some((i) => i.key === item.key)) continue
      this.items.push(item)
      this.hold(item.key)
    }
    this.prefetch()
    if (!this.running) void this.run(this.generation)
  }

  /** Stop what is playing and play just this one (a bubble's play button). */
  playNow(item: SpeechItem): void {
    this.stop()
    this.enqueue([item])
  }

  /** Stop and forget everything queued (room change, navigation, mute). */
  stop(): void {
    this.generation++
    const dropped = [...(this.current ? [this.current] : []), ...this.items.map((i) => i.key)]
    this.items = []
    this.lookups.clear()
    this.running = false
    this.output.stop()
    this.setCurrent(null)
    for (const key of dropped) this.reveal(key)
  }

  /** Keys queued and not yet revealed (M14: their bubbles wait). */
  get waiting(): string[] {
    return [...this.held.keys()]
  }

  /**
   * Report every one of `keys` the queue is not holding as revealed (e.g. a key that was already
   * playing when it was enqueued again), so a caller tracking holds never waits on it.
   */
  confirm(keys: readonly string[]): void {
    for (const key of keys) if (!this.held.has(key)) this.events.onReveal?.(key)
  }

  private hold(key: string): void {
    if (this.held.has(key)) return
    this.held.set(
      key,
      setTimeout(() => this.reveal(key), HOLD_MAX_MS),
    )
  }

  private reveal(key: string): void {
    const timer = this.held.get(key)
    if (timer === undefined) return
    clearTimeout(timer)
    this.held.delete(key)
    this.events.onReveal?.(key)
  }

  /**
   * Keep only items whose key passes `keep` (e.g. lines of the newest log entry after a room
   * change); stops the current clip if it does not pass and goes on with the rest.
   */
  retain(keep: (key: string) => boolean): void {
    const before = this.items.length
    const dropped = this.items.filter((i) => !keep(i.key)).map((i) => i.key)
    this.items = this.items.filter((i) => keep(i.key))
    for (const key of dropped) this.reveal(key)
    for (const k of [...this.lookups.keys()]) if (!keep(k)) this.lookups.delete(k)
    if (this.current && !keep(this.current)) {
      const rest = this.items
      this.stop()
      if (rest.length) this.enqueue(rest)
    } else if (before !== this.items.length) {
      this.prefetch()
    }
  }

  get pending(): string[] {
    return this.items.map((i) => i.key)
  }

  private lookup(item: SpeechItem): Promise<ClipLookup> {
    let p = this.lookups.get(item.key)
    if (!p) {
      p = item.resolve().catch((): ClipLookup => ({ kind: 'none' }))
      this.lookups.set(item.key, p)
    }
    return p
  }

  private prefetch(): void {
    for (const item of this.items.slice(0, LOOKAHEAD)) void this.lookup(item)
  }

  private setCurrent(key: string | null): void {
    if (this.current === key) return
    this.current = key
    if (this.startTimer) clearTimeout(this.startTimer)
    this.startTimer = key && this.held.has(key) ? setTimeout(() => this.reveal(key), CLIP_START_TIMEOUT_MS) : null
    this.events.onChange?.(key)
  }

  private async run(gen: number): Promise<void> {
    this.running = true
    while (gen === this.generation && this.items.length) {
      const item = this.items[0]!
      this.setCurrent(item.key)
      const clip = await this.lookup(item)
      if (gen !== this.generation) return
      if (clip.kind === 'limit') {
        this.stop()
        this.events.onLimit?.(clip.resetsAtMs)
        return
      }
      this.items.shift()
      this.prefetch()
      if (clip.kind === 'url') {
        await this.output.play(clip.url, () => this.reveal(item.key))
        // Ended, or never started (refused before a gesture, failed): the line shows either way.
        this.reveal(item.key)
        if (gen !== this.generation) return
      } else {
        this.reveal(item.key)
      }
      this.lookups.delete(item.key)
    }
    if (gen === this.generation) {
      this.running = false
      this.setCurrent(null)
    }
  }
}
