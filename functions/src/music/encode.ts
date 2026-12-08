import { MPEGDecoder } from 'mpg123-decoder'
import { MUSIC_OUTPUT } from '../config/models'
import { encodeMonoMp3, parseWav, type EncodedAudio } from '../tts/encode'

/**
 * Model audio → a ~3-second sting for phones (M14; M9 kept the whole clip). Lyria 3 Clip always
 * returns a 30 s stereo MP3 (no length control: see MUSIC_OUTPUT in config/models.ts); MockGemini
 * returns a WAV. Both are decoded to PCM, mixed to mono, then `trimSting` cuts MUSIC_OUTPUT.clipMs
 * from the first sound (skipping a silent lead-in), fades it in and out and peak-normalises it, and
 * it is encoded at MUSIC_OUTPUT.kbps with the pure-JS LAME port already used for voices. MP3
 * decoding uses `mpg123-decoder` (MIT, WebAssembly build of mpg123, no native binary). Audio that
 * cannot be decoded is refused (the theme fails): a long clip is never stored.
 */

/** Sample rates MPEG audio (and so lamejs) can encode. */
const MP3_RATES = [8000, 11025, 12000, 16000, 22050, 24000, 32000, 44100, 48000]

export function isMp3(data: Buffer, mimeType = ''): boolean {
  if (/mpeg|mp3/i.test(mimeType)) return true
  if (data.subarray(0, 3).toString('latin1') === 'ID3') return true
  return data.length > 1 && data[0] === 0xff && (data[1]! & 0xe0) === 0xe0
}

function floatToMono16(channels: Float32Array[], length: number): Int16Array {
  const out = new Int16Array(length)
  const n = Math.max(1, channels.length)
  for (let i = 0; i < length; i++) {
    let sum = 0
    for (const ch of channels) sum += ch[i] ?? 0
    out[i] = Math.max(-32768, Math.min(32767, Math.round((sum / n) * 32767)))
  }
  return out
}

/** Nearest-neighbour resample to a rate MP3 supports (only for unusual model output rates). */
function toMp3Rate(mono: Int16Array, rate: number): { mono: Int16Array; rate: number } {
  if (MP3_RATES.includes(rate)) return { mono, rate }
  const target = MP3_RATES.reduce((best, r) => (Math.abs(r - rate) < Math.abs(best - rate) ? r : best), 44100)
  const out = new Int16Array(Math.floor((mono.length * target) / rate))
  for (let i = 0; i < out.length; i++) out[i] = mono[Math.min(mono.length - 1, Math.floor((i * rate) / target))]!
  return { mono: out, rate: target }
}

async function decodeMp3(data: Buffer): Promise<{ mono: Int16Array; rate: number } | null> {
  const decoder = new MPEGDecoder()
  try {
    await decoder.ready
    const res = decoder.decode(new Uint8Array(data.buffer, data.byteOffset, data.length))
    if (!res.samplesDecoded || !res.sampleRate) return null
    return { mono: floatToMono16(res.channelData, res.samplesDecoded), rate: res.sampleRate }
  } catch (err) {
    console.warn('theme MP3 could not be decoded', err)
    return null
  } finally {
    decoder.free()
  }
}

function wavMono(data: Buffer): { mono: Int16Array; rate: number } {
  const { sampleRate, channels, samples } = parseWav(data)
  if (channels === 1) return { mono: samples, rate: sampleRate }
  const mono = new Int16Array(Math.floor(samples.length / channels))
  for (let i = 0; i < mono.length; i++) {
    let sum = 0
    for (let c = 0; c < channels; c++) sum += samples[i * channels + c]!
    mono[i] = Math.round(sum / channels)
  }
  return { mono, rate: sampleRate }
}

/** Analysis frame for finding the first sound (ms). */
const FRAME_MS = 20
/** A frame louder than this share of the loudest frame counts as sound. */
const ONSET_SHARE = 0.12
/** Peak level after normalising (of full scale), and the most it may be raised. */
const TARGET_PEAK = 0.9
const MAX_GAIN = 4

/**
 * Cut a sting: `clipMs` from the first frame with sound (one frame early, to keep the attack),
 * with a `fadeInMs` ramp and a `fadeOutMs` cosine fade to silence at the end, then raised (at most
 * MAX_GAIN×) or lowered so its peak sits at TARGET_PEAK. Pure; exported for tests.
 */
export function trimSting(mono: Int16Array, rate: number, opts: { clipMs: number; fadeInMs: number; fadeOutMs: number } = MUSIC_OUTPUT): Int16Array {
  const frame = Math.max(1, Math.round((rate * FRAME_MS) / 1000))
  const frames = Math.floor(mono.length / frame)
  const rms: number[] = []
  for (let f = 0; f < frames; f++) {
    let sum = 0
    for (let i = f * frame; i < (f + 1) * frame; i++) sum += mono[i]! * mono[i]!
    rms.push(Math.sqrt(sum / frame))
  }
  const loudest = Math.max(0, ...rms)
  const first = loudest > 0 ? rms.findIndex((r) => r >= loudest * ONSET_SHARE) : 0
  const start = Math.max(0, first - 1) * frame
  const length = Math.min(Math.round((rate * opts.clipMs) / 1000), mono.length - start)
  const out = new Float64Array(Math.max(0, length))
  for (let i = 0; i < out.length; i++) out[i] = mono[start + i]!
  const fadeIn = Math.min(out.length, Math.round((rate * opts.fadeInMs) / 1000))
  for (let i = 0; i < fadeIn; i++) out[i]! *= i / fadeIn
  const fadeOut = Math.min(out.length, Math.round((rate * opts.fadeOutMs) / 1000))
  for (let i = 0; i < fadeOut; i++) {
    const k = out.length - fadeOut + i
    out[k]! *= 0.5 * (1 + Math.cos((Math.PI * (i + 1)) / fadeOut))
  }
  let peak = 0
  for (const v of out) peak = Math.max(peak, Math.abs(v))
  const gain = peak > 0 ? Math.min(MAX_GAIN, (TARGET_PEAK * 32767) / peak) : 1
  const result = new Int16Array(out.length)
  for (let i = 0; i < out.length; i++) result[i] = Math.max(-32768, Math.min(32767, Math.round(out[i]! * gain)))
  return result
}

export async function encodeTheme(data: Buffer, mimeType: string, kbps: number = MUSIC_OUTPUT.kbps): Promise<EncodedAudio> {
  const pcm = isMp3(data, mimeType) ? await decodeMp3(data) : wavMono(data)
  if (!pcm || pcm.mono.length === 0) throw new Error('theme audio could not be decoded (a long clip is never stored)')
  const { mono, rate } = toMp3Rate(trimSting(pcm.mono, pcm.rate), pcm.rate)
  return encodeMonoMp3(mono, rate, kbps)
}
