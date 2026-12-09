import type {
  GeminiProvider,
  ImageEditRequest,
  ImageGenerateRequest,
  ImageResponse,
  ListModelsRequest,
  ListModelsResponse,
  MusicRequest,
  MusicResponse,
  TextRequest,
  TextResponse,
  TtsRequest,
  TtsResponse,
} from './types'

/**
 * What the mock provider does for a given API key (M18), so the whole bring-your-own-key flow can
 * be exercised in tests and the emulator without Google. The shared MockGemini answers as usual,
 * except for keys containing one of these (case-insensitive) markers:
 *
 *   invalid   every call, the key check included, fails like Google's 400 API_KEY_INVALID
 *   netfail   every call fails like a network error ("fetch failed")
 *   revoked   the key check passes, every later call fails like API_KEY_INVALID (deleted after adding)
 *   freetier  text and voice work; pictures and music fail like a free-tier key (429, limit: 0)
 *   nobilling text and voice work; pictures and music fail with a billing error (400)
 *   overquota text fails like a spent daily quota (429, limit: 20 per day)
 *
 * The simulated error messages deliberately contain the key (as `?key=…`), so the tests also
 * prove that every error is scrubbed before it is logged, stored or returned.
 */
export class MockApiError extends Error {
  override readonly name = 'ApiError'
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}

const body = (code: number, status: string, message: string, extra = '') =>
  `got status: ${code}. {"error":{"code":${code},"message":"${message}","status":"${status}"${extra}}}`

function invalidKey(key: string): MockApiError {
  return new MockApiError(
    400,
    `${body(400, 'INVALID_ARGUMENT', 'API key not valid. Please pass a valid API key.', ',"details":[{"@type":"type.googleapis.com/google.rpc.ErrorInfo","reason":"API_KEY_INVALID","domain":"googleapis.com"}]')} (request https://generativelanguage.googleapis.com/v1beta/models?key=${key})`,
  )
}

const zeroLimit = (key: string) =>
  new MockApiError(429, `${body(429, 'RESOURCE_EXHAUSTED', 'You exceeded your current quota. Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 0, model: mock-image')} key=${key}`)
const noBilling = (key: string) =>
  new MockApiError(400, `${body(400, 'FAILED_PRECONDITION', 'This model requires billing to be enabled on the project.')} x-goog-api-key: ${key}`)
const dailyQuota = (key: string) =>
  new MockApiError(429, `${body(429, 'RESOURCE_EXHAUSTED', 'Quota exceeded for metric: generate_content_requests_per_day, limit: 20 per day')} key=${key}`)
const network = (key: string) => Object.assign(new TypeError(`fetch failed (connect ETIMEDOUT for key ${key})`), { cause: { code: 'ETIMEDOUT' } })

type Behaviour = 'invalid' | 'netfail' | 'revoked' | 'freetier' | 'nobilling' | 'overquota' | null

export function mockKeyBehaviour(apiKey: string): Behaviour {
  const k = apiKey.toLowerCase()
  for (const b of ['invalid', 'netfail', 'revoked', 'freetier', 'nobilling', 'overquota'] as const) if (k.includes(b)) return b
  return null
}

export class MockKeyView implements GeminiProvider {
  readonly kind = 'mock' as const
  private readonly behaviour: Behaviour

  constructor(
    private readonly inner: GeminiProvider,
    private readonly apiKey: string,
  ) {
    this.behaviour = mockKeyBehaviour(apiKey)
  }

  private refuse(kind: 'list' | 'text' | 'tts' | 'media'): void {
    const k = this.apiKey
    switch (this.behaviour) {
      case 'invalid':
        throw invalidKey(k)
      case 'netfail':
        throw network(k)
      case 'revoked':
        if (kind !== 'list') throw invalidKey(k)
        return
      case 'freetier':
        if (kind === 'media') throw zeroLimit(k)
        return
      case 'nobilling':
        if (kind === 'media') throw noBilling(k)
        return
      case 'overquota':
        if (kind === 'text') throw dailyQuota(k)
        return
      default:
        return
    }
  }

  async generateText(request: TextRequest): Promise<TextResponse> {
    this.refuse('text')
    return this.inner.generateText(request)
  }
  async generateImage(request: ImageGenerateRequest): Promise<ImageResponse> {
    this.refuse('media')
    return this.inner.generateImage(request)
  }
  async editImage(request: ImageEditRequest): Promise<ImageResponse> {
    this.refuse('media')
    return this.inner.editImage(request)
  }
  async textToSpeech(request: TtsRequest): Promise<TtsResponse> {
    this.refuse('tts')
    return this.inner.textToSpeech(request)
  }
  async generateMusic(request: MusicRequest): Promise<MusicResponse> {
    this.refuse('media')
    return this.inner.generateMusic(request)
  }
  async listModels(request?: ListModelsRequest): Promise<ListModelsResponse> {
    this.refuse('list')
    return this.inner.listModels(request)
  }
}
