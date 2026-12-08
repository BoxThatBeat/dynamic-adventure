import { describe, expect, it, vi } from 'vitest'
import { AudioEngine, type MediaLike } from './engine'
import { CLIP_START_TIMEOUT_MS, HOLD_MAX_MS, SpeechQueue, type ClipLookup, type SpeechItem } from './speechQueue'

class FakeMedia implements MediaLike {
  src = ''
  volume = 1
  muted = false
  loop = false
  preload = ''
  currentTime = 0
  duration = NaN
  paused = 0
  played: string[] = []
  private handlers: Record<string, (() => void)[]> = {}
  play() {
    this.played.push(this.src)
    return Promise.resolve()
  }
  pause() {
    this.paused++
  }
  addEventListener(type: string, l: () => void) {
    ;(this.handlers[type] ??= []).push(l)
  }
  removeEventListener() {}
  fire(type: 'ended' | 'error' | 'timeupdate') {
    for (const l of this.handlers[type] ?? []) l()
  }
}

function engine() {
  const media: FakeMedia[] = []
  const e = new AudioEngine(() => {
    const m = new FakeMedia()
    media.push(m)
    return m
  })
  return { e, media }
}

describe('AudioEngine', () => {
  it('plays nothing before the first gesture, then unlocks every channel inside it', async () => {
    const { e, media } = engine()
    const ch = e.channel('speech')
    await expect(ch.play('a.mp3')).resolves.toBe('stopped')
    expect(media[0]!.played).toEqual([])
    const target = new EventTarget()
    e.installUnlock(target as unknown as Window)
    target.dispatchEvent(new Event('pointerdown'))
    expect(e.unlocked).toBe(true)
    expect(media[0]!.played[0]).toMatch(/^data:audio\/wav/)
    // A channel made later is unlocked on creation.
    e.channel('music')
    expect(media[1]!.played[0]).toMatch(/^data:audio\/wav/)
  })

  it('resolves a play when it ends or is stopped; one clip per channel', async () => {
    const { e, media } = engine()
    e.unlock()
    const ch = e.channel('speech')
    const first = ch.play('one.mp3')
    expect(ch.playing).toBe('one.mp3')
    const second = ch.play('two.mp3')
    await expect(first).resolves.toBe('stopped')
    media[0]!.fire('ended')
    await expect(second).resolves.toBe('ended')
    expect(ch.playing).toBeNull()
    const third = ch.play('three.mp3')
    ch.stop()
    await expect(third).resolves.toBe('stopped')
  })

  it('master volume and mute apply to every channel', () => {
    const { e, media } = engine()
    const ch = e.channel('speech')
    ch.setVolume(0.5)
    e.setMaster({ muted: false, volume: 0.5 })
    expect(media[0]!.volume).toBe(0.25)
    e.setMaster({ muted: true, volume: 0.5 })
    expect(media[0]!.muted).toBe(true)
  })

  it('fades in and out (for M9 themes)', async () => {
    vi.useFakeTimers()
    const { e, media } = engine()
    e.unlock()
    const ch = e.channel('music')
    const done = ch.play('theme.mp3', { fadeInMs: 200 })
    expect(media[0]!.volume).toBe(0)
    vi.advanceTimersByTime(250)
    expect(media[0]!.volume).toBe(1)
    ch.stop(200)
    vi.advanceTimersByTime(100)
    expect(media[0]!.volume).toBeLessThan(1)
    vi.advanceTimersByTime(200)
    await expect(done).resolves.toBe('stopped')
    vi.useRealTimers()
  })
})

/** Output that "plays" until told to finish; `start()` reports the clip as really started. */
function fakeOutput() {
  const played: string[] = []
  let finish: ((r: 'ended' | 'stopped' | 'error') => void) | null = null
  let onStart: (() => void) | undefined
  return {
    played,
    output: {
      play: (url: string, started?: () => void) => {
        played.push(url)
        onStart = started
        return new Promise<'ended' | 'stopped' | 'error'>((r) => (finish = r))
      },
      stop: () => finish?.('stopped'),
    },
    start: () => onStart?.(),
    end: (r: 'ended' | 'stopped' | 'error' = 'ended') => finish?.(r),
  }
}
const flush = () => new Promise((r) => setTimeout(r, 0))
const item = (key: string, lookup: ClipLookup = { kind: 'url', url: `${key}.mp3` }, calls?: string[]): SpeechItem => ({
  key,
  resolve: async () => {
    calls?.push(key)
    return lookup
  },
})

