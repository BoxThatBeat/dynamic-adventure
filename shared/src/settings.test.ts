import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, SettingsDocSchema, SettingsPatchSchema, applySettingsPatch, drawOptionsOf, normaliseSettings, resetPatch } from './settings'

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
    expect(s.music).toEqual(DEFAULT_SETTINGS.music)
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

describe('player settings (M9)', () => {
  it('defaults: themes on, character voice on, narration off, everything else as shipped', () => {
    expect(DEFAULT_SETTINGS.music.themes).toBe(true)
    expect(DEFAULT_SETTINGS.voice).toMatchObject({ characters: true, narration: false })
    expect(DEFAULT_SETTINGS.display).toEqual({ textSize: 'medium', motion: 'system', panelOpacity: 0.85, showDice: true, hotspots: 'tap' })
    expect(DEFAULT_SETTINGS.play).toEqual({ confirmDrop: true, autoScroll: true, defaultPreset: 'fantasy' })
    expect(DEFAULT_SETTINGS.generation).toEqual({ woundedSprites: true, sceneEdits: true, appearanceEdits: true })
    expect(drawOptionsOf(DEFAULT_SETTINGS)).toEqual({ wounded: true, scenes: true, appearance: true })
  })

  it('an M8 document (audio + voice only) migrates to full settings, keeping its values', () => {
    const m8 = { audio: { muted: true, masterVolume: 0.4 }, voice: { characters: false, narration: true, volume: 0.7 }, updatedAtMs: 5 }
    const s = normaliseSettings(m8)
    expect(s.audio).toEqual({ muted: true, masterVolume: 0.4, pauseInBackground: true })
    expect(s.voice).toEqual({ characters: false, narration: true, volume: 0.7 })
    expect(s.music).toEqual(DEFAULT_SETTINGS.music)
    expect(s.display).toEqual(DEFAULT_SETTINGS.display)
    expect(s).not.toHaveProperty('updatedAtMs')
  })

  it('validates enums and ranges field by field', () => {
    expect(SettingsPatchSchema.safeParse({ display: { textSize: 'huge' } }).success).toBe(false)
    expect(SettingsPatchSchema.safeParse({ display: { panelOpacity: 0.2 } }).success).toBe(false)
    expect(SettingsPatchSchema.safeParse({ play: { defaultPreset: 'western' } }).success).toBe(false)
    expect(SettingsPatchSchema.safeParse({ generation: { woundedSprites: false, sceneEdits: false } }).success).toBe(true)
    expect(SettingsPatchSchema.safeParse({ generation: { dailyImages: 999 } }).success).toBe(false)
    const s = normaliseSettings({ display: { textSize: 'huge', showDice: false }, play: { defaultPreset: 'noir' } })
    expect(s.display.textSize).toBe('medium')
    expect(s.display.showDice).toBe(false)
    expect(s.play.defaultPreset).toBe('noir')
  })

  it('reset patch restores every default and passes validation', () => {
    const changed = applySettingsPatch(DEFAULT_SETTINGS, { music: { themes: false }, display: { textSize: 'xlarge' } })
    expect(SettingsPatchSchema.safeParse(resetPatch()).success).toBe(true)
    expect(applySettingsPatch(changed, resetPatch())).toEqual(DEFAULT_SETTINGS)
  })

  it('M11: a stored doc or a patch that still has showTension parses, and the key is dropped', () => {
    const stored = { ...DEFAULT_SETTINGS, display: { ...DEFAULT_SETTINGS.display, showDice: false, showTension: false }, updatedAtMs: 1 }
    expect(SettingsDocSchema.safeParse(stored).success).toBe(true)
    const s = normaliseSettings(stored)
    expect(s.display.showDice).toBe(false)
    expect(s.display).not.toHaveProperty('showTension')
    expect(SettingsPatchSchema.safeParse({ display: { showTension: true } }).success).toBe(true)
    const patched = applySettingsPatch(DEFAULT_SETTINGS, { display: { showTension: true, textSize: 'large' } })
    expect(patched.display).toEqual({ ...DEFAULT_SETTINGS.display, textSize: 'large' })
  })
})
