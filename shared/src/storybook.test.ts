import { describe, expect, it } from 'vitest'
import { GetStorybookResponseSchema, StorybookDocSchema, roomPictures, storyChapters, storyVisits } from './storybook'
import { Story, fullStory } from './game/__tests__/story'
import { patch } from './game/__tests__/fixtures'

/** A story that goes square → lane → back to the square → the lane again → up to the bell tower. */
function wanderingStory(): { s: Story; square: string; lane: string; stair: string } {
  const s = new Story()
  // Each step is a story turn, as in play (the fixture's calls do not count turns themselves).
  const step = (...calls: Parameters<Story['calls']>) => {
    s.set((w) => void w.adventure.turn++)
    return s.calls(...calls)
  }
  const square = s.world.adventure.currentRoomId
  step(
    { name: 'create_room', args: { fromExitId: 'north', name: 'Bell Lane', description: 'A lane.', backgroundPrompt: 'a lane', exits: [{ id: 'up', label: 'Tower steps' }] } },
    { name: 'move', args: { exitId: 'north' } },
  )
  const lane = s.world.adventure.currentRoomId
  step({ name: 'move', args: { exitId: 'south' } }) // back to the square
  expect(s.world.adventure.currentRoomId).toBe(square)
  s.narrate('Back in the square, the fountain is still dry.')
  step({ name: 'move', args: { exitId: 'north' } })
  step(
    { name: 'create_room', args: { fromExitId: 'up', name: 'Bell Tower', description: 'Steps into the dark.', backgroundPrompt: 'a tower', exits: [] } },
    { name: 'move', args: { exitId: 'up' } },
  )
  const stair = s.world.adventure.currentRoomId
  step({ name: 'adjust_tension', args: { delta: 1, reason: 'dark' } })
  return { s, square, lane, stair }
}

describe('storybook visit order (M15)', () => {
  it('lists every place once, in the order first reached, with the log entry of the first visit', () => {
    const s = fullStory()
    const visits = storyVisits(s.world.adventure, s.turns, s.world.rooms)
    expect(visits.map((v) => s.world.rooms[v.roomId]!.name)).toEqual(['Village Square', 'Bell Lane'])
    expect(visits[0]!.n).toBe(0)
    expect(visits[1]!.n).toBe(3)
    // M13's firstVisits agrees.
    expect(visits.map((v) => v.roomId)).toEqual(s.world.adventure.firstVisits.map((v) => v.roomId))
  })

  it('a return to an earlier place is told in the chapter it happens in, never as a second chapter', () => {
    const { s, square, lane, stair } = wanderingStory()
    const chapters = storyChapters(s.world.adventure, s.turns, s.world.rooms)
    expect(chapters.map((c) => c.roomId)).toEqual([square, lane, stair])
    // Every entry is told exactly once, in order.
    expect(chapters.flatMap((c) => c.entries.map((e) => e.n))).toEqual(s.turns.map((t) => t.n))
    expect(chapters[1]!.entries.map((e) => e.narration)).toContain('Back in the square, the fountain is still dry.')
    expect(chapters[2]!.entries).toHaveLength(2)
  })

  it('old saves (before M13, no firstVisits) get the same order from the log alone', () => {
    const { s, square, lane, stair } = wanderingStory()
    const old = { ...s.world.adventure, firstVisits: [] }
    expect(storyVisits(old, s.turns, s.world.rooms).map((v) => v.roomId)).toEqual([square, lane, stair])
  })

  it('fills in places a damaged log does not show, from firstVisits and room visits, by story turn', () => {
    const { s, square, lane, stair } = wanderingStory()
    // Both entries that walked into the lane are lost: firstVisits still knows it.
    const damaged = s.turns.filter((t) => !t.events.some((e) => e.type === 'moved' && e.toRoomId === lane))
    expect(damaged.length).toBe(s.turns.length - 2)
    const fromFirstVisits = storyVisits(s.world.adventure, damaged, s.world.rooms)
    expect(fromFirstVisits.map((v) => v.roomId)).toEqual([square, lane, stair])
    expect(fromFirstVisits[1]).toMatchObject({ roomId: lane, n: null })
    // Without firstVisits either, the room's own visit count still brings it in (by creation turn).
    const bare = { ...s.world.adventure, firstVisits: [] }
    expect(storyVisits(bare, damaged, s.world.rooms).map((v) => v.roomId).sort()).toEqual([square, lane, stair].sort())
    // A room that was never entered is not a place the player saw; a deleted room is dropped.
    const unseen = patch(s.world, (w) => {
      w.rooms[lane]!.visits = 0
    })
    expect(storyVisits(bare, damaged, unseen.rooms).map((v) => v.roomId)).toEqual([square, stair])
    const { [stair]: _gone, ...withoutStair } = s.world.rooms
    expect(storyVisits(s.world.adventure, s.turns, withoutStair).map((v) => v.roomId)).toEqual([square, lane])
    // Nothing readable at all: the room where the story stands.
    expect(storyVisits({ ...bare, currentRoomId: square }, [], { [square]: { ...s.world.rooms[square]!, visits: 0 } })).toEqual([{ roomId: square, n: null, turn: 0 }])
    // A chapter known only without a log entry has no entries; nothing is told twice.
    const chapters = storyChapters(s.world.adventure, damaged, s.world.rooms)
    expect(chapters.map((c) => c.entries.length)).toEqual([expect.any(Number), 0, 2])
    expect(chapters.flatMap((c) => c.entries.map((e) => e.n))).toEqual(damaged.map((t) => t.n))
  })
})

describe('storybook pictures (M15)', () => {
  it('prefers the final scarred picture, then earlier links, per orientation; never-drawn orientations are empty', () => {
    const { s, lane } = wanderingStory()
    const room = patch(s.world, (w) => {
      const r = w.rooms[lane]!
      r.background.variants.landscape = {
        assetId: 'base-l',
        scars: [
          { scarId: 's1', assetId: 'scar-1-l' },
          { scarId: 's2', assetId: null }, // never drawn (failed): skipped
          { scarId: 's3', assetId: 'scar-3-l' },
        ],
      }
      r.background.variants.portrait = null
    }).rooms[lane]!
    expect(roomPictures(room)).toEqual({ landscape: ['scar-3-l', 'scar-1-l', 'base-l'], portrait: [] })
  })
})

describe('storybook schemas (M15)', () => {
  it('a stored book and a response parse', () => {
    const book = {
      version: 1,
      status: 'ready',
      claim: null,
      passages: [{ roomId: 'room-1', roomName: 'Village Square', text: 'Mara began here.', filled: false }],
      source: 'model',
      model: 'gemini-x',
      logSeq: 12,
      createdAtMs: 1,
      updatedAtMs: 2,
    }
    expect(StorybookDocSchema.parse(book)).toEqual(book)
    expect(StorybookDocSchema.safeParse({ ...book, passages: [{ ...book.passages[0], text: '' }] }).success).toBe(false)
    const res = {
      storybook: { title: 'T', playerName: 'Mara', preset: 'fantasy', outcome: 'victory', source: 'model', createdAtMs: 1, passages: [{ roomId: 'room-1', roomName: 'Village Square', text: 'x', pictures: { portrait: [], landscape: ['a'] } }] },
      cached: true,
    }
    expect(GetStorybookResponseSchema.parse(res)).toEqual(res)
  })
})
