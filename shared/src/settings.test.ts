import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, SettingsPatchSchema, applySettingsPatch, normaliseSettings } from './settings'

describe('player settings (M8)', () => {
  it('defaults: character voices on, narration off, not muted', () => {
    expect(DEFAULT_SETTINGS.voice.characters).toBe(true)
    expect(DEFAULT_SETTINGS.voice.narration).toBe(false)
    expect(DEFAULT_SETTINGS.audio.muted).toBe(false)
    expect(normaliseSettings(undefined)).toEqual(DEFAULT_SETTINGS)
  })

  it('fills missing fields and replaces bad ones field by field', () => {
    const s = normaliseSettings({ voice: { characters: false, volume: 7 }, audio: 'x', extra: 1 })
    expect(s.voice).toEqual({ characters: false, narration: false, volume: 1 })
    expect(s.audio).toEqual(DEFAULT_SETTINGS.audio)
    expect(s).not.toHaveProperty('extra')
  })

  it('patches merge per section; unknown keys and bad values are refused', () => {
    const next = applySettingsPatch(DEFAULT_SETTINGS, { voice: { narration: true } })
    expect(next.voice).toEqual({ characters: true, narration: true, volume: 1 })
    expect(next.audio).toEqual(DEFAULT_SETTINGS.audio)
    expect(SettingsPatchSchema.safeParse({ voice: { loud: true } }).success).toBe(false)
    expect(SettingsPatchSchema.safeParse({ cheats: {} }).success).toBe(false)
    expect(SettingsPatchSchema.safeParse({ audio: { masterVolume: 2 } }).success).toBe(false)
    expect(SettingsPatchSchema.safeParse({ audio: { muted: true } }).success).toBe(true)
  })
})
