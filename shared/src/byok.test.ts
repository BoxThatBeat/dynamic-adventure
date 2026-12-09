import { describe, expect, it } from 'vitest'
import { checkGeminiKeyFormat, maskedKey } from './byok'

describe('checkGeminiKeyFormat (M18)', () => {
  it('accepts standard "AIza…" keys and the newer "AQ.…" auth keys, trimming whitespace', () => {
    expect(checkGeminiKeyFormat('  AIzaFAKE-format-test-key-not-real-00000\n')).toEqual({ ok: true, key: 'AIzaFAKE-format-test-key-not-real-00000' })
    expect(checkGeminiKeyFormat('AQ.FAKE_auth_key_format_test_not_real_0123')).toMatchObject({ ok: true })
  })

  it('refuses what cannot be a key, without sending anything anywhere', () => {
    expect(checkGeminiKeyFormat('')).toMatchObject({ ok: false, message: expect.stringMatching(/Paste/) })
    expect(checkGeminiKeyFormat('"AIzaFAKE-format-test-key-not-real-00000"')).toMatchObject({ ok: false })
    expect(checkGeminiKeyFormat('https://aistudio.google.com/api-keys')).toMatchObject({ ok: false })
    expect(checkGeminiKeyFormat('short')).toMatchObject({ ok: false, message: expect.stringMatching(/too short/) })
    expect(checkGeminiKeyFormat('A'.repeat(201))).toMatchObject({ ok: false, message: expect.stringMatching(/too long/) })
  })

  it('masks with the last four characters', () => {
    expect(maskedKey('abcd')).toBe('••••abcd')
  })
})
