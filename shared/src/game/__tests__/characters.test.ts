import { describe, expect, it } from 'vitest'
import {
  HOTSPOT_BANDS,
  MEMORY,
  PLAYER_ID,
  applyPlayerAction,
  attitudeOf,
  examineCharacterText,
  fitHotspotRect,
  hotspotActionText,
  memoryDue,
  naiveMemorySummary,
  noteEncounters,
  spokenWords,
  remapRect,
  trustChangeSummary,
  type ResolvedEvent,
  type World,
} from '../index'
import { OPTS, apply, ENEMY_STATS, eventOf, newWorld, ok, patch, spawn } from './fixtures'

function twoCharacters(): { world: World; a: string; b: string } {
  const first = spawn(newWorld(), { hostile: false, role: 'npc', name: 'Mira', trust: 10 })
  const second = spawn(first.world, { hostile: false, role: 'merchant', name: 'Joss', trust: 0 })
  return { world: second.world, a: first.id, b: second.id }
}

describe('speech (M4)', () => {
  it('strips stage directions from spoken lines (seen from the real model)', () => {
    expect(spokenWords('*Muttering in his sleep* ...the tide is turning... zzz...')).toBe('...the tide is turning... zzz...')
    expect(spokenWords('Fine. *sighs* Take it.')).toBe('Fine. Take it.')
    expect(spokenWords('*nods*')).toBe('*nods*') // nothing else left: keep the raw line
    const { world, a } = twoCharacters()
    const r = ok(world, [{ name: 'speak', args: { characterId: a, line: '*yawns* Who goes there?' } }])
    expect(r.events.find((e) => e.type === 'character_spoke')).toMatchObject({ line: 'Who goes there?' })
  })

  it('accepts a unique name where an id belongs (the model names a character it just spawned)', () => {
    const { world, a, b } = twoCharacters()
    const r = ok(world, [{ name: 'speak', args: { characterId: ' mira ', line: 'Over here, Joss.', toCharacterId: 'Joss' } }])
    expect(eventOf(r.events, 'character_spoke')).toMatchObject({ characterId: a, to: b })
    // Same round as the spawn, as gemini-3.8-flash did live.
    const spawned = ok(world, [
      { name: 'spawn_character', args: { name: 'Finbar', description: 'A soaked deckhand.', spritePrompt: 'deckhand', role: 'npc', hostile: false, species: 'human', personality: 'jumpy', goal: 'stay warm', stats: ENEMY_STATS } },
      { name: 'speak', args: { characterId: 'Finbar', line: "Don't skewer me!" } },
    ])
    expect(eventOf(spawned.events, 'character_spoke')).toMatchObject({ name: 'Finbar' })
    // Ambiguous or unknown names are still refused.
    const twins = spawn(spawn(world, { hostile: false, role: 'npc', name: 'Twin' }).world, { hostile: false, role: 'npc', name: 'Twin' }).world
    expect(apply(twins, { name: 'speak', args: { characterId: 'Twin', line: 'Hi.' } }).rejections[0]).toMatchObject({ code: 'not_found' })
    expect(apply(world, { name: 'speak', args: { characterId: 'Nobody', line: 'Hi.' } }).rejections[0]).toMatchObject({ code: 'not_found' })
  })

  it('records who is addressed; a missing addressee falls back to the player', () => {
    const { world, a, b } = twoCharacters()
    const r = ok(world, [
      { name: 'speak', args: { characterId: a, line: 'Joss, mind the shop.', toCharacterId: b } },
      { name: 'speak', args: { characterId: b, line: 'Hello there.', toCharacterId: 'char-404-ghost' } },
      { name: 'speak', args: { characterId: b, line: 'And welcome.' } },
    ])
    const [toJoss, ghost, plain] = r.events.filter((e) => e.type === 'character_spoke') as Extract<ResolvedEvent, { type: 'character_spoke' }>[]
    expect(toJoss).toMatchObject({ to: b, toName: 'Joss', summary: 'Mira (to Joss): "Joss, mind the shop."' })
    expect(ghost).toMatchObject({ to: PLAYER_ID, toName: null })
    expect(r.outcomes[1]!.clamps[0]).toMatchObject({ field: 'toCharacterId', applied: PLAYER_ID })
    expect(plain).toMatchObject({ to: PLAYER_ID })
    expect(apply(world, { name: 'speak', args: { characterId: a, line: '   ' } }).rejections[0]).toMatchObject({ code: 'invalid_args' })
  })

  it('describes trust changes in words, without numbers', () => {
    const { world, a } = twoCharacters()
    const r = ok(world, { name: 'adjust_trust', args: { characterId: a, delta: 15, reason: 'returned her ring' } })
    expect(eventOf(r.events, 'trust_changed').summary).toBe('Mira warms to you a lot (returned her ring); Mira is now friendly.')
    expect(trustChangeSummary('Joss', 0, -5, 'a rude joke')).toBe('Joss trusts you less (a rude joke).')
    expect(trustChangeSummary('Joss', 0, -20, 'theft')).toBe('Joss trusts you much less (theft); Joss is now wary.')
  })
})

