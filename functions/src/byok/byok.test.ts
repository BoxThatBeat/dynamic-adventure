import { randomBytes } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { ByokConfigError, encryptionKey, openKey, parseEncryptionKey, sealKey } from './crypto'
import { REDACTED, classifyCallError, redact } from './problems'

/** Obviously fake, but shaped like a real standard key (39 characters, "AIza…"). */
const FAKE_KEY = 'AIzaFAKE-unit-test-key-not-real-0000abcd'.slice(0, 39)
const KEY = randomBytes(32)

describe('key encryption (AES-256-GCM, uid as associated data)', () => {
  it('round-trips, and the record holds no plaintext', () => {
    const sealed = sealKey(FAKE_KEY, 'uid-1', KEY)
    expect(sealed).toMatchObject({ v: 1, alg: 'aes-256-gcm' })
    expect(JSON.stringify(sealed)).not.toContain(FAKE_KEY)
    expect(JSON.stringify(sealed)).not.toContain(FAKE_KEY.slice(4, 20))
    expect(openKey(sealed, 'uid-1', KEY)).toBe(FAKE_KEY)
  })

  it('uses a fresh random IV every time', () => {
    const a = sealKey(FAKE_KEY, 'uid-1', KEY)
    const b = sealKey(FAKE_KEY, 'uid-1', KEY)
    expect(a.iv).not.toBe(b.iv)
    expect(a.ct).not.toBe(b.ct)
    expect(Buffer.from(a.iv, 'base64')).toHaveLength(12)
  })

  it('refuses another uid, another encryption key, or any tampering', () => {
    const sealed = sealKey(FAKE_KEY, 'uid-1', KEY)
    expect(() => openKey(sealed, 'uid-2', KEY)).toThrow(/authenticate|Invalid/)
    expect(() => openKey(sealed, 'uid-1', randomBytes(32))).toThrow(/authenticate|Invalid/)
    const flipped = Buffer.from(sealed.ct, 'base64')
    flipped[0] = flipped[0]! ^ 1
    expect(() => openKey({ ...sealed, ct: flipped.toString('base64') }, 'uid-1', KEY)).toThrow(/authenticate|Invalid/)
    expect(() => openKey({ ...sealed, tag: Buffer.alloc(16).toString('base64') }, 'uid-1', KEY)).toThrow(/authenticate|Invalid/)
    expect(() => openKey({ ...sealed, v: 2 }, 'uid-1', KEY)).toThrow(/version/)
  })

  it('needs exactly 32 bytes of key; the public fallback exists only inside the emulator', () => {
    expect(parseEncryptionKey(Buffer.alloc(32, 7).toString('base64'))).toHaveLength(32)
    expect(() => parseEncryptionKey(Buffer.alloc(16).toString('base64'))).toThrow(ByokConfigError)
    expect(() => encryptionKey({})).toThrow(/BYOK_ENCRYPTION_KEY is not set/)
    expect(() => encryptionKey({ BYOK_ENCRYPTION_KEY: '   ' })).toThrow(/not set/)
    expect(encryptionKey({ FUNCTIONS_EMULATOR: 'true' })).toHaveLength(32)
    expect(encryptionKey({ BYOK_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64'), FUNCTIONS_EMULATOR: 'true' })).toEqual(Buffer.alloc(32, 1))
    // The test runner's value (vitest.config.ts) is the public string, not a secret.
    expect(encryptionKey().toString('utf8')).toBe('test-only-byok-key-not-a-secret!')
  })
})

const apiError = (status: number, message: string) => Object.assign(new Error(message), { status })

describe('reading Gemini errors for a player key', () => {
  it.each([
    ['invalid key', apiError(400, '{"error":{"code":400,"message":"API key not valid. Please pass a valid API key.","status":"INVALID_ARGUMENT","details":[{"reason":"API_KEY_INVALID"}]}}'), 'invalid'],
    ['leaked key', apiError(403, 'Your API key was reported as leaked. Please use another API key.'), 'invalid'],
    ['auth key sent the wrong way', apiError(401, 'ACCESS_TOKEN_TYPE_UNSUPPORTED'), 'invalid'],
    ['API disabled', apiError(403, 'Generative Language API has not been used in project 123 before or it is disabled. SERVICE_DISABLED'), 'invalid'],
    ['prepay used up', apiError(402, 'Your billing account has run out of Prepay credits'), 'billing'],
    ['billing needed', apiError(400, 'FAILED_PRECONDITION: This model requires billing to be enabled'), 'billing'],
    ['free tier picture', apiError(429, 'RESOURCE_EXHAUSTED Quota exceeded for metric: generate_content_free_tier_requests, limit: 0, model: gemini-nano-banana-2.1'), 'free_tier'],
    ['daily quota', apiError(429, 'RESOURCE_EXHAUSTED Quota exceeded for metric: generate_content_requests_per_day, limit: 20'), 'quota'],
    ['other permission', apiError(403, 'PERMISSION_DENIED: project needs verification FREE_TIER_VERIFICATION_REQUIRED'), 'denied'],
    ['overloaded', apiError(503, 'This model is currently experiencing high demand'), 'network'],
    ['no network', new TypeError('fetch failed'), 'network'],
    ['timeout', new Error('Gemini gemini-3.8-flash call timed out'), 'network'],
    ['anything else', new Error('something odd'), 'other'],
  ])('%s', (_label, err, expected) => {
    expect(classifyCallError(err)).toBe(expected)
  })
})

describe('redact', () => {
  it('removes the given secrets, fragments of them, key-shaped strings and key parameters', () => {
    const auth = 'AQ.FAKE_auth_key_for_tests_only_0123456789'
    const text = `failed https://x.googleapis.com/v1beta/models?key=${FAKE_KEY}&alt=json; header x-goog-api-key: ${auth}; tail ${FAKE_KEY.slice(10, 30)}`
    const out = redact(text, [FAKE_KEY, auth])
    expect(out).not.toContain(FAKE_KEY)
    expect(out).not.toContain(auth)
    expect(out).not.toContain(FAKE_KEY.slice(10, 30))
    expect(out).toContain(REDACTED)
    expect(out).toContain('alt=json')
    // Key-shaped strings go even when the exact key is not known.
    expect(redact(`echo AIzaSomethingSomethingSomething123 and AQ.abcdefghijklmnop`)).toBe(`echo ${REDACTED} and ${REDACTED}`)
  })
})
