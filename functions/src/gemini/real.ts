import {
  FunctionCallingConfigMode,
  GoogleGenAI,
  Modality,
  ThinkingLevel as GenAIThinkingLevel,
  type Content,
  type GenerateContentParameters,
  type GenerateContentResponse,
  type Part as GenAIPart,
} from '@google/genai'
import { DEFAULT_TTS_VOICE, GEMINI_API_VERSION, MODELS, PRIMARY_TEXT_COOLDOWN_MS, PRIMARY_TEXT_PATIENCE_MS, TEXT_FALLBACKS, THINKING_LEVELS, capImageSize } from '../config/models'
import { redact } from '../byok/problems'
import { pcmToWav } from './media'
import {
  GeminiError,
  type GeminiProvider,
  type ImageData,
  type ImageEditRequest,
  type ImageGenerateRequest,
  type ImageResponse,
  type ListModelsRequest,
  type ListModelsResponse,
  type Message,
  type MusicRequest,
  type MusicResponse,
  type Part,
  type TextRequest,
  type TextResponse,
  type ThinkingLevel,
  type TtsRequest,
  type TtsResponse,
} from './types'

/** The subset of an Interactions API result we read (SDK 3.7 `GoogleGenAIInteraction`, snake_case fields). */
export interface InteractionLike {
  output_audio?: { data?: string; mime_type?: string } | undefined
  output_text?: string | undefined
  steps?: Array<{ type?: string; content?: Array<{ type?: string; data?: string; mime_type?: string; text?: string }> }> | undefined
}

/** The part of the SDK client we use; injectable so the mapping is unit-testable offline. */
export interface GenAIClientLike {
  models: {
    generateContent(params: GenerateContentParameters): Promise<GenerateContentResponse>
    /** M18: the free list-models call (first page only) that checks a player's own key. */
    list?(params: { config?: { pageSize?: number; abortSignal?: AbortSignal } }): Promise<{ page?: Array<{ name?: string }> }>
  }
  /** Interactions API (music: Lyria is served only there, docs 2026-12-06). */
  interactions?: { create(params: { model: string; input: string }): Promise<InteractionLike> }
}

const THINKING_LEVEL: Record<ThinkingLevel, GenAIThinkingLevel> = {
  low: GenAIThinkingLevel.LOW,
  medium: GenAIThinkingLevel.MEDIUM,
  high: GenAIThinkingLevel.HIGH,
}

const TOOL_MODE: Record<NonNullable<TextRequest['toolMode']>, FunctionCallingConfigMode> = {
  auto: FunctionCallingConfigMode.AUTO,
  any: FunctionCallingConfigMode.ANY,
  none: FunctionCallingConfigMode.NONE,
}

/**
 * Real provider on the official Google Gen AI SDK (@google/genai), via the stateless
 * `models.generateContent` API. (The docs' newer examples use `ai.interactions.create`, which
 * stores server-side state by default; generateContent remains in the SDK and fits our
 * stateless, code-owned turn pipeline. Only this file would change if we switched.)
 */
export class RealGemini implements GeminiProvider {
  readonly kind = 'real' as const
  private readonly client: GenAIClientLike
  private readonly sleep: (ms: number) => Promise<void>
  private readonly now: () => number
  /** Primary text model → time until which calls go straight to its fallback (per instance). */
  private readonly primaryDownUntil = new Map<string, number>()
  /** M18: the key this instance calls with, scrubbed from every log line and error message it makes. */
  private readonly secrets: string[]