describe('character memory (M4)', () => {
  it('notes each involved character once per turn and bounds the notes', () => {
    const { world, a, b } = twoCharacters()
    const r = ok(world, [
      { name: 'speak', args: { characterId: a, line: 'You again? Fine, come in.' } },
      { name: 'adjust_trust', args: { characterId: a, delta: 5, reason: 'polite greeting' } },
    ])
    const noted = noteEncounters(r.world, { turn: 4, input: 'Good evening, Mira!', to: a, events: r.events })
    expect(noted.noted).toEqual([a])
    expect(noted.world.characters[a]!.notes).toEqual([
      'T4: player: "Good evening, Mira!"; the player spoke to them directly; said "You again? Fine, come in."; warmed to the player (polite greeting)',
    ])
    expect(noted.world.characters[b]!.notes).toEqual([]) // not involved
    expect(r.world.characters[a]!.notes).toEqual([]) // input not mutated

    // Unrelated turns change nothing (same object back).
    expect(noteEncounters(noted.world, { turn: 5, input: 'look around', to: null, events: [] }).world).toBe(noted.world)

    // Notes are capped in length and count (oldest dropped).
    let w = noted.world
    for (let t = 5; t < 5 + MEMORY.maxNotes + 3; t++) w = noteEncounters(w, { turn: t, input: 'x'.repeat(500), to: a, events: [] }).world
    const notes = w.characters[a]!.notes
    expect(notes).toHaveLength(MEMORY.maxNotes)
    expect(notes.every((n) => n.length <= MEMORY.noteMaxChars)).toBe(true)
    expect(notes[0]).toMatch(/^T8:/)
  })

  it('notes trades, gifts, examining and fights, and drops notes of characters who left', () => {
    const { world, a, b } = twoCharacters()
    const withStock = patch(world, (w) => {
      w.characters[b]!.inventory = [{ ...Object.values(w.adventure.player.hotbar).find(Boolean)!, id: 'item-90-lamp', name: 'Lamp' }]
    })
    // M21: bought in the trade panel (a code action), still remembered by the trader.
    const r = applyPlayerAction(withStock, { kind: 'buy', traderId: b, itemId: 'item-90-lamp' }, OPTS)
    expect(r.rejections).toEqual([])
    const noted = noteEncounters(r.world, { turn: 2, input: 'I buy the lamp', to: null, examined: a, events: r.events })
    expect(noted.world.characters[b]!.notes[0]).toMatch(/gave the player Lamp for \d+ gold/)
    expect(noted.world.characters[a]!.notes[0]).toMatch(/looked them over closely/)
    const gone = ok(noted.world, { name: 'dismiss_character', args: { characterId: b, reason: 'leaves' } }).world
    expect(noteEncounters(gone, { turn: 3, input: '', to: null, events: [] }).world.characters[b]!.notes).toEqual([])
  })

  it('is due for a summary once the player has left the character or notes pile up', () => {
    const { world, a } = twoCharacters()
    const one = noteEncounters(world, { turn: 1, input: 'hi', to: a, events: [] }).world
    expect(memoryDue(one)).toEqual([])
    const away = patch(one, (w) => {
      w.characters[a]!.roomId = 'room-elsewhere'
    })
    expect(memoryDue(away).map((c) => c.id)).toEqual([a])
    let many = one
    for (let t = 2; t <= MEMORY.summariseAfterNotes; t++) many = noteEncounters(many, { turn: t, input: 'hi', to: a, events: [] }).world
    expect(memoryDue(many).map((c) => c.id)).toEqual([a])
    const ended = patch(away, (w) => {
      w.adventure.status = 'ended'
    })
    expect(memoryDue(ended)).toEqual([])
  })

  it('update_character_memory replaces memory, clears notes and is bounded', () => {
    const { world, a } = twoCharacters()
    const noted = noteEncounters(world, { turn: 1, input: 'hi', to: a, events: [] }).world
    const r = ok(noted, { name: 'update_character_memory', args: { characterId: a, summary: 'y'.repeat(1100) } })
    expect(r.world.characters[a]!.notes).toEqual([])
    expect(r.world.characters[a]!.memory.length).toBeLessThanOrEqual(MEMORY.maxChars)
    expect(r.outcomes[0]!.status).toBe('clamped')
    expect(naiveMemorySummary({ memory: 'z'.repeat(700), notes: ['T1: hi'] }).length).toBeLessThanOrEqual(MEMORY.maxChars)
  })
})

