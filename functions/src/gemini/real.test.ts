import type { GenerateContentParameters, GenerateContentResponse } from '@google/genai'
import { describe, expect, it, vi } from 'vitest'
import { GEMINI_API_VERSION, MODELS, PRIMARY_TEXT_COOLDOWN_MS, PRIMARY_TEXT_PATIENCE_MS, TEXT_FALLBACKS, THINKING_LEVELS } from '../config/models'
import { GeminiError, RealGemini, type GenAIClientLike } from './index'
import { RETRY_DELAYS_MS } from './real'

type Generate = (params: GenerateContentParameters) => Promise<GenerateContentResponse>
type Sleep = (ms: number) => Promise<void>

/** Offline: checks request/response mapping against a fake SDK client. No network. */
function fakeClient(response: unknown) {
  const generateContent = vi.fn<(params: GenerateContentParameters) => Promise<GenerateContentResponse>>(
    async () => response as GenerateContentResponse,
  )
  const client: GenAIClientLike = { models: { generateContent } }
  return { client, generateContent }
}

describe('RealGemini (offline mapping)', () => {
  it('maps text requests with tools and parses function calls with signatures', async () => {
    const { client, generateContent } = fakeClient({
      candidates: [
        {
          finishReason: 'STOP',
          content: {
            role: 'model',
            parts: [
              { text: 'thinking...', thought: true },
              { text: 'You step north.' },
              { functionCall: { id: 'c1', name: 'move', args: { exit: 'north' } }, thoughtSignature: 'sig' },
            ],
          },
        },
      ],
      usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 },
    })
    const gemini = new RealGemini({ client })
    const res = await gemini.generateText({
      system: 'You are the narrator.',
      messages: [{ role: 'user', parts: [{ text: 'go north' }] }],
      tools: [{ name: 'move', description: 'Move', parameters: { type: 'object', properties: {} } }],
      toolMode: 'any',
      allowedFunctionNames: ['move'],
      temperature: 0.7,
    })

    const params = generateContent.mock.calls[0]![0]
    expect(params.model).toBe(MODELS.text)
    expect(params.config).toMatchObject({
      systemInstruction: 'You are the narrator.',
      temperature: 0.7,
      tools: [{ functionDeclarations: [{ name: 'move', parametersJsonSchema: { type: 'object', properties: {} } }] }],
      toolConfig: { functionCallingConfig: { mode: 'ANY', allowedFunctionNames: ['move'] } },
    })
    expect(res.text).toBe('You step north.')
    expect(res.functionCalls).toEqual([{ id: 'c1', name: 'move', args: { exit: 'north' } }])
    expect(res.modelParts).toContainEqual({
      functionCall: { id: 'c1', name: 'move', args: { exit: 'north' } },
      thoughtSignature: 'sig',
    })
    expect(res.usage).toEqual({ inputTokens: 10, outputTokens: 5 })
  })

  it('extracts generated images and sends edit sources inline', async () => {
    const png = Buffer.from('fake-png')
    const { client, generateContent } = fakeClient({
      candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: png.toString('base64') } }] } }],
    })
    const gemini = new RealGemini({ client })
    const res = await gemini.editImage({
      prompt: 'add a scar',
      image: { mimeType: 'image/png', data: Buffer.from('base') },
      aspectRatio: '16:9',
    })
    expect(res.image.data.equals(png)).toBe(true)
    const params = generateContent.mock.calls[0]![0]
    expect(params.model).toBe(MODELS.imageEdit)
    expect(params.config).toMatchObject({ responseModalities: ['IMAGE'], imageConfig: { aspectRatio: '16:9' } })
    expect(JSON.stringify(params.contents)).toContain(Buffer.from('base').toString('base64'))
  })

  it('throws GeminiError when no image comes back', async () => {
    const { client } = fakeClient({ candidates: [{ finishReason: 'SAFETY', content: { parts: [{ text: 'no' }] } }] })
    await expect(new RealGemini({ client }).generateImage({ prompt: 'x' })).rejects.toBeInstanceOf(GeminiError)
  })

  it('wraps raw PCM TTS output in a WAV header', async () => {
    const pcm = Buffer.alloc(480)
    const { client, generateContent } = fakeClient({
      candidates: [
        { content: { parts: [{ inlineData: { mimeType: 'audio/L16;codec=pcm;rate=24000', data: pcm.toString('base64') } }] } },
      ],
    })
    const res = await new RealGemini({ client }).textToSpeech({ text: 'Hello', voice: 'Puck' })
    expect(res.audio.subarray(0, 4).toString('ascii')).toBe('RIFF')
    expect(res.audio.length).toBe(44 + 480)
    expect(generateContent.mock.calls[0]![0].config).toMatchObject({
      speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Puck' } } },
    })
  })

  it('wraps SDK errors (after retrying transient ones)', async () => {
    const generateContent = vi.fn<Generate>(() => Promise.reject(new Error('429')))
    const sleep = vi.fn<Sleep>(async () => {})
    await expect(new RealGemini({ client: { models: { generateContent } }, sleep }).generateText({ model: MODELS.textLite, messages: [] })).rejects.toMatchObject({
      name: 'GeminiError',
      code: 'api_error',
    })
    expect(generateContent).toHaveBeenCalledTimes(1 + RETRY_DELAYS_MS.length)
    expect(sleep.mock.calls.map((c) => c[0])).toEqual([...RETRY_DELAYS_MS])
  })

  it('retries a 503 "high demand" and returns the next answer; never retries a 400', async () => {
    const busy = Object.assign(new Error('{"error":{"code":503,"message":"This model is currently experiencing high demand."}}'), { status: 503 })
    const ok = { candidates: [{ content: { parts: [{ text: 'fine' }] } }] }
    const generateContent = vi.fn<Generate>().mockRejectedValueOnce(busy).mockResolvedValueOnce(ok as GenerateContentResponse)
    const sleep = vi.fn<Sleep>(async () => {})
    const res = await new RealGemini({ client: { models: { generateContent } }, sleep }).generateText({ messages: [] })
    expect(res.text).toBe('fine')
    expect(sleep).toHaveBeenCalledTimes(1)

    const bad = vi.fn<Generate>(() => Promise.reject(Object.assign(new Error('schema has too many states'), { status: 400 })))
    await expect(new RealGemini({ client: { models: { generateContent: bad } }, sleep }).generateText({ messages: [] })).rejects.toMatchObject({ code: 'api_error' })
    expect(bad).toHaveBeenCalledTimes(1)

    // A spent daily quota (what an unbilled key gets for images) is not retried.
    const quota = vi.fn<Generate>(() =>
      Promise.reject(Object.assign(new Error('{"error":{"code":429,"message":"Generate content requests per day limit exceeded on Free Tier.","details":[{"retryDelay":"23708s"}]}}'), { status: 429 })),
    )
    await expect(new RealGemini({ client: { models: { generateContent: quota } }, sleep }).generateImage({ prompt: 'x' })).rejects.toMatchObject({ code: 'api_error' })
    expect(quota).toHaveBeenCalledTimes(1)
  })

  it('sends the per-model thinking level (LOW for the story model) unless the request sets one', async () => {
    const { client, generateContent } = fakeClient({ candidates: [{ content: { parts: [{ text: 'x' }] } }] })
    const gemini = new RealGemini({ client })
    await gemini.generateText({ messages: [] })
    await gemini.generateText({ model: MODELS.textLite, messages: [] })
    await gemini.generateText({ messages: [], thinking: 'high' })
    const configs = generateContent.mock.calls.map((c) => c[0].config)
    expect(THINKING_LEVELS[MODELS.text]).toBe('low')
    expect(configs[0]).toMatchObject({ thinkingConfig: { thinkingLevel: 'LOW' } })
    expect(configs[1]).not.toHaveProperty('thinkingConfig')
    expect(configs[2]).toMatchObject({ thinkingConfig: { thinkingLevel: 'HIGH' } })
  })

  it('falls back to the cheaper model when the story model is overloaded, only at the start of an exchange', async () => {
    const busy = Object.assign(new Error('503 This model is currently experiencing high demand.'), { status: 503 })
    const ok = { candidates: [{ content: { parts: [{ text: 'from lite' }] } }] }
    const generateContent = vi.fn<Generate>(async (p) => {
      if (p.model === MODELS.text) throw busy
      return ok as GenerateContentResponse
    })
    const gemini = new RealGemini({ client: { models: { generateContent } }, sleep: async () => {} })
    const res = await gemini.generateText({ messages: [{ role: 'user', parts: [{ text: 'hi' }] }], timeoutMs: 60_000 })
    expect(TEXT_FALLBACKS[MODELS.text]).toBe(MODELS.textLite)
    expect(res).toMatchObject({ text: 'from lite', model: MODELS.textLite })
    expect(generateContent.mock.calls.map((c) => c[0].model)).toEqual([MODELS.text, MODELS.text, MODELS.text, MODELS.textLite])
    // The primary only got PRIMARY_TEXT_PATIENCE_MS of the 60 s.
    expect(generateContent.mock.calls[0]![0].config?.abortSignal).toBeInstanceOf(AbortSignal)

    // Mid-exchange (a model turn in the history) there is no fallback: signatures belong to one model.
    generateContent.mockClear()
    await expect(
      gemini.generateText({ messages: [{ role: 'user', parts: [{ text: 'hi' }] }, { role: 'model', parts: [{ text: 'x' }] }, { role: 'user', parts: [{ text: 'y' }] }] }),
    ).rejects.toMatchObject({ code: 'api_error', transient: true })
    expect(generateContent.mock.calls.every((c) => c[0].model === MODELS.text)).toBe(true)

    // A non-transient error (bad request) is not hidden by the fallback.
    const bad = vi.fn<Generate>(() => Promise.reject(Object.assign(new Error('400 invalid'), { status: 400 })))
    await expect(new RealGemini({ client: { models: { generateContent: bad } } }).generateText({ messages: [] })).rejects.toMatchObject({ transient: false })
    expect(bad).toHaveBeenCalledTimes(1)
    expect(PRIMARY_TEXT_PATIENCE_MS).toBeLessThan(60_000)
  })

  it('after the primary failed, goes straight to the fallback until the cool-down ends', async () => {
    let t = 1_000_000
    let primaryUp = false
    const generateContent = vi.fn<Generate>(async (p) => {
      if (p.model === MODELS.text && !primaryUp) throw Object.assign(new Error('503 high demand'), { status: 503 })
      return { candidates: [{ content: { parts: [{ text: p.model }] } }] } as GenerateContentResponse
    })
    const gemini = new RealGemini({ client: { models: { generateContent } }, sleep: async () => {}, now: () => t })
    const ask = () => gemini.generateText({ messages: [{ role: 'user', parts: [{ text: 'hi' }] }] })
    expect((await ask()).model).toBe(MODELS.textLite)
    generateContent.mockClear()
    t += PRIMARY_TEXT_COOLDOWN_MS - 1
    expect((await ask()).model).toBe(MODELS.textLite)
    expect(generateContent.mock.calls.map((c) => c[0].model)).toEqual([MODELS.textLite]) // no wait on the primary
    primaryUp = true
    t += 2
    expect((await ask()).model).toBe(MODELS.text)
  })

  it('talks to the v1beta API (v1 has no TTS speechConfig and no Interactions API)', () => {
    expect(GEMINI_API_VERSION).toBe('v1beta')
  })
})

