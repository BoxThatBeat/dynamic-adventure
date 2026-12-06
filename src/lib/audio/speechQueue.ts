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
  play(url: string): Promise<PlayResult>
  stop(): void
}

export interface SpeechQueueEvents {
  /** The playing key changed (null when idle). */
  onChange?: (key: string | null) => void
  /** The daily voice cap was reached: the queue stops and stays quiet. */
  onLimit?: (resetsAtMs: number | null) => void
}

const LOOKAHEAD = 2

export class SpeechQueue {
  private items: SpeechItem[] = []
  private lookups = new Map<string, Promise<ClipLookup>>()
  private running = false
  private generation = 0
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
    this.items = []
    this.lookups.clear()
    this.running = false
    this.output.stop()
    this.setCurrent(null)
  }

  /**
   * Keep only items whose key passes `keep` (e.g. lines of the newest log entry after a room
   * change); stops the current clip if it does not pass and goes on with the rest.
   */
  retain(keep: (key: string) => boolean): void {
    const before = this.items.length
    this.items = this.items.filter((i) => keep(i.key))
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
        await this.output.play(clip.url)
        if (gen !== this.generation) return
      }
      this.lookups.delete(item.key)
    }
    if (gen === this.generation) {
      this.running = false
      this.setCurrent(null)
    }
  }
}
