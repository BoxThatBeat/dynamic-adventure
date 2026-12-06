import { pcmToWav, sha256 } from './media'
import { mockBackground, mockChromaSubject, mockEdit, requestedKey } from './mockArt'
import type {
  FunctionCall,
  GeminiProvider,
  ImageEditRequest,
  ImageGenerateRequest,
  ImageResponse,
  Part,
  TextRequest,
  TextResponse,
  TtsRequest,
  TtsResponse,
} from './types'

/**
 * Deterministic, scriptable stand-in for the Gemini API. Never touches the network.
 *
 * Scripting (per kind: text | image | edit | tts):
 *   - `queueText(r1, r2…)` — FIFO; each entry answers one call. An entry may be a response
 *     (partial is fine for text), a function `(req, n) => response`, or an Error to throw.
 *   - `setTextHandler(fn)` — answers every call once the queue is empty.
 *   - Otherwise built-in deterministic defaults are used (see below).
 * Every request is recorded in `calls.<kind>` for assertions. `reset()` clears everything.
 * Default images are real-size placeholder art (mockArt.ts): backgrounds, or a figure on a flat
 * chroma colour when the prompt asks for one; edits add a visible mark to the source.
 */
export type MockTextReply = Partial<TextResponse>
type Entry<Req, Res> = Res | Error | ((req: Req, callIndex: number) => Res | Promise<Res>)

interface Kinds {
  text: { req: TextRequest; res: MockTextReply }
  image: { req: ImageGenerateRequest; res: ImageResponse }
  edit: { req: ImageEditRequest; res: ImageResponse }
  tts: { req: TtsRequest; res: TtsResponse }
}
type Kind = keyof Kinds

export class MockGemini implements GeminiProvider {
  readonly kind = 'mock' as const

  readonly calls: { [K in Kind]: Kinds[K]['req'][] } = { text: [], image: [], edit: [], tts: [] }
  private queues: { [K in Kind]: Entry<Kinds[K]['req'], Kinds[K]['res']>[] } = {
    text: [],
    image: [],
    edit: [],
    tts: [],
  }
  private handlers: { [K in Kind]?: (req: Kinds[K]['req'], n: number) => Kinds[K]['res'] | Promise<Kinds[K]['res']> } =
    {}

  // ---- helpers for building scripted replies -------------------------------------------
  /** A text reply consisting of tool calls (and optional text). */
  static toolCalls(calls: Array<{ name: string; args?: Record<string, unknown> }>, text = ''): MockTextReply {
    return {
      text,
      functionCalls: calls.map((c, i) => ({ id: `mock-call-${i}`, name: c.name, args: c.args ?? {} })),
    }
  }

  static textReply(text: string): MockTextReply {
    return { text, functionCalls: [] }
  }

  // ---- scripting ------------------------------------------------------------------------
  queueText(...entries: Entry<TextRequest, MockTextReply>[]): this {
    this.queues.text.push(...entries)
    return this
  }
  queueImage(...entries: Entry<ImageGenerateRequest, ImageResponse>[]): this {
    this.queues.image.push(...entries)
    return this
  }
  queueEdit(...entries: Entry<ImageEditRequest, ImageResponse>[]): this {
    this.queues.edit.push(...entries)
    return this
  }
  queueTts(...entries: Entry<TtsRequest, TtsResponse>[]): this {
    this.queues.tts.push(...entries)
    return this
  }
  setTextHandler(fn: (req: TextRequest, n: number) => MockTextReply | Promise<MockTextReply>): this {
    this.handlers.text = fn
    return this
  }
  setImageHandler(fn: (req: ImageGenerateRequest, n: number) => ImageResponse | Promise<ImageResponse>): this {
    this.handlers.image = fn
    return this
  }
  setEditHandler(fn: (req: ImageEditRequest, n: number) => ImageResponse | Promise<ImageResponse>): this {
    this.handlers.edit = fn
    return this
  }
  setTtsHandler(fn: (req: TtsRequest, n: number) => TtsResponse | Promise<TtsResponse>): this {
    this.handlers.tts = fn
    return this
  }
  /** Entries still waiting in the queues (assert 0 at the end of a scripted test). */
  pending(): Record<Kind, number> {
    return {
      text: this.queues.text.length,
      image: this.queues.image.length,
      edit: this.queues.edit.length,
      tts: this.queues.tts.length,
    }
  }
  reset(): this {
    for (const k of Object.keys(this.calls) as Kind[]) {
      this.calls[k].length = 0
      this.queues[k].length = 0
    }
    this.handlers = {}
    return this
  }