describe('RealGemini.generateMusic (offline, Interactions API shape from the 2026-12 docs)', () => {
  const mp3 = Buffer.from('ID3-fake-mp3')
  const noText = async (): Promise<GenerateContentResponse> => Promise.reject(new Error('not used'))
  function musicClient(result: unknown) {
    const create = vi.fn<(params: { model: string; input: string }) => Promise<never>>(async () => result as never)
    const client: GenAIClientLike = { models: { generateContent: noText }, interactions: { create } }
    return { client, create }
  }

  it('sends exactly model + input and reads output_audio', async () => {
    const { client, create } = musicClient({ output_audio: { type: 'audio', data: mp3.toString('base64'), mime_type: 'audio/mpeg' }, output_text: '[Intro] ...' })
    const res = await new RealGemini({ client }).generateMusic({ prompt: 'Instrumental only. A jaunty theme.' })
    expect(create).toHaveBeenCalledWith({ model: MODELS.music, input: 'Instrumental only. A jaunty theme.' })
    expect(MODELS.music).toBe('lyria-3-clip-preview')
    expect(res.audio.equals(mp3)).toBe(true)
    expect(res.mimeType).toBe('audio/mpeg')
    expect(res.text).toBe('[Intro] ...')
  })

  it('falls back to the steps / content blocks', async () => {
    const { client } = musicClient({ steps: [{ type: 'model_output', content: [{ type: 'text', text: 'lyrics' }, { type: 'audio', data: mp3.toString('base64') }] }] })
    const res = await new RealGemini({ client }).generateMusic({ prompt: 'x' })
    expect(res.audio.equals(mp3)).toBe(true)
    expect(res.mimeType).toBe('audio/mpeg')
    expect(res.text).toBe('lyrics')
  })

  it('no audio or an API error → GeminiError', async () => {
    await expect(new RealGemini({ client: musicClient({ output_text: 'blocked' }).client }).generateMusic({ prompt: 'x' })).rejects.toBeInstanceOf(GeminiError)
    const failing: GenAIClientLike = { models: { generateContent: noText }, interactions: { create: async () => Promise.reject(new Error('429')) } }
    await expect(new RealGemini({ client: failing }).generateMusic({ prompt: 'x' })).rejects.toMatchObject({ code: 'api_error' })
    await expect(new RealGemini({ client: { models: { generateContent: noText } } }).generateMusic({ prompt: 'x' })).rejects.toBeInstanceOf(GeminiError)
  })
})