  constructor(options: ({ apiKey: string } | { client: GenAIClientLike }) & { sleep?: (ms: number) => Promise<void>; now?: () => number }) {
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)))
    this.now = options.now ?? Date.now
    this.secrets = 'apiKey' in options && options.apiKey ? [options.apiKey] : []
    if ('client' in options) {
      this.client = options.client
    } else {
      if (!options.apiKey) throw new GeminiError('GEMINI_API_KEY is empty', 'api_error')
      // v1beta explicitly: the SDK defaults to v1, which has no speechConfig / speechMetadata
      // (TTS fails with "Unknown name") and no Interactions API (404). See GEMINI_API_VERSION.
      const ai = new GoogleGenAI({ apiKey: options.apiKey, apiVersion: GEMINI_API_VERSION })
      this.client = {
        models: {
          generateContent: (params) => ai.models.generateContent(params),
          list: async (params) => {
            const pager = await ai.models.list(params)
            return { page: pager.page.map((m) => ({ ...(m.name && { name: m.name }) })) }
          },
        },
        interactions: { create: async (params) => (await ai.interactions.create({ model: params.model, input: params.input })) as InteractionLike },
      }
    }
  }

  /**
   * Text call on `req.model` (default MODELS.text). If that model has a fallback
   * (TEXT_FALLBACKS) and the conversation has no model turn yet, the primary gets
   * PRIMARY_TEXT_PATIENCE_MS; on overload, rate limit or timeout the fallback answers in the time
   * left. `model` in the response says who answered, so a function-calling exchange stays on it.
   */
  async generateText(req: TextRequest): Promise<TextResponse> {
    const model = req.model ?? MODELS.text
    const fallback = TEXT_FALLBACKS[model]
    if (!fallback || req.messages.some((m) => m.role === 'model')) return this.textOn(model, req, req.timeoutMs)
    // The primary failed recently on this instance: do not make every call wait for it again.
    if ((this.primaryDownUntil.get(model) ?? 0) > this.now()) return this.textOn(fallback, req, req.timeoutMs)
    const started = this.now()
    try {
      return await this.textOn(model, req, Math.min(req.timeoutMs ?? Infinity, PRIMARY_TEXT_PATIENCE_MS))
    } catch (err) {
      const left = req.timeoutMs === undefined ? undefined : req.timeoutMs - (this.now() - started)
      if (!(err instanceof GeminiError) || !err.transient || (left !== undefined && left < 3000)) throw err
      this.primaryDownUntil.set(model, this.now() + PRIMARY_TEXT_COOLDOWN_MS)
      console.warn(`Gemini ${model} unavailable (${this.scrub(err.message).slice(0, 160)}); answering with ${fallback} for the next ${PRIMARY_TEXT_COOLDOWN_MS / 1000} s`)
      return this.textOn(fallback, req, left)
    }
  }

  private async textOn(model: string, req: TextRequest, timeoutMs: number | undefined): Promise<TextResponse> {
    const hasTools = (req.tools?.length ?? 0) > 0
    const thinking = req.thinking ?? THINKING_LEVELS[model]
    const res = await this.call({
      model,
      contents: req.messages.map(toContent),
      config: {
        ...(req.system !== undefined && { systemInstruction: req.system }),
        ...(req.temperature !== undefined && { temperature: req.temperature }),
        ...(req.maxOutputTokens !== undefined && { maxOutputTokens: req.maxOutputTokens }),
        ...(thinking && { thinkingConfig: { thinkingLevel: THINKING_LEVEL[thinking] } }),
        ...(timeoutMs !== undefined && Number.isFinite(timeoutMs) && { abortSignal: AbortSignal.timeout(Math.max(1, Math.round(timeoutMs))) }),
        ...(hasTools && {
          tools: [
            {
              functionDeclarations: req.tools!.map((t) => ({
                name: t.name,
                description: t.description,
                parametersJsonSchema: t.parameters,
              })),
            },
          ],
          toolConfig: {
            functionCallingConfig: {
              mode: TOOL_MODE[req.toolMode ?? 'auto'],
              ...(req.allowedFunctionNames && { allowedFunctionNames: req.allowedFunctionNames }),
            },
          },
        }),
        ...(req.responseJsonSchema && {
          responseMimeType: 'application/json',
          responseJsonSchema: req.responseJsonSchema,
        }),
      },
    })

    const candidate = res.candidates?.[0]
    const rawParts = candidate?.content?.parts ?? []
    if (!candidate || (rawParts.length === 0 && res.promptFeedback?.blockReason)) {
      throw new GeminiError(`Text generation blocked: ${res.promptFeedback?.blockReason ?? 'no candidate'}`, 'blocked')
    }
    const modelParts = rawParts.flatMap(fromGenAIPart)
    return {
      text: rawParts
        .filter((p) => typeof p.text === 'string' && !p.thought)
        .map((p) => p.text)
        .join(''),
      functionCalls: modelParts.flatMap((p) => ('functionCall' in p ? [p.functionCall] : [])),
      modelParts,
      ...(candidate.finishReason && { finishReason: candidate.finishReason }),
      usage: {
        inputTokens: res.usageMetadata?.promptTokenCount ?? 0,
        outputTokens: res.usageMetadata?.candidatesTokenCount ?? 0,
      },
      model,
    }
  }

  generateImage(req: ImageGenerateRequest): Promise<ImageResponse> {
    return this.image(req.model ?? MODELS.image, req.prompt, req.referenceImages ?? [], req.aspectRatio, req.imageSize)
  }

  editImage(req: ImageEditRequest): Promise<ImageResponse> {
    return this.image(req.model ?? MODELS.imageEdit, req.prompt, [req.image, ...(req.referenceImages ?? [])], req.aspectRatio, req.imageSize)
  }

  async textToSpeech(req: TtsRequest): Promise<TtsResponse> {
    // The docs (speech-generation, 2026-12) read `text` verbatim; delivery goes in speechMetadata.style.
    const res = await this.call({
      model: req.model ?? MODELS.tts,
      contents: [{ role: 'user', parts: [{ text: req.text, ...(req.style && { speechMetadata: { style: req.style } }) }] }],
      config: {
        responseModalities: [Modality.AUDIO],
        speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: req.voice ?? DEFAULT_TTS_VOICE } } },
      },
    })
    const inline = res.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data)?.inlineData
    if (!inline?.data) throw new GeminiError('TTS returned no audio', 'no_output')
    const bytes = Buffer.from(inline.data, 'base64')
    const mime = (inline.mimeType ?? '').toLowerCase()
    if (mime.includes('wav') || bytes.subarray(0, 4).toString('ascii') === 'RIFF') {
      return { audio: bytes, mimeType: 'audio/wav', sampleRate: bytes.length >= 28 ? bytes.readUInt32LE(24) : 24000 }
    }
    // Raw 16-bit PCM, e.g. "audio/L16;codec=pcm;rate=24000".
    const sampleRate = Number(/rate=(\d+)/.exec(mime)?.[1] ?? 24000)
    return { audio: pcmToWav(bytes, sampleRate), mimeType: 'audio/wav', sampleRate }
  }

  /**
   * Character theme (M9). Lyria 3 Clip is called through the Interactions API exactly as the
   * music-generation guide shows (checked 2026-12-06; see config/models.ts):
   *   client.interactions.create({ model: 'lyria-3-clip-preview', input: '<prompt>' })
   * → `output_audio.data` (base64 MP3, always 30 s). The API has no seed / duration /
   * instrumental switch, so those live in the prompt. Live (2026-12-06, v1beta): a real clip
   * came back through this mapping (MP3, 28.6 s, 11 s to generate).
   */
  async generateMusic(req: MusicRequest): Promise<MusicResponse> {
    const interactions = this.client.interactions
    if (!interactions) throw new GeminiError('This client has no Interactions API (needed for music)', 'api_error')
    let res: InteractionLike
    try {
      res = await interactions.create({ model: req.model ?? MODELS.music, input: req.prompt })
    } catch (err) {
      throw new GeminiError(`Music generation failed: ${this.scrub(err instanceof Error ? err.message : String(err))}`, 'api_error', err)
    }
    let audio = res.output_audio?.data ? res.output_audio : undefined
    const texts: string[] = []
    for (const step of res.steps ?? []) {
      if (step.type !== 'model_output') continue
      for (const block of step.content ?? []) {
        if (block.type === 'audio' && block.data) audio ??= { data: block.data, ...(block.mime_type && { mime_type: block.mime_type }) }
        else if (block.type === 'text' && block.text) texts.push(block.text)
      }
    }
    if (!audio?.data) throw new GeminiError('Music model returned no audio', 'no_output')
    const text = res.output_text ?? texts.join('\n')
    return { audio: Buffer.from(audio.data, 'base64'), mimeType: audio.mime_type ?? 'audio/mpeg', ...(text && { text }) }
  }

  private async image(
    model: string,
    prompt: string,
    images: ImageData[],
    aspectRatio?: string,
    requestedSize?: string,
  ): Promise<ImageResponse> {
    // Always explicit and never above the HD cap (the API default is 1K today, but don't rely on it).
    const imageSize = capImageSize(requestedSize)
    const res = await this.call({
      model,
      contents: [
        {
          role: 'user',
          parts: [
            { text: prompt },
            ...images.map((img) => ({ inlineData: { mimeType: img.mimeType, data: img.data.toString('base64') } })),
          ],
        },
      ],
      config: {
        responseModalities: [Modality.IMAGE],
        imageConfig: { ...(aspectRatio && { aspectRatio }), imageSize },
      },
    })
    const parts = res.candidates?.[0]?.content?.parts ?? []
    const inline = parts.find((p) => p.inlineData?.data && p.inlineData.mimeType?.startsWith('image/'))?.inlineData
    const text = parts
      .filter((p) => p.text && !p.thought)
      .map((p) => p.text)
      .join('')
    if (!inline?.data) {
      const reason = res.promptFeedback?.blockReason ?? res.candidates?.[0]?.finishReason ?? 'unknown'
      throw new GeminiError(`Image model returned no image (${reason}). ${text}`.trim(), 'no_output')
    }
    return {
      image: { mimeType: inline.mimeType ?? 'image/png', data: Buffer.from(inline.data, 'base64') },
      ...(text && { text }),
    }
  }

  private async call(params: GenerateContentParameters): Promise<GenerateContentResponse> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.client.models.generateContent(params)
      } catch (err) {
        if (err instanceof GeminiError) throw err
        const signal = params.config?.abortSignal
        if (signal?.aborted) throw new GeminiError(`Gemini ${params.model} call timed out`, 'api_error', err, true)
        const delay = RETRY_DELAYS_MS[attempt]
        if (delay !== undefined && isTransient(err)) {
          console.warn(`Gemini ${params.model} transient error, retrying in ${delay} ms:`, this.scrub(err instanceof Error ? err.message : String(err)).slice(0, 200))
          await this.sleep(delay)
          continue
        }
        throw new GeminiError(`Gemini API call failed: ${this.scrub(err instanceof Error ? err.message : String(err))}`, 'api_error', err, isTransient(err) || isQuota(err))
      }
    }
  }

  /**
   * M18: the free metadata call that checks a key (first page of the model list, no tokens, no
   * retries: the caller tells "invalid key" from "network trouble" with byok/problems.ts).
   */
  async listModels(req: ListModelsRequest = {}): Promise<ListModelsResponse> {
    const list = this.client.models.list
    if (!list) throw new GeminiError('This client cannot list models', 'api_error')
    try {
      const res = await list({ config: { pageSize: 5, ...(req.timeoutMs !== undefined && { abortSignal: AbortSignal.timeout(Math.max(1, Math.round(req.timeoutMs))) }) } })
      return { models: (res.page ?? []).flatMap((m) => (m.name ? [m.name] : [])) }
    } catch (err) {
      throw new GeminiError(`Listing models failed: ${this.scrub(err instanceof Error ? err.message : String(err))}`, 'api_error', err)
    }
  }

  private scrub(text: string): string {
    return redact(text, this.secrets)
  }
}

