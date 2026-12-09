/**
 * Provider-neutral Gemini interface. Game code depends on this, never on @google/genai
 * directly, so tests can swap in MockGemini (see ./index.ts for selection).
 */

export type Role = 'user' | 'model'

export interface FunctionCall {
  /** Present on some models; echo it back in the matching functionResponse. */
  id?: string
  name: string
  args: Record<string, unknown>
}

export type Part =
  | { text: string; thoughtSignature?: string }
  | { inlineData: { mimeType: string; /** base64 */ data: string } }
  | { functionCall: FunctionCall; thoughtSignature?: string }
  | { functionResponse: { id?: string; name: string; response: Record<string, unknown> } }

export interface Message {
  role: Role
  parts: Part[]
}

/** A tool the model may call. `parameters` is plain JSON Schema (e.g. `z.toJSONSchema(schema)`). */
export interface FunctionDeclaration {
  name: string
  description: string
  parameters: Record<string, unknown>
}

export type ThinkingLevel = 'low' | 'medium' | 'high'

export interface TextRequest {
  /** Defaults to MODELS.text. */
  model?: string
  system?: string
  messages: Message[]
  tools?: FunctionDeclaration[]
  /** auto (default): model chooses; any: must call a tool; none: text only. */
  toolMode?: 'auto' | 'any' | 'none'
  /** Restrict tool choice (only with toolMode 'any'). */
  allowedFunctionNames?: string[]
  temperature?: number
  /** Note: on thinking models, thought tokens count against this cap too. */
  maxOutputTokens?: number
  /**
   * Thinking level for models that think (Gemini 3+ `thinkingConfig.thinkingLevel`). Omit for the
   * per-model default in config/models.ts `THINKING_LEVELS` (none: the API default).
   */
  thinking?: ThinkingLevel
  /** Give up after this long (retries included); the call then fails with GeminiError. */
  timeoutMs?: number
  /** Ask for JSON output matching this JSON Schema. */
  responseJsonSchema?: Record<string, unknown>
  /** Free-form label for logs and for routing scripted mock responses. */
  tag?: string
}

export interface TextResponse {
  /** Concatenated non-thought text parts ('' if none). */
  text: string
  functionCalls: FunctionCall[]
  /**
   * The model turn exactly as returned (including thought signatures). Append it as
   * `{ role: 'model', parts: modelParts }` when continuing a multi-turn function-calling
   * exchange: Gemini 3+ models reject history whose function calls lost their signatures.
   */
  modelParts: Part[]
  finishReason?: string
  usage?: { inputTokens: number; outputTokens: number }
  /**
   * The model that answered (the real provider may fall back, see config/models.ts
   * TEXT_FALLBACKS). Continue a function-calling exchange with this model: thought signatures
   * belong to it.
   */
  model?: string
}

export interface ImageData {
  mimeType: string
  data: Buffer
}

export type AspectRatio = '1:1' | '2:3' | '3:2' | '3:4' | '4:3' | '9:16' | '16:9' | '21:9'

export interface ImageGenerateRequest {
  /** Defaults to MODELS.image. */
  model?: string
  prompt: string
  aspectRatio?: AspectRatio
  /** Clamped to MAX_IMAGE_SIZE (config/models.ts) by every provider; omit for the cap. */
  imageSize?: '1K' | '2K' | '4K'
  /** Optional style/character references. */
  referenceImages?: ImageData[]
  tag?: string
}

export interface ImageEditRequest {
  /** Defaults to MODELS.imageEdit. */
  model?: string
  /** What to change, e.g. "add a scorch mark on the left wall; keep everything else identical". */
  prompt: string
  image: ImageData
  referenceImages?: ImageData[]
  aspectRatio?: AspectRatio
  /** Clamped to MAX_IMAGE_SIZE (config/models.ts); omit for the cap. */
  imageSize?: '1K' | '2K' | '4K'
  tag?: string
}

export interface ImageResponse {
  image: ImageData
  /** Any text the model returned alongside the image. */
  text?: string
}

export interface TtsRequest {
  /** Defaults to MODELS.tts. */
  model?: string
  text: string
  /** Prebuilt voice name, defaults to DEFAULT_TTS_VOICE. */
  voice?: string
  /** Natural-language delivery hint, e.g. "gruff and suspicious". */
  style?: string
  tag?: string
}

export interface TtsResponse {
  /** Always a complete WAV file (RIFF header included). */
  audio: Buffer
  mimeType: 'audio/wav'
  sampleRate: number
}

export interface MusicRequest {
  /** Defaults to MODELS.music. */
  model?: string
  /**
   * Full text prompt. Lyria 3 Clip takes only a prompt (no seed, duration, negative prompt or
   * vocals switch in the API, docs 2026-12-06): "instrumental only, no vocals" goes in the text.
   */
  prompt: string
  tag?: string
}

export interface MusicResponse {
  /** Encoded audio as returned (Lyria 3 Clip: MP3, 30 s, stereo; MockGemini: WAV). */
  audio: Buffer
  mimeType: string
  /** Any text the model returned (Lyria returns lyrics / song structure). */
  text?: string
}

/** M18: the free metadata call used to check a player's own key (never a generation call). */
export interface ListModelsRequest {
  /** Give up after this long. */
  timeoutMs?: number
}

export interface ListModelsResponse {
  /** Model names on the first page (at most a handful). */
  models: string[]
}

export interface GeminiProvider {
  readonly kind: 'real' | 'mock'
  generateText(request: TextRequest): Promise<TextResponse>
  generateImage(request: ImageGenerateRequest): Promise<ImageResponse>
  editImage(request: ImageEditRequest): Promise<ImageResponse>
  textToSpeech(request: TtsRequest): Promise<TtsResponse>
  /** A short instrumental clip (character themes, M9). */
  generateMusic(request: MusicRequest): Promise<MusicResponse>
  /** M18: list models (free, no tokens): proves an API key works without spending anything. */
  listModels(request?: ListModelsRequest): Promise<ListModelsResponse>
}

export class GeminiError extends Error {
  constructor(
    message: string,
    readonly code: 'no_output' | 'blocked' | 'api_error',
    override readonly cause?: unknown,
    /** Overload, rate limit or timeout: another model may still answer. */
    readonly transient = false,
  ) {
    super(message)
    this.name = 'GeminiError'
  }
}
