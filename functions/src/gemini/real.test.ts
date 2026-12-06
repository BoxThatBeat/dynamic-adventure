import type { GenerateContentParameters, GenerateContentResponse } from '@google/genai'
import { describe, expect, it, vi } from 'vitest'
import { MODELS } from '../config/models'
import { GeminiError, RealGemini, type GenAIClientLike } from './index'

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

  it('wraps SDK errors', async () => {
    const client: GenAIClientLike = { models: { generateContent: () => Promise.reject(new Error('429')) } }
    await expect(new RealGemini({ client }).generateText({ messages: [] })).rejects.toMatchObject({
      name: 'GeminiError',
      code: 'api_error',
    })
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