/**
 * Backoff for transient API errors (429/500/503/504). Seen live on 2026-12-06: gemini-3.8-flash
 * answered 503 "This model is currently experiencing high demand ... try again later" within
 * 3 s, and the next try worked. Short and bounded, so a turn stays inside its timeout.
 */
export const RETRY_DELAYS_MS = [1500, 4000] as const

/** A rate-limit / quota refusal (not worth retrying the same model, but another model may answer). */
function isQuota(err: unknown): boolean {
  const status = (err as { status?: unknown } | null)?.status
  return status === 429 || /RESOURCE_EXHAUSTED/.test(err instanceof Error ? err.message : String(err))
}

function isTransient(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err)
  // A spent daily quota (e.g. "limit: 0 ... per day on Free Tier", retryDelay "23708s") will not
  // clear in seconds: fail at once instead of making the player wait for the retries.
  const retryAfterS = Number(/"retryDelay"\s*:\s*"(\d+)/.exec(message)?.[1] ?? 0)
  if (/per day|PerDay|limit: 0\b/i.test(message) || retryAfterS > 10) return false
  const status = (err as { status?: unknown } | null)?.status
  if (typeof status === 'number') return status === 429 || status === 500 || status === 503 || status === 504
  return /\b(429|500|503|504)\b|UNAVAILABLE|RESOURCE_EXHAUSTED|high demand/i.test(message)
}

