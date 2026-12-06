import { z } from 'zod'

/**
 * Seeded, serialisable PRNG (sfc32, seeded with cyrb128). The whole generator state is four
 * uint32s kept in `adventure.rng`, so every roll is reproducible from stored state and only
 * the server (which owns the state) can roll.
 */
export const RngStateSchema = z.object({
  /** Seed the adventure was created with (informational; `state` is what advances). */
  seed: z.string().min(1).max(128),
  /** sfc32 state: four uint32 values. */
  state: z.array(z.int().min(0).max(0xffffffff)).length(4),
  /** Number of draws taken so far (for debugging and replay checks). */
  draws: z.int().min(0),
})
export type RngState = z.infer<typeof RngStateSchema>

function cyrb128(str: string): [number, number, number, number] {
  let h1 = 1779033703
  let h2 = 3144134277
  let h3 = 1013904242
  let h4 = 2773480762
  for (let i = 0; i < str.length; i++) {
    const k = str.charCodeAt(i)
    h1 = h2 ^ Math.imul(h1 ^ k, 597399067)
    h2 = h3 ^ Math.imul(h2 ^ k, 2869860233)
    h3 = h4 ^ Math.imul(h3 ^ k, 951274213)
    h4 = h1 ^ Math.imul(h4 ^ k, 2716044179)
  }
  h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067)
  h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233)
  h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213)
  h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179)
  h1 ^= h2 ^ h3 ^ h4
  h2 ^= h1
  h3 ^= h1
  h4 ^= h1
  return [h1 >>> 0, h2 >>> 0, h3 >>> 0, h4 >>> 0]
}

/** Mutable generator. Create from stored state, draw, then persist `toState()`. */
export class Rng {
  private s: [number, number, number, number]
  private drawCount: number
  readonly seed: string

  constructor(state: RngState) {
    const [a = 0, b = 0, c = 0, d = 0] = state.state
    this.s = [a >>> 0, b >>> 0, c >>> 0, d >>> 0]
    this.drawCount = state.draws
    this.seed = state.seed
  }

  /** Next uint32. */
  nextUint32(): number {
    let [a, b, c, d] = this.s
    const t = (((a + b) | 0) + d) | 0
    d = (d + 1) | 0
    a = b ^ (b >>> 9)
    b = (c + (c << 3)) | 0
    c = (c << 21) | (c >>> 11)
    c = (c + t) | 0
    this.s = [a >>> 0, b >>> 0, c >>> 0, d >>> 0]
    this.drawCount++
    return t >>> 0
  }

  /** Float in [0, 1). */
  next(): number {
    return this.nextUint32() / 4294967296
  }

  /** Integer in [min, max] inclusive (unbiased by rejection sampling). */
  int(min: number, max: number): number {
    const span = max - min + 1
    if (span <= 1) return min
    const limit = Math.floor(4294967296 / span) * span
    let x = this.nextUint32()
    while (x >= limit) x = this.nextUint32()
    return min + (x % span)
  }

  toState(): RngState {
    return { seed: this.seed, state: [...this.s], draws: this.drawCount }
  }
}

/** Fresh RNG state from a seed string. The server should pick the seed (e.g. random bytes). */
export function seedRng(seed: string): RngState {
  const rng = new Rng({ seed, state: cyrb128(seed), draws: 0 })
  // Warm up: early sfc32 outputs from similar seeds are correlated.
  for (let i = 0; i < 15; i++) rng.nextUint32()
  return { ...rng.toState(), draws: 0 }
}
