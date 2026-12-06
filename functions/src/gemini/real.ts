import {
  FunctionCallingConfigMode,
  GoogleGenAI,
  Modality,
  type Content,
  type GenerateContentParameters,
  type GenerateContentResponse,
  type Part as GenAIPart,
} from '@google/genai'
import { DEFAULT_TTS_VOICE, MODELS, capImageSize } from '../config/models'
import { pcmToWav } from './media'
import {
  GeminiError,
  type GeminiProvider,
  type ImageData,
  type ImageEditRequest,
  type ImageGenerateRequest,
  type ImageResponse,
  type Message,
  type MusicRequest,
  type MusicResponse,
  type Part,
  type TextRequest,
  type TextResponse,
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
  models: { generateContent(params: GenerateContentParameters): Promise<GenerateContentResponse> }
  /** Interactions API (music: Lyria is served only there, docs 2026-12-06). */
  interactions?: { create(params: { model: string; input: string }): Promise<InteractionLike> }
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

  constructor(options: { apiKey: string } | { client: GenAIClientLike }) {
    if ('client' in options) {
      this.client = options.client
    } else {
      if (!options.apiKey) throw new GeminiError('GEMINI_API_KEY is empty', 'api_error')
      const ai = new GoogleGenAI({ apiKey: options.apiKey })
      this.client = {
        models: ai.models,
        interactions: { create: async (params) => (await ai.interactions.create({ model: params.model, input: params.input })) as InteractionLike },
      }
    }
  }

  async generateText(req: TextRequest): Promise<TextResponse> {
    const hasTools = (req.tools?.length ?? 0) > 0
    const res = await this.call({
      model: req.model ?? MODELS.text,
      contents: req.messages.map(toContent),
      config: {
        ...(req.system !== undefined && { systemInstruction: req.system }),
        ...(req.temperature !== undefined && { temperature: req.temperature }),
        ...(req.maxOutputTokens !== undefined && { maxOutputTokens: req.maxOutputTokens }),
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
   * instrumental switch, so those live in the prompt. Not verified against the live API.
   */
  async generateMusic(req: MusicRequest): Promise<MusicResponse> {
    const interactions = this.client.interactions
    if (!interactions) throw new GeminiError('This client has no Interactions API (needed for music)', 'api_error')
    let res: InteractionLike
    try {
      res = await interactions.create({ model: req.model ?? MODELS.music, input: req.prompt })
    } catch (err) {
      throw new GeminiError(`Music generation failed: ${err instanceof Error ? err.message : String(err)}`, 'api_error', err)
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
    try {
      return await this.client.models.generateContent(params)
    } catch (err) {
      if (err instanceof GeminiError) throw err
      throw new GeminiError(`Gemini API call failed: ${err instanceof Error ? err.message : String(err)}`, 'api_error', err)
    }
  }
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