describe('attitude (player-facing disposition)', () => {
  it('maps trust to a word, a help phrase and merchant prices, without numbers', () => {
    expect(attitudeOf({ trust: 0, hostile: false, role: 'npc' })).toMatchObject({ word: 'Neutral', help: 'Needs convincing to help', prices: null, level: 2, mood: 'neutral' })
    expect(attitudeOf({ trust: 80, hostile: false, role: 'merchant' })).toMatchObject({ word: 'Devoted', prices: 'Gives you a discount', mood: 'good' })
    expect(attitudeOf({ trust: -40, hostile: false, role: 'merchant' })).toMatchObject({ word: 'Wary', prices: 'Charges you extra', mood: 'bad' })
    expect(attitudeOf({ trust: 50, hostile: true, role: 'enemy' })).toMatchObject({ word: 'Hostile', help: "Won't help you", level: 0 })
    for (const t of [-100, -30, 0, 30, 100]) expect(JSON.stringify(attitudeOf({ trust: t, hostile: false, role: 'merchant' }))).not.toMatch(new RegExp(`\\b${Math.abs(t)}\\b`))
  })
})

describe('hotspots (M4)', () => {
  it('turns taps into text actions', () => {
    expect(hotspotActionText({ kind: 'feature', label: 'The rusty lever' })).toBe('I examine the rusty lever')
    expect(hotspotActionText({ kind: 'exit', label: 'narrow stair' })).toBe('I go through the narrow stair')
    expect(hotspotActionText({ kind: 'item', label: 'a brass key' })).toBe('I pick up the brass key')
    expect(examineCharacterText('Mira')).toBe('I take a closer look at Mira')
  })

  it('keeps portrait hotspots above the phone story sheet and remaps between orientations', () => {
    const low = fitHotspotRect({ x: 0.2, y: 0.8, w: 0.2, h: 0.15 }, 'portrait')
    expect(low.y + low.h).toBeLessThanOrEqual(HOTSPOT_BANDS.portrait.bottom + 1e-9)
    expect(low).toMatchObject({ x: 0.2, w: 0.2, h: 0.15 })
    // Landscape → portrait: inside the portrait band, horizontal order kept, pulled toward the centre.
    const left = remapRect({ x: 0.05, y: 0.5, w: 0.1, h: 0.2 }, 'landscape', 'portrait')
    const right = remapRect({ x: 0.85, y: 0.5, w: 0.1, h: 0.2 }, 'landscape', 'portrait')
    for (const r of [left, right]) {
      expect(r.y).toBeGreaterThanOrEqual(HOTSPOT_BANDS.portrait.top)
      expect(r.y + r.h).toBeLessThanOrEqual(HOTSPOT_BANDS.portrait.bottom + 1e-9)
    }
    expect(left.x).toBeGreaterThan(0.05)
    expect(right.x + right.w).toBeLessThan(0.95)
    expect(left.x).toBeLessThan(right.x)
    // Round trip lands close to where it started.
    const back = remapRect(remapRect({ x: 0.3, y: 0.3, w: 0.2, h: 0.2 }, 'landscape', 'portrait'), 'portrait', 'landscape')
    expect(back.x).toBeCloseTo(0.3, 2)
    expect(back.y).toBeCloseTo(0.3, 2)
    expect(remapRect({ x: 0.1, y: 0.2, w: 0.3, h: 0.3 }, 'portrait', 'portrait')).toEqual({ x: 0.1, y: 0.2, w: 0.3, h: 0.3 })
  })

  it('create_room stores the proposed rect for the client orientation and a remapped one for the other', () => {
    const world = newWorld() // OPTS orientation: landscape
    const r = ok(world, {
      name: 'create_room',
      args: {
        fromExitId: 'north',
        name: 'Crypt',
        description: 'd',
        backgroundPrompt: 'b',
        exits: [],
        hotspots: [{ id: 'Old Lever', label: 'old lever', kind: 'feature', x: 0.7, y: 0.4, w: 0.1, h: 0.2 }],
      },
    })
    const room = Object.values(r.world.rooms).find((x) => x.name === 'Crypt')!
    expect(room.hotspots[0]).toMatchObject({ id: 'old-lever', landscape: { x: 0.7, y: 0.4, w: 0.1, h: 0.2 } })
    const p = room.hotspots[0]!.portrait
    expect(p.y + p.h).toBeLessThanOrEqual(HOTSPOT_BANDS.portrait.bottom + 1e-9)
    expect(p).not.toEqual(room.hotspots[0]!.landscape)
  })
})