function toContent(message: Message): Content {
  return { role: message.role, parts: message.parts.map(toGenAIPart) }
}

function toGenAIPart(part: Part): GenAIPart {
  if ('text' in part) return { text: part.text, ...(part.thoughtSignature && { thoughtSignature: part.thoughtSignature }) }
  if ('inlineData' in part) return { inlineData: part.inlineData }
  if ('functionCall' in part) {
    return {
      functionCall: { ...(part.functionCall.id && { id: part.functionCall.id }), name: part.functionCall.name, args: part.functionCall.args },
      ...(part.thoughtSignature && { thoughtSignature: part.thoughtSignature }),
    }
  }
  return { functionResponse: part.functionResponse }
}

function fromGenAIPart(p: GenAIPart): Part[] {
  if (p.functionCall?.name) {
    return [
      {
        functionCall: {
          ...(p.functionCall.id && { id: p.functionCall.id }),
          name: p.functionCall.name,
          args: (p.functionCall.args ?? {}) as Record<string, unknown>,
        },
        ...(p.thoughtSignature && { thoughtSignature: p.thoughtSignature }),
      },
    ]
  }
  if (typeof p.text === 'string' && !p.thought) {
    return [{ text: p.text, ...(p.thoughtSignature && { thoughtSignature: p.thoughtSignature }) }]
  }
  if (p.inlineData?.data) return [{ inlineData: { mimeType: p.inlineData.mimeType ?? '', data: p.inlineData.data } }]
  return []
}
