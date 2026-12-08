import { describe, expect, it } from 'vitest'
import { CharacterSchema, THEME_PIPELINE_VERSION, hasProperName, involvementOf, themeEligibility, themeIsCurrent, themeRequestCandidates, type ResolvedEvent } from './index'
import { newWorld, spawn } from './game/__tests__/fixtures'

const who = (name: string, role: 'npc' | 'merchant' | 'enemy' | 'ally' | 'boss', species = 'human') => ({ name, role, attributes: { species, personality: '', goal: '' } })

describe('proper names (M9 theme rule)', () => {
  it.each([
    ['Mira', true],
    ['Pedlar Quill', true],
    ['Captain Vex', true],
    ['Grizzle the Rat King', true],
    ['Old Tom', true],
    ['Zara-7', true],
    ['Giant Rat', false],
    ['Weary Traveller', false],
    ['Shadow Lurker', false],
    ['Pit Champion', false],
    ['the guard', false],
    ['Stranger', false],
    ['Old Fisherman', false],
    ['Goblin Scouts', false],
    ['Hooded Figure', false],
  ])('%s → %s', (name, expected) => {
    expect(hasProperName(name)).toBe(expected)
  })

  it('a word that is only the species is not a name', () => {
    expect(hasProperName('Grak', 'grak')).toBe(false)
    expect(hasProperName('Grak', 'orc')).toBe(true)
  })
})

describe('theme eligibility (M9)', () => {
  it('bosses and merchants always; named npcs and allies; enemies only named and after talking', () => {
    expect(themeEligibility(who('The Bone King', 'boss'))).toMatchObject({ eligible: true, needsConversation: false })
    expect(themeEligibility(who('Shopkeeper', 'merchant'))).toMatchObject({ eligible: true })
    expect(themeEligibility(who('Mira', 'npc'))).toMatchObject({ eligible: true })
    expect(themeEligibility(who('Weary Traveller', 'npc'))).toMatchObject({ eligible: false, reason: 'no proper name' })
    expect(themeEligibility(who('Brannoc', 'ally'))).toMatchObject({ eligible: true })
    expect(themeEligibility(who('Giant Rat', 'enemy', 'rat'))).toMatchObject({ eligible: false, reason: 'minor enemy' })
    expect(themeEligibility(who('Captain Vex', 'enemy'))).toMatchObject({ eligible: true, needsConversation: true })
  })
})

describe('when a theme is requested (M9)', () => {
  const spoke = (characterId: string): ResolvedEvent => ({ type: 'character_spoke', summary: 'x', characterId, name: 'x', line: 'Hello there', emotion: null, to: 'player', toName: null }) as ResolvedEvent
  const attacked = (targetId: string): ResolvedEvent => ({ type: 'attack', summary: 'x', attackerId: 'player', targetId }) as unknown as ResolvedEvent

  it('only characters the player dealt with, eligible, without a theme yet', () => {
    let w = newWorld()
    const mira = spawn(w, { name: 'Mira', role: 'npc', hostile: false, species: 'human' })
    w = mira.world
    const rat = spawn(w, { name: 'Giant Rat', role: 'enemy', hostile: true, species: 'rat' })
    w = rat.world
    const quiet = spawn(w, { name: 'Oswin', role: 'npc', hostile: false, species: 'human' })
    w = quiet.world
    expect(themeRequestCandidates(w, []).map((c) => c.name)).toEqual([])
    expect(themeRequestCandidates(w, [spoke(mira.id), attacked(rat.id)]).map((c) => c.name)).toEqual(['Mira'])
    // addressed / examined counts as dealing with them
    expect(themeRequestCandidates(w, [], { examined: quiet.id }).map((c) => c.name)).toEqual(['Oswin'])
    // already has a current theme
    w.characters[mira.id]!.themeId = 't1'
    w.characters[mira.id]!.themeVersion = THEME_PIPELINE_VERSION
    expect(themeRequestCandidates(w, [spoke(mira.id)])).toEqual([])
  })

  it('M14: a theme from before the short stings (no version) counts as none and is replaced', () => {
    const mira = spawn(newWorld(), { name: 'Mira', role: 'npc', hostile: false, species: 'human' })
    const c = mira.world.characters[mira.id]!
    c.themeId = 'old-loop'
    c.themeSongUrl = 'https://x/old.mp3'
    expect(themeIsCurrent(c)).toBe(false)
    expect(themeRequestCandidates(mira.world, [spoke(mira.id)]).map((x) => x.name)).toEqual(['Mira'])
    c.themeVersion = THEME_PIPELINE_VERSION
    expect(themeIsCurrent(c)).toBe(true)
    expect(themeIsCurrent({ themeId: null, themeVersion: THEME_PIPELINE_VERSION })).toBe(false)
    // An old save's character (no themeVersion field) still parses.
    const { themeVersion: _v, ...old } = c
    expect(CharacterSchema.parse(old).themeVersion).toBeUndefined()
  })

  it('a named enemy needs a conversation, a fight is not enough', () => {
    const vex = spawn(newWorld(), { name: 'Captain Vex', role: 'enemy', hostile: true, species: 'human' })
    expect(themeRequestCandidates(vex.world, [attacked(vex.id)])).toEqual([])
    expect(themeRequestCandidates(vex.world, [spoke(vex.id)]).map((c) => c.name)).toEqual(['Captain Vex'])
  })

  it('involvement reads speech, trust, trades and fights', () => {
    const inv = involvementOf([spoke('a'), attacked('b')], { to: 'c' })
    expect([...inv.talk].sort()).toEqual(['a', 'c'])
    expect([...inv.fight]).toEqual(['b'])
  })
})
