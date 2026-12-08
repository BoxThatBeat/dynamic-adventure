import { DEFAULT_SLOTS, type Character, type Room } from '@adventure/shared'
import { describe, expect, it } from 'vitest'
import type { AssetView } from '../hooks/useAsset'
import { assetDoc } from '../test/assetFixtures'
import { turnRecord } from '../test/fixtures'
import { backgroundChain, chainSettled, openingClip, pendingThemeIds, sceneKey } from './sceneGate'

const ready = (id: string): AssetView => ({ status: 'ready', doc: assetDoc(id) })
const pending = (id: string): AssetView => ({ status: 'pending', doc: assetDoc(id, { status: 'pending' }) })
const failed = (id: string): AssetView => ({ status: 'failed', doc: assetDoc(id, { status: 'failed' }) })
const NONE: AssetView = { status: 'none', doc: null }

const room = (over: Partial<Room> = {}): Room => ({
  id: 'room-1',
  name: 'Square',
  description: '',
  exits: [],
  hotspots: [],
  usedHotspotIds: [],
  slots: DEFAULT_SLOTS.map((s, i) => ({ id: s.id, characterId: i === 0 ? 'char-a' : i === 1 ? 'char-b' : null, portrait: { ...s.portrait }, landscape: { ...s.landscape } })),
  groundItems: [],
  background: {
    prompt: '',
    scars: [],
    variants: { portrait: { assetId: 'bg-p', scars: [{ scarId: 's1', assetId: 'bg-p-s1' }] }, landscape: null },
  } as unknown as Room['background'],
  createdTurn: 0,
  createdAct: 1,
  visits: 1,
  ...over,
})
const char = (id: string, over: Partial<Character> = {}) => ({ id, status: 'active', themeId: null, themeSongUrl: null, sprite: { assetId: `sprite-${id}`, variants: [], activeVariant: null }, ...over }) as unknown as Character

describe('scene gate rules (M10)', () => {
  it('a chain settles when the picture to show is decoded, or nothing is left to wait for', () => {
    const decoded = () => 'decoded' as const
    const loading = () => 'pending' as const
    expect(chainSettled([pending('a'), NONE], decoded)).toBe(false)
    expect(chainSettled([ready('a')], loading)).toBe(false) // ready in Firestore is not enough
    expect(chainSettled([ready('a')], decoded)).toBe(true)
    expect(chainSettled([ready('a')], () => 'error')).toBe(true) // a broken file never holds the game
    expect(chainSettled([failed('a'), NONE], decoded)).toBe(true)
    expect(chainSettled([{ status: 'deferred', doc: assetDoc('a', { status: 'deferred' }) }], decoded)).toBe(true)
    expect(chainSettled([NONE, NONE], decoded)).toBe(true)
    // A newer edit still drawn does not hold a scene whose older picture is ready (it cross-fades in later).
    expect(chainSettled([pending('variant'), ready('base')], decoded)).toBe(true)
  })

  it('backgrounds: newest link first, for this orientation, else the other one while it is drawn', () => {
    expect(backgroundChain(room(), 'portrait')).toEqual(['bg-p-s1', 'bg-p'])
    expect(backgroundChain(room(), 'landscape')).toEqual(['bg-p-s1', 'bg-p'])
  })

  it('a scene is its room and who stands in it', () => {
    const a = char('char-a')
    const b = char('char-b')
    expect(sceneKey(room(), [a, b])).toBe('room-1|char-a,char-b')
    expect(sceneKey(room(), [b, a])).toBe('room-1|char-a,char-b')
    expect(sceneKey(room(), [a])).toBe('room-1|char-a') // b's slot points at someone not here (yet)
    expect(sceneKey(null, [a])).toBeNull()
  })

  it('waits for themes still being made, not for stored ones', () => {
    const chars = [char('char-a', { themeId: 't-a', themeVersion: 2 }), char('char-b', { themeId: 't-b', themeVersion: 2, themeSongUrl: 'https://x/t-b.mp3' })]
    expect(pendingThemeIds(room(), chars)).toEqual(['t-a'])
    // M14: a theme from before the short stings is never played, so never waited for.
    expect(pendingThemeIds(room(), [char('char-a', { themeId: 't-old' })])).toEqual([])
  })

  it('the clip the reader would play first: narration if on, else the first spoken line; never direct actions', () => {
    const spoke = { type: 'character_spoke', summary: '', characterId: 'char-b', name: 'B', line: 'Hi', emotion: null, toneHint: '', to: 'player', toName: null } as const
    const entries = [turnRecord(4, { input: { kind: 'action', text: 'Drop', ref: 'drop', to: null, item: null }, events: [spoke] }), turnRecord(5, { events: [spoke] })]
    expect(openingClip('adv', entries, { voices: true, narration: false })).toEqual({ kind: 'line', adventureId: 'adv', n: 5, characterId: 'char-b' })
    expect(openingClip('adv', entries, { voices: true, narration: true })).toEqual({ kind: 'narration', adventureId: 'adv', n: 5 })
    expect(openingClip('adv', entries, { voices: false, narration: false })).toBeNull()
    expect(openingClip('adv', [turnRecord(6)], { voices: true, narration: false })).toBeNull()
  })
})
