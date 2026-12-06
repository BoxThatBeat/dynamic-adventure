import { describe, expect, it } from 'vitest'
import { pcmToWav } from '../gemini/media'
import { defaultTts } from '../gemini/mock'
import { clipId, clipUnits, normaliseSpeech } from './clip'
import { parseWav, wavToMp3 } from './encode'

describe('voice clip encoding', () => {
  it('the mock voice is audible (not silence) and one beep per word', () => {
    const wav = defaultTts({ text: 'Well met, traveller of the road', voice: 'Puck' }).audio
    const { samples, sampleRate, channels } = parseWav(wav)
    expect(sampleRate).toBe(24000)
    expect(channels).toBe(1)
    expect(Math.max(...samples.slice(0, 4000))).toBeGreaterThan(1000)
    expect(samples.length / sampleRate).toBeCloseTo(6 * 0.16, 1)
    expect(defaultTts({ text: 'x', voice: 'Kore' }).audio.equals(defaultTts({ text: 'x', voice: 'Puck' }).audio)).toBe(false)
  })

  it('WAV becomes a much smaller MP3 with the right duration', () => {
    const wav = defaultTts({ text: 'one two three four five six seven eight', voice: 'Kore' }).audio
    const mp3 = wavToMp3(wav)
    expect(mp3.mimeType).toBe('audio/mpeg')
    // MPEG audio frame sync (0xFFE) at the start.
    expect(mp3.data[0]).toBe(0xff)
    expect((mp3.data[1]! & 0xe0) === 0xe0).toBe(true)
    expect(mp3.data.length).toBeLessThan(wav.length / 4)
    expect(mp3.durationMs).toBe(Math.round((parseWav(wav).samples.length / 24000) * 1000))
  })

  it('stereo is mixed down; odd chunks and streamed sizes are tolerated; junk is refused', () => {
    const stereo = Buffer.alloc(24000 * 4)
    const wav = pcmToWav(stereo, 24000, 2)
    expect(wavToMp3(wav).durationMs).toBe(1000)
    const streamed = Buffer.from(pcmToWav(Buffer.alloc(4800), 24000))
    streamed.writeUInt32LE(0xffffffff, 40)
    expect(parseWav(streamed).samples.length).toBe(2400)
    expect(() => parseWav(Buffer.from('not audio at all'))).toThrow(/WAV/)
  })

  it('clip ids: same words, voice and style → same id; anything else → a new one', () => {
    const a = clipId({ text: 'Hello  there', voice: 'Kore', style: 'gruff' })
    expect(clipId({ text: ' Hello there ', voice: 'Kore', style: 'Gruff' })).toBe(a)
    expect(clipId({ text: 'Hello there', voice: 'Puck', style: 'gruff' })).not.toBe(a)
    expect(clipId({ text: 'Hello there', voice: 'Kore', style: 'sly' })).not.toBe(a)
    expect(clipId({ text: 'Hello there!', voice: 'Kore', style: 'gruff' })).not.toBe(a)
    expect(clipId({ text: 'Hello there', voice: 'Kore', style: 'gruff' }, 'other-model')).not.toBe(a)
    expect(a).toMatch(/^[a-f0-9]{40}$/)
  })

  it('units: 1 per started 500 characters; text is normalised and capped', () => {
    expect(clipUnits('Hi.')).toBe(1)
    expect(clipUnits('a'.repeat(500))).toBe(1)
    expect(clipUnits('a'.repeat(501))).toBe(2)
    expect(normaliseSpeech(`a\n\n b ${'c'.repeat(5000)}`).length).toBe(4000)
  })
})
