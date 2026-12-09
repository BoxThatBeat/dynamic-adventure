import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { setAllowlistLookup } from '../access/allowlist'
import { MockGemini } from './mock'
import { MockApiError } from './mockKeys'
import { KeyProblemError, checkPlayerKey, geminiForOwner, geminiForPlayer, keyProblemOf, setGeminiProvider, setGeminiTransport, setUidIdentityLookup, type Credential } from './resolve'
import { GeminiError, type GeminiProvider } from './types'

const SRC = fileURLToPath(new URL('..', import.meta.url))
const OWNER_PLACEHOLDER = process.env.GEMINI_API_KEY!

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return sources(path)
    return path.endsWith('.ts') && !path.endsWith('.test.ts') ? [path] : []
  })
}

describe('one choke point for which key pays (static)', () => {
  const files = sources(SRC).map((path) => ({ path: relative(SRC, path), text: readFileSync(path, 'utf8') }))

  it('only gemini/resolve.ts reads the owner key secret', () => {
    const readers = files.filter((f) => /['"`]GEMINI_API_KEY['"`]|process\.env\.GEMINI_API_KEY|env\[['"]GEMINI_API_KEY/.test(f.text))
    expect(readers.map((f) => f.path)).toEqual(['gemini/resolve.ts'])
  })

  it('only gemini/resolve.ts builds a RealGemini, and nothing outside gemini/ imports the provider classes to build one', () => {
    expect(files.filter((f) => /new RealGemini\(/.test(f.text)).map((f) => f.path)).toEqual(['gemini/resolve.ts'])
    expect(files.filter((f) => /\bdefineSecret\(/.test(f.text)).map((f) => f.path).sort()).toEqual(['byok/crypto.ts', 'gemini/resolve.ts'])
  })

  it('no source calls a removed getGemini() / storyteller() or reads the shared mock outside the resolver and the demo', () => {
    expect(files.filter((f) => /\bgetGemini\(|\bstoryteller\(\)/.test(f.text)).map((f) => f.path)).toEqual([])
    expect(files.filter((f) => /getMockGemini\(/.test(f.text)).map((f) => f.path)).toEqual(['gemini/resolve.ts'])
  })
})

/** Records which key every provider was built with, and answers with a MockGemini. */
function recordingTransport(mock = new MockGemini()) {
  const built: Credential[] = []
  setGeminiTransport((credential) => {
    built.push(credential)
    return mock
  })
  return { built, mock }
}

afterEach(() => {
  setGeminiTransport(null)
  setAllowlistLookup(null)
  setUidIdentityLookup(null)
})

describe('resolver routing without stored keys (unit; key players are covered against the emulator)', () => {
  it('a guest-list player is served on the owner key', async () => {
    const { built } = recordingTransport()
    setAllowlistLookup(async () => true)
    await (await geminiForPlayer({ uid: 'u', email: 'u@example.com', via: 'allowlist' })).generateText({ messages: [] })
    expect(built).toEqual([{ payer: 'owner', apiKey: OWNER_PLACEHOLDER }])
  })

  it('background work for a listed owner uses the owner key; for an unknown owner nothing is built', async () => {
    const { built } = recordingTransport()
    setAllowlistLookup(async (id) => id === 'listed@example.com')
    setUidIdentityLookup(async (uid) => (uid === 'listed' ? { email: 'Listed@Example.com', emailVerified: true, google: true } : null))
    await geminiForOwner('listed')
    expect(built).toEqual([{ payer: 'owner', apiKey: OWNER_PLACEHOLDER }])
  })

  it('M19: who pays is read fresh before every call; access gone, or tied to another account, builds nothing', async () => {
    const { built } = recordingTransport()
    const entries: Record<string, unknown> = { 'u@example.com': { funding: 'owner', uid: 'u' } }
    const lookup = vi.fn<(id: string) => Promise<unknown>>(async (id) => entries[id] ?? null)
    setAllowlistLookup(lookup)
    const player = { uid: 'u', email: 'u@example.com', via: 'allowlist' as const }
    await geminiForPlayer(player)
    await geminiForPlayer(player)
    expect(lookup).toHaveBeenCalledTimes(2)
    expect(built).toEqual([{ payer: 'owner', apiKey: OWNER_PLACEHOLDER }, { payer: 'owner', apiKey: OWNER_PLACEHOLDER }])
    // Revoked since the guard let them in: refused, nothing built (no call on the owner key).
    delete entries['u@example.com']
    await expect(geminiForPlayer(player)).rejects.toMatchObject({ code: 'permission-denied', details: { reason: 'not_invited' } })
    // The same address, a different account: refused too.
    entries['u@example.com'] = { funding: 'owner', uid: 'someone-else' }
    await expect(geminiForPlayer(player)).rejects.toMatchObject({ details: { reason: 'not_invited' } })
    setUidIdentityLookup(async () => ({ email: 'u@example.com', emailVerified: true, google: true }))
    await expect(geminiForOwner('u')).rejects.toBeInstanceOf(KeyProblemError)
    expect(built).toHaveLength(2)
  })

  it('checks a submitted key with the free list call on that key only, telling invalid from network trouble', async () => {
    const mock = new MockGemini()
    setGeminiProvider(mock)
    await expect(checkPlayerKey('AIzaFAKE-good-key-for-tests-000000000000')).resolves.toBe('ok')
    await expect(checkPlayerKey('AIzaFAKE-invalid-key-for-tests-000000000')).resolves.toBe('invalid')
    await expect(checkPlayerKey('AIzaFAKE-netfail-key-for-tests-000000000')).resolves.toBe('network')
    expect(mock.calls.list).toHaveLength(1)
    expect(mock.calls.text.length + mock.calls.image.length + mock.calls.tts.length + mock.calls.music.length).toBe(0)
    const { built } = recordingTransport()
    await checkPlayerKey('AIzaFAKE-another-key-for-tests-00000000000')
    expect(built).toEqual([{ payer: 'player', apiKey: 'AIzaFAKE-another-key-for-tests-00000000000' }])
  })
})

describe('errors leaving a provider are scrubbed and lose their raw cause', () => {
  it('on the owner key: no key text, no cause, code and transient kept', async () => {
    const failing: GeminiProvider = {
      kind: 'mock',
      generateText: async () => {
        throw new GeminiError(`boom with ${OWNER_PLACEHOLDER} and AIzaSomethingSomethingSomething1`, 'api_error', { request: { key: OWNER_PLACEHOLDER } }, true)
      },
      generateImage: async () => {
        throw new MockApiError(429, `key=${OWNER_PLACEHOLDER} limit: 0`)
      },
      editImage: async () => {
        throw new Error('x')
      },
      textToSpeech: async () => {
        throw new Error('x')
      },
      generateMusic: async () => {
        throw new Error('x')
      },
      listModels: async () => ({ models: [] }),
    }
    setGeminiProvider(failing)
    setAllowlistLookup(async () => true)
    const gemini = await geminiForPlayer({ uid: 'u', email: 'u@example.com', via: 'allowlist' })
    const err = (await gemini.generateText({ messages: [] }).catch((e: unknown) => e)) as GeminiError
    expect(err).toBeInstanceOf(GeminiError)
    expect(err.message).not.toContain(OWNER_PLACEHOLDER)
    expect(err.message).not.toContain('AIzaSomething')
    expect(err.cause).toBeUndefined()
    expect(err.transient).toBe(true)
    // The owner key's errors are never read as a player's key problem.
    const img = await gemini.generateImage({ prompt: 'p' }).catch((e: unknown) => e)
    expect(keyProblemOf(img)).toBeNull()
    expect(String((img as Error).message)).not.toContain(OWNER_PLACEHOLDER)
  })
})
