import { describe, expect, it } from 'vitest'
import { adventureStats, endingEntry } from './recap'
import { fullStory } from './game/__tests__/story'

describe('adventure stats', () => {
  it('counts turns, rooms entered, characters met, fights, crafts and deaths', () => {
    const s = fullStory()
    const stats = adventureStats(s.world.adventure, s.turns, s.world.rooms, s.world.characters)
    expect(stats).toEqual({ turns: 30, rooms: 2, characters: 2, fights: 1, crafts: 0, deaths: 0 })
    // From the log alone (no docs) the counts agree.
    expect(adventureStats(s.world.adventure, s.turns)).toEqual(stats)
    expect(endingEntry(s.turns)?.n).toBe(s.turns.length - 1)
    expect(endingEntry(s.turns.slice(0, 3))).toBeNull()
  })
})
