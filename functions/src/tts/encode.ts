import { Mp3Encoder } from '@breezystack/lamejs'

/**
 * WAV (what the TTS model returns: 24 kHz mono 16-bit PCM) → MP3 for the web.
 *
 * MP3 plays in every current browser (including iOS Safari) and at 48 kbit/s mono a line is
 * about 6 kB per second instead of WAV's 48 kB. The encoder is @breezystack/lamejs, a pure-JS
 * LAME port (no native binary, so nothing to build on Cloud Functions; LGPL-3.0, used unmodified
 * as a dependency). Encoding a 10 s line takes well under a second.
 */

export const MP3_KBPS = 48

export interface PcmAudio {
  sampleRate: number
  channels: number
  /** Interleaved 16-bit samples. */
  samples: Int16Array
}

/** Read a PCM WAV (RIFF, 16-bit). Throws on anything else. */
export function parseWav(wav: Buffer): PcmAudio {
  if (wav.length < 12 || wav.toString('ascii', 0, 4) !== 'RIFF' || wav.toString('ascii', 8, 12) !== 'WAVE') throw new Error('not a WAV file')
  let offset = 12
  let fmt: { channels: number; sampleRate: number; bits: number; format: number } | null = null
  while (offset + 8 <= wav.length) {
    const id = wav.toString('ascii', offset, offset + 4)
    // The model may write 0xFFFFFFFF as the data size (streamed WAV): clamp to the buffer.
    const size = Math.min(wav.readUInt32LE(offset + 4), wav.length - offset - 8)
    const body = offset + 8
    if (id === 'fmt ') {
      fmt = { format: wav.readUInt16LE(body), channels: wav.readUInt16LE(body + 2), sampleRate: wav.readUInt32LE(body + 4), bits: wav.readUInt16LE(body + 14) }
    } else if (id === 'data') {
      if (!fmt) throw new Error('WAV data before fmt chunk')
      if (fmt.format !== 1 || fmt.bits !== 16) throw new Error(`unsupported WAV format ${fmt.format}/${fmt.bits}-bit`)
      const count = Math.floor(size / 2)
      const samples = new Int16Array(count)
      for (let i = 0; i < count; i++) samples[i] = wav.readInt16LE(body + i * 2)
      return { sampleRate: fmt.sampleRate, channels: fmt.channels, samples }
    }
    offset = body + size + (size % 2)
  }
  throw new Error('WAV has no data chunk')
}

export interface EncodedAudio {
  data: Buffer
  mimeType: 'audio/mpeg'
  durationMs: number
}

/** Encode a WAV as mono MP3 (stereo is mixed down). */
export function wavToMp3(wav: Buffer, kbps = MP3_KBPS): EncodedAudio {
  const { sampleRate, channels, samples } = parseWav(wav)
  let mono = samples
  if (channels > 1) {
    mono = new Int16Array(Math.floor(samples.length / channels))
    for (let i = 0; i < mono.length; i++) {
      let sum = 0
      for (let c = 0; c < channels; c++) sum += samples[i * channels + c]!
      mono[i] = Math.round(sum / channels)
    }
  }
  return encodeMonoMp3(mono, sampleRate, kbps)
}

/** Encode mono 16-bit PCM as MP3 (also used for character themes, music/encode.ts). */
export function encodeMonoMp3(mono: Int16Array, sampleRate: number, kbps = MP3_KBPS): EncodedAudio {
  const encoder = new Mp3Encoder(1, sampleRate, kbps)
  const chunks: Uint8Array[] = []
  const frame = 1152
  for (let i = 0; i < mono.length; i += frame) {
    const out = encoder.encodeBuffer(mono.subarray(i, i + frame))
    if (out.length) chunks.push(out)
  }
  const tail = encoder.flush()
  if (tail.length) chunks.push(tail)
  return {
    data: Buffer.concat(chunks.map((c) => Buffer.from(c.buffer, c.byteOffset, c.length))),
    mimeType: 'audio/mpeg',
    durationMs: Math.round((mono.length / sampleRate) * 1000),
  }
}
