import type { ResolvedEvent } from '@adventure/shared'
import { describe, expect, it } from 'vitest'
import { turnRecord } from '../test/fixtures'
import { characterNames, currentSpeech, speechOf } from './dialogue'

const spoke = (characterId: string, name: string, line: string, extra: Partial<Extract<ResolvedEvent, { type: 'character_spoke' }>> = {}): ResolvedEvent => ({
  type: 'character_spoke',
  summary: `${name}: "${line}"`,
  characterId,
  name,
  line,
  emotion: null,
  toneHint: 'polite',
  to: 'player',
  toName: null,
  ...extra,
})

describe('dialogue from turn records', () => {
  it('joins several lines of one speaker and keeps speaking order and addressees', () => {
    const t = turnRecord(4, { events: [spoke('char-1', 'Mira', 'Hello.'), spoke('char-2', 'Joss', 'Oi, Mira!', { to: 'char-1', toName: 'Mira' }), spoke('char-1', 'Mira', 'Welcome.', { emotion: 'warm' })] })
    expect(speechOf(t)).toEqual([
      { key: '4:char-1', n: 4, characterId: 'char-1', name: 'Mira', text: 'Hello. Welcome.', emotion: 'warm', toName: null },
      { key: '4:char-2', n: 4, characterId: 'char-2', name: 'Joss', text: 'Oi, Mira!', emotion: null, toName: 'Mira' },
    ])
  })

  it('shows the latest story entry: direct actions do not clear bubbles, the next turn does', () => {
    const talk = turnRecord(1, { events: [spoke('char-1', 'Mira', 'Hello.')] })
    const drop = turnRecord(2, { input: { kind: 'action', text: 'Drop Torch', ref: 'drop', to: null, item: null } })
    expect(currentSpeech([talk, drop]).map((l) => l.text)).toEqual(['Hello.'])
    expect(currentSpeech([talk, drop, turnRecord(3)])).toEqual([])
    expect(currentSpeech([])).toEqual([])
  })

  it('collects character names for labelling replies', () => {
    const spawned: ResolvedEvent = { type: 'character_spawned', summary: '', characterId: 'char-9', name: 'Old Wick', roomId: 'r', slotId: 'left', hostile: false, role: 'npc' }
    expect(characterNames([turnRecord(1, { events: [spawned, spoke('char-1', 'Mira', 'x')] })])).toEqual({ 'char-9': 'Old Wick', 'char-1': 'Mira' })
  })
})