describe('SpeechQueue', () => {
  it('plays in order, fetching at most two ahead, and skips clips that cannot be had', async () => {
    const out = fakeOutput()
    const calls: string[] = []
    const keys: (string | null)[] = []
    const q = new SpeechQueue(out.output, { onChange: (k) => keys.push(k) })
    q.enqueue([item('1:a', undefined, calls), item('1:b', { kind: 'none' }, calls), item('1:c', undefined, calls), item('1:d', undefined, calls)])
    await flush()
    expect(out.played).toEqual(['1:a.mp3'])
    expect(calls).toEqual(['1:a', '1:b', '1:c'])
    out.end()
    await flush()
    expect(out.played).toEqual(['1:a.mp3', '1:c.mp3'])
    out.end()
    await flush()
    out.end()
    await flush()
    expect(out.played).toEqual(['1:a.mp3', '1:c.mp3', '1:d.mp3'])
    expect(keys.at(-1)).toBeNull()
  })

  it('stop() clears everything; playNow() replaces the queue; duplicates are ignored', async () => {
    const out = fakeOutput()
    const q = new SpeechQueue(out.output)
    q.enqueue([item('1:a'), item('1:b')])
    q.enqueue([item('1:b')])
    expect(q.pending).toEqual(['1:a', '1:b'])
    await flush()
    q.stop()
    expect(q.current).toBeNull()
    expect(q.pending).toEqual([])
    q.playNow(item('2:x'))
    await flush()
    expect(out.played).toEqual(['1:a.mp3', '2:x.mp3'])
  })

  it('the daily cap stops the queue quietly and reports once', async () => {
    const out = fakeOutput()
    const onLimit = vi.fn<(at: number | null) => void>()
    const q = new SpeechQueue(out.output, { onLimit })
    q.enqueue([item('1:a', { kind: 'limit', resetsAtMs: 123 }), item('1:b')])
    await flush()
    expect(onLimit).toHaveBeenCalledWith(123)
    expect(out.played).toEqual([])
    expect(q.pending).toEqual([])
  })

  it('a failing lookup is skipped, never thrown', async () => {
    const out = fakeOutput()
    const q = new SpeechQueue(out.output)
    q.enqueue([{ key: '1:a', resolve: () => Promise.reject(new Error('offline')) }, item('1:b')])
    await flush()
    expect(out.played).toEqual(['1:b.mp3'])
  })

  it('retain() drops lines of older entries (room change) and goes on with the rest', async () => {
    const out = fakeOutput()
    const q = new SpeechQueue(out.output)
    q.enqueue([item('3:a'), item('3:b'), item('4:c')])
    await flush()
    expect(q.current).toBe('3:a')
    q.retain((k) => Number(k.split(':')[0]) >= 4)
    await flush()
    expect(out.played).toEqual(['3:a.mp3', '4:c.mp3'])
  })
})

describe('SpeechQueue reveals (M14: a bubble appears with its voice)', () => {
  it('a line is revealed when its clip really starts, not when it is queued or fetched', async () => {
    const out = fakeOutput()
    const revealed: string[] = []
    const q = new SpeechQueue(out.output, { onReveal: (k) => revealed.push(k) })
    q.enqueue([item('1:a'), item('1:b')])
    expect(q.waiting).toEqual(['1:a', '1:b'])
    await flush()
    expect(out.played).toEqual(['1:a.mp3'])
    expect(revealed).toEqual([]) // fetched and asked to play, not started yet
    out.start()
    expect(revealed).toEqual(['1:a'])
    out.end()
    await flush()
    expect(revealed).toEqual(['1:a']) // the second waits for its own voice
    out.start()
    expect(revealed).toEqual(['1:a', '1:b'])
    expect(q.waiting).toEqual([])
  })

  it('never loses a line: no clip, a refused or failed play, the limit, stop and retain all reveal', async () => {
    const out = fakeOutput()
    const revealed: string[] = []
    const q = new SpeechQueue(out.output, { onReveal: (k) => revealed.push(k) })
    q.enqueue([item('1:a', { kind: 'none' }), item('1:b'), item('1:c')])
    await flush()
    expect(revealed).toEqual(['1:a'])
    out.end('stopped') // autoplay refused before a gesture: the engine resolves 'stopped' at once
    await flush()
    expect(revealed).toEqual(['1:a', '1:b'])
    out.end('error')
    await flush()
    expect(revealed).toEqual(['1:a', '1:b', '1:c'])

    q.enqueue([item('2:a'), item('2:b'), item('3:c')])
    await flush()
    q.retain((k) => Number(k.split(':')[0]) >= 3)
    expect(revealed).toEqual(expect.arrayContaining(['2:a', '2:b']))
    q.stop()
    expect(revealed).toEqual(expect.arrayContaining(['3:c']))
    expect(q.waiting).toEqual([])

    const limited: string[] = []
    const q2 = new SpeechQueue(fakeOutput().output, { onReveal: (k) => limited.push(k) })
    q2.enqueue([item('4:a', { kind: 'limit', resetsAtMs: null }), item('4:b')])
    await flush()
    expect(limited.sort()).toEqual(['4:a', '4:b'])
  })

  it('a clip that does not start in time, or a line stuck in the queue, is revealed anyway', async () => {
    vi.useFakeTimers()
    try {
      const out = fakeOutput()
      const revealed: string[] = []
      const q = new SpeechQueue(out.output, { onReveal: (k) => revealed.push(k) })
      q.enqueue([{ key: '1:a', resolve: () => new Promise<ClipLookup>(() => {}) }, item('1:b')])
      await vi.advanceTimersByTimeAsync(CLIP_START_TIMEOUT_MS - 1)
      expect(revealed).toEqual([])
      await vi.advanceTimersByTimeAsync(1)
      expect(revealed).toEqual(['1:a']) // its fetch never answered
      await vi.advanceTimersByTimeAsync(HOLD_MAX_MS)
      expect(revealed).toEqual(['1:a', '1:b']) // waiting behind it for too long
    } finally {
      vi.useRealTimers()
    }
  })

  it('confirm() releases keys the queue is not holding (already playing), and only those', async () => {
    const out = fakeOutput()
    const revealed: string[] = []
    const q = new SpeechQueue(out.output, { onReveal: (k) => revealed.push(k) })
    q.enqueue([item('1:a'), item('1:b')])
    await flush()
    out.start()
    expect(revealed).toEqual(['1:a'])
    revealed.length = 0
    q.enqueue([item('1:a'), item('1:b')]) // both duplicates: 1:a is playing, 1:b still waits
    q.confirm(['1:a', '1:b'])
    expect(revealed).toEqual(['1:a'])
  })
})

