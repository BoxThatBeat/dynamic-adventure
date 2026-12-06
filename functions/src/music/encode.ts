import { MPEGDecoder } from 'mpg123-decoder'
import { MUSIC_OUTPUT } from '../config/models'
import { encodeMonoMp3, parseWav, type EncodedAudio } from '../tts/encode'

/**
 * Model audio → a small web MP3 for phones (M9). Lyria 3 Clip returns a 30 s stereo MP3; MockGemini
 * returns a WAV. Both are decoded to PCM, mixed to mono, capped at MUSIC_OUTPUT.maxSeconds and
 * re-encoded at MUSIC_OUTPUT.kbps (64 kbit/s mono ≈ 240 kB for 30 s) with the pure-JS LAME port
 * already used for voices. MP3 decoding uses `mpg123-decoder` (MIT, WebAssembly build of mpg123,
 * no native binary). If the model's MP3 cannot be decoded, or is already smaller than our
 * re-encode would be, the original file is stored unchanged: it plays everywhere anyway.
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
    console.warn('theme MP3 could not be decoded; storing it as is', err)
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

/** Rough duration of an MP3 we could not decode: size / bitrate is unknown, so assume the model's fixed 30 s. */
const UNDECODED_DURATION_MS = MUSIC_OUTPUT.maxSeconds * 1000

export async function encodeTheme(data: Buffer, mimeType: string, kbps: number = MUSIC_OUTPUT.kbps): Promise<EncodedAudio> {
  const mp3 = isMp3(data, mimeType)
  const pcm = mp3 ? await decodeMp3(data) : wavMono(data)
  if (!pcm) return { data, mimeType: 'audio/mpeg', durationMs: UNDECODED_DURATION_MS }
  const capped = pcm.mono.subarray(0, MUSIC_OUTPUT.maxSeconds * pcm.rate)
  const { mono, rate } = toMp3Rate(capped, pcm.rate)
  const encoded = encodeMonoMp3(mono, rate, kbps)
  if (mp3 && data.length <= encoded.data.length) return { data, mimeType: 'audio/mpeg', durationMs: encoded.durationMs }
  return encoded
}
