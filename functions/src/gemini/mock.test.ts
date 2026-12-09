import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { setAllowlistLookup } from '../access/allowlist'
import { geminiForPlayer, getMockGemini, MockGemini, resolveProviderKind, setGeminiProvider } from './index'

/** A guest-list player: the owner's key (here the shared mock). */
const listed = { uid: 'p', email: 'p@example.com', via: 'allowlist' as const }

// M19: who pays is read fresh from the entry: this player is owner-funded (stays off Firestore).
beforeAll(() => setAllowlistLookup(async () => true))
afterAll(() => setAllowlistLookup(null))

const userMsg = (text: string) => ({ role: 'user' as const, parts: [{ text }] })

describe('provider selection', () => {
  afterEach(() => setGeminiProvider(null))

  it('uses the mock in tests (GEMINI_PROVIDER=mock from vitest.config.ts)', async () => {
    expect(process.env.GEMINI_PROVIDER).toBe('mock')
    const gemini = await geminiForPlayer(listed)
    expect(gemini.kind).toBe('mock')
    getMockGemini().queueText(MockGemini.textReply('from the shared mock'))
    expect((await gemini.generateText({ messages: [] })).text).toBe('from the shared mock')
    getMockGemini().reset()
  })

  it('resolves the kind from env', () => {
    expect(resolveProviderKind({ GEMINI_PROVIDER: 'real' })).toBe('real')
    expect(resolveProviderKind({ GEMINI_PROVIDER: ' MOCK ' })).toBe('mock')
    expect(resolveProviderKind({ FUNCTIONS_EMULATOR: 'true' })).toBe('mock')
    expect(resolveProviderKind({})).toBe('real')
    expect(() => resolveProviderKind({ GEMINI_PROVIDER: 'openai' })).toThrow(/GEMINI_PROVIDER/)
  })

  it('allows an explicit override', async () => {
    const custom = new MockGemini()
    setGeminiProvider(custom)
    custom.queueText(MockGemini.textReply('custom'))
    expect((await (await geminiForPlayer(listed)).generateText({ messages: [] })).text).toBe('custom')
    expect(custom.calls.text).toHaveLength(1)
  })
})

describe('MockGemini', () => {
  it('is deterministic by default', async () => {
    const a = new MockGemini()
    const b = new MockGemini()
    const t1 = await a.generateText({ messages: [userMsg('look around')] })
    const t2 = await b.generateText({ messages: [userMsg('look around')] })
    expect(t1).toEqual(t2)
    expect(t1.text).toBe('[mock] look around')
    expect(t1.functionCalls).toEqual([])

    const i1 = await a.generateImage({ prompt: 'a misty forest' })
    const i2 = await b.generateImage({ prompt: 'a misty forest' })
    const i3 = await b.generateImage({ prompt: 'a desert' })
    expect(i1.image.data.equals(i2.image.data)).toBe(true)
    expect(i1.image.data.equals(i3.image.data)).toBe(false)
    expect(i1.image.mimeType).toBe('image/png')
    expect(i1.image.data.subarray(1, 4).toString('ascii')).toBe('PNG')

    const edit = await a.editImage({ prompt: 'add scorch marks', image: i1.image })
    expect(edit.image.data.equals(i1.image.data)).toBe(false)

    const tts = await a.textToSpeech({ text: 'Halt! Who goes there?' })
    expect(tts.audio.subarray(0, 4).toString('ascii')).toBe('RIFF')
    expect(tts.sampleRate).toBe(24000)
  })

  it('plays scripted replies in order, then falls back to the handler', async () => {
    const mock = new MockGemini()
      .queueText(
        MockGemini.toolCalls([{ name: 'move', args: { exit: 'north' } }]),
        (req) => MockGemini.textReply(`narrating ${req.tag}`),
        new Error('quota exceeded'),
      )
      .setTextHandler(() => MockGemini.textReply('fallback'))

    const first = await mock.generateText({ messages: [userMsg('go north')], tools: [] })
    expect(first.functionCalls).toEqual([{ id: 'mock-call-0', name: 'move', args: { exit: 'north' } }])
    expect(first.modelParts[0]).toMatchObject({ functionCall: { name: 'move' } })

    expect((await mock.generateText({ messages: [], tag: 'turn-1' })).text).toBe('narrating turn-1')
    await expect(mock.generateText({ messages: [] })).rejects.toThrow('quota exceeded')
    expect((await mock.generateText({ messages: [] })).text).toBe('fallback')

    expect(mock.calls.text).toHaveLength(4)
    expect(mock.calls.text[0]?.messages[0]).toEqual(userMsg('go north'))
    expect(mock.pending().text).toBe(0)
  })

  it('scripts images and resets cleanly', async () => {
    const mock = getMockGemini()
    const fake = { image: { mimeType: 'image/png', data: Buffer.from('x') } }
    mock.queueImage(fake)
    expect(await (await geminiForPlayer(listed)).generateImage({ prompt: 'p' })).toBe(fake)
    mock.reset()
    expect(mock.calls.image).toHaveLength(0)
    expect(mock.pending()).toEqual({ text: 0, image: 0, edit: 0, tts: 0, music: 0, list: 0 })
  })
})

describe('MockGemini music (M9)', () => {
  it('default tune per prompt, scriptable like the other kinds', async () => {
    const mock = new MockGemini()
    const a = await mock.generateMusic({ prompt: 'a' })
    expect(a.mimeType).toBe('audio/wav')
    expect((await mock.generateMusic({ prompt: 'a' })).audio.equals(a.audio)).toBe(true)
    mock.queueMusic(new Error('quota'))
    await expect(mock.generateMusic({ prompt: 'b' })).rejects.toThrow('quota')
    expect(mock.calls.music.map((r) => r.prompt)).toEqual(['a', 'a', 'b'])
    expect(mock.reset().calls.music).toEqual([])
  })
})