describe('AudioEngine start signal (M14)', () => {
  it('onStart fires when playback really starts; never when it is refused or fails', async () => {
    const { e, media } = engine()
    const before = vi.fn<() => void>()
    await expect(e.channel('speech').play('a.mp3', { onStart: before })).resolves.toBe('stopped') // no gesture yet
    expect(before).not.toHaveBeenCalled()
    e.unlock()
    const started = vi.fn<() => void>()
    const done = e.channel('speech').play('b.mp3', { onStart: started })
    await Promise.resolve()
    await Promise.resolve()
    expect(started).toHaveBeenCalledTimes(1)
    expect(media[0]!.loop).toBe(false)
    media[0]!.fire('ended')
    await expect(done).resolves.toBe('ended')

    const refused = vi.fn<() => void>()
    media[0]!.play = () => Promise.reject(new Error('NotAllowedError'))
    await expect(e.channel('speech').play('c.mp3', { onStart: refused })).resolves.toBe('error')
    expect(refused).not.toHaveBeenCalled()
  })
})

describe('AudioEngine (M9 music additions)', () => {
  it('duck lowers a channel under the others and restores it', () => {
    vi.useFakeTimers()
    const { e, media } = engine()
    e.unlock()
    const music = e.channel('music')
    music.setVolume(0.5)
    void music.play('t.mp3')
    music.duck(0.3, 200)
    vi.advanceTimersByTime(250)
    expect(media[0]!.volume).toBeCloseTo(0.15)
    music.duck(1, 0)
    expect(media[0]!.volume).toBeCloseTo(0.5)
    vi.useRealTimers()
  })

  it('fades out over the last part of a clip played with fadeOutAtEndMs', () => {
    vi.useFakeTimers()
    const { e, media } = engine()
    e.unlock()
    const music = e.channel('music')
    void music.play('t.mp3', { fadeOutAtEndMs: 3000 })
    const el = media[0]!
    el.duration = 30
    el.currentTime = 10
    el.fire('timeupdate')
    expect(el.volume).toBe(1)
    el.currentTime = 28
    el.fire('timeupdate')
    vi.advanceTimersByTime(2100)
    expect(el.volume).toBeLessThan(0.05)
    vi.useRealTimers()
  })

  it('suspend pauses every playing channel and resume continues; plays made in the background wait', async () => {
    const { e, media } = engine()
    e.unlock()
    const speech = e.channel('speech')
    void speech.play('line.mp3')
    e.setSuspended(true)
    expect(media[0]!.paused).toBeGreaterThan(0)
    expect(speech.suspended).toBe(true)
    const music = e.channel('music')
    const before = media[1]!.played.length
    void music.play('theme.mp3', { fadeInMs: 1000 })
    expect(media[1]!.played.length).toBe(before)
    e.setSuspended(false)
    expect(media[0]!.played.at(-1)).toBe('line.mp3')
    expect(media[1]!.played.at(-1)).toBe('theme.mp3')
    expect(music.suspended).toBe(false)
  })
})