  // ---- GeminiProvider -------------------------------------------------------------------
  async generateText(request: TextRequest): Promise<TextResponse> {
    const reply = await this.dispatch('text', request, defaultText)
    return normaliseText(reply)
  }
  generateImage(request: ImageGenerateRequest): Promise<ImageResponse> {
    return this.dispatch('image', request, defaultImage)
  }
  editImage(request: ImageEditRequest): Promise<ImageResponse> {
    return this.dispatch('edit', request, defaultEdit)
  }
  textToSpeech(request: TtsRequest): Promise<TtsResponse> {
    return this.dispatch('tts', request, defaultTts)
  }

  private async dispatch<K extends Kind>(
    kind: K,
    req: Kinds[K]['req'],
    fallback: (req: Kinds[K]['req']) => Kinds[K]['res'] | Promise<Kinds[K]['res']>,
  ): Promise<Kinds[K]['res']> {
    const list = this.calls[kind] as Kinds[K]['req'][]
    const n = list.length
    list.push(req)
    const queue = this.queues[kind] as Entry<Kinds[K]['req'], Kinds[K]['res']>[]
    if (queue.length > 0) {
      const entry = queue.shift()!
      if (entry instanceof Error) throw entry
      if (typeof entry === 'function') return entry(req, n)
      return entry
    }
    const handler = this.handlers[kind] as
      | ((req: Kinds[K]['req'], n: number) => Kinds[K]['res'] | Promise<Kinds[K]['res']>)
      | undefined
    if (handler) return handler(req, n)
    return fallback(req)
  }
}

function normaliseText(reply: MockTextReply): TextResponse {
  const text = reply.text ?? ''
  const functionCalls: FunctionCall[] = reply.functionCalls ?? []
  const modelParts: Part[] = reply.modelParts ?? [
    ...(text ? [{ text }] : []),
    ...functionCalls.map((functionCall) => ({ functionCall, thoughtSignature: 'mock-signature' })),
  ]
  return {
    text,
    functionCalls,
    modelParts,
    finishReason: reply.finishReason ?? 'STOP',
    usage: reply.usage ?? { inputTokens: 0, outputTokens: 0 },
  }
}

function lastUserText(req: TextRequest): string {
  for (let i = req.messages.length - 1; i >= 0; i--) {
    const m = req.messages[i]
    if (m?.role !== 'user') continue
    for (const p of m.parts) if ('text' in p) return p.text
  }
  return ''
}

/** Default: no tool calls, echoes the last user text. */
function defaultText(req: TextRequest): MockTextReply {
  return { text: `[mock] ${lastUserText(req)}`.trim(), functionCalls: [] }
}

/**
 * Default image: deterministic art at the real 1K size for the aspect ratio (see mockArt.ts).
 * A prompt asking for a flat #FF00FF / #00FF00 background gets a figure (or item) on that key
 * colour, so chroma keying runs exactly as with the real model.
 */
function defaultImage(req: ImageGenerateRequest): ImageResponse {
  const hash = sha256('image', req.prompt)
  const key = requestedKey(req.prompt)
  const data = key ? mockChromaSubject(req.prompt, req.aspectRatio, key) : mockBackground(req.prompt, req.aspectRatio)
  return { image: { mimeType: 'image/png', data }, text: `mock:${hash.slice(0, 12)}` }
}

/** Default edit: the source image with a visible mark (scorch on backgrounds, slash on sprites). */
async function defaultEdit(req: ImageEditRequest): Promise<ImageResponse> {
  const hash = sha256('edit', req.prompt, req.image.data)
  return { image: { mimeType: 'image/png', data: await mockEdit(req.prompt, req.image) }, text: `mock:${hash.slice(0, 12)}` }
}

/**
 * Default: an audible 24 kHz mono WAV, so the voice path can be heard in the emulator: one soft
 * "syllable" beep per word (at most 14), pitched by the voice name, with short gaps.
 */
export function defaultTts(req: TtsRequest): TtsResponse {
  const sampleRate = 24000
  const words = Math.min(14, Math.max(1, req.text.trim().split(/\s+/).filter(Boolean).length))
  const base = 180 + (parseInt(sha256('voice', req.voice ?? 'default').slice(0, 4), 16) % 260)
  const beep = Math.round(0.11 * sampleRate)
  const gap = Math.round(0.05 * sampleRate)
  const pcm = Buffer.alloc((beep + gap) * words * 2)
  for (let w = 0; w < words; w++) {
    const freq = base * (1 + 0.12 * Math.sin(w * 1.7))
    for (let i = 0; i < beep; i++) {
      const envelope = Math.sin((Math.PI * i) / beep)
      const sample = Math.round(Math.sin((2 * Math.PI * freq * i) / sampleRate) * envelope * 6000)
      pcm.writeInt16LE(sample, ((beep + gap) * w + i) * 2)
    }
  }
  return { audio: pcmToWav(pcm, sampleRate), mimeType: 'audio/wav', sampleRate }
}
