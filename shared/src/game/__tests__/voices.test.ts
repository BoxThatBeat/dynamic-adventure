import { describe, expect, it } from 'vitest'
import { TTS_VOICES, TTS_VOICE_NAMES, isTtsVoice, pickVoice } from '../voices'

const voice = (name: string) => TTS_VOICES.find((v) => v.name === name)!

describe('TTS voice choice (M8)', () => {
  it('lists the 30 prebuilt voices from the docs, each once', () => {
    expect(TTS_VOICE_NAMES).toHaveLength(30)
    expect(new Set(TTS_VOICE_NAMES).size).toBe(30)
    expect(isTtsVoice('Kore')).toBe(true)
    expect(isTtsVoice('kore')).toBe(false)
    expect(isTtsVoice(null)).toBe(false)
  })

  it('is deterministic', () => {
    const t = { name: 'Brother Aldric', description: 'An old monk with a lantern.', voiceStyle: 'soft and slow' }
    expect(pickVoice(t)).toBe(pickVoice({ ...t }))
  })

  it('follows he/she words and tone words', () => {
    expect(pickVoice({ name: 'Grim', description: 'A scarred old soldier. He guards the gate.', voiceStyle: 'gravelly, rough' })).toBe('Algenib')
    const witch = pickVoice({ name: 'Mother Hagga', description: 'She is an ancient witch.', voiceStyle: 'old and wise' })
    expect(voice(witch).pitch).toBe('high')
    expect(witch).toBe('Gacrux')
    expect(pickVoice({ name: 'Unit 7', description: 'A maintenance robot.', voiceStyle: 'clipped, precise' })).toMatch(/Iapetus|Erinome/)
    const sly = pickVoice({ name: 'Vex', description: 'A fence. He smiles too much.', voiceStyle: 'smooth and sly' })
    expect(sly).toBe('Algieba')
  })

  it('spreads similar characters over several voices', () => {
    const names = ['Ann', 'Bo', 'Cy', 'Dee', 'Eli', 'Fen', 'Gus', 'Hal', 'Ivy', 'Jo']
    const voices = new Set(names.map((name) => pickVoice({ name, description: 'A villager.' })))
    expect(voices.size).toBeGreaterThan(4)
  })
})
