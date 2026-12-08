import type { Adventure, Character, EndingOutcome, Room } from './game/state'
import type { TurnRecord } from './game/turn'

/**
 * Adventure recap (M7): the stats of a finished adventure and its epilogue entry, computed from
 * the turn log plus the final rooms and characters. Pure and deterministic, so the client builds
 * the end screen from data that is already stored (no model call). (M15: the key-scene selection
 * that fed the postcard was removed with it; the storybook is in ./storybook.ts.)
 */

export const OUTCOME_TITLES: Record<EndingOutcome, string> = {
  victory: 'Victory',
  bittersweet: 'A bittersweet end',
  tragedy: 'A tragic end',
  defeat: 'Defeated',
}

// ---------------------------------------------------------------- stats

export interface AdventureStats {
  /** Story turns (typed or tapped inputs; direct actions and combat rounds don't count). */
  turns: number
  /** Rooms the player entered. */
  rooms: number
  /** Characters who appeared. */
  characters: number
  fights: number
  crafts: number
  deaths: number
}

/**
 * Stats for the end screen. Rooms and characters come from the final docs when
 * given (exact even with an incomplete log); fights and crafts are counted in the log.
 */
export function adventureStats(
  adventure: Pick<Adventure, 'turn' | 'player'>,
  turns: readonly TurnRecord[],
  rooms?: Readonly<Record<string, Room>>,
  characters?: Readonly<Record<string, Character>>,
): AdventureStats {
  const events = turns.flatMap((t) => t.events)
  const entered = new Set<string>()
  for (const e of events) {
    if (e.type === 'room_created' && e.fromRoomId === null) entered.add(e.roomId)
    if (e.type === 'moved') entered.add(e.toRoomId)
  }
  const met = new Set(events.flatMap((e) => (e.type === 'character_spawned' ? [e.characterId] : [])))
  const roomDocs = rooms ? Object.values(rooms) : []
  return {
    turns: adventure.turn,
    rooms: roomDocs.length ? Math.max(roomDocs.filter((r) => r.visits > 0).length, entered.size) : entered.size,
    characters: characters ? Math.max(Object.keys(characters).length, met.size) : met.size,
    fights: events.filter((e) => e.type === 'combat_started').length,
    crafts: events.filter((e) => e.type === 'item_crafted').length,
    deaths: adventure.player.deaths,
  }
}

/** The log entry that ended the adventure (its narration is the epilogue), if loaded. */
export function endingEntry(turns: readonly TurnRecord[]): TurnRecord | null {
  for (let i = turns.length - 1; i >= 0; i--) if (turns[i]!.events.some((e) => e.type === 'adventure_ended')) return turns[i]!
  return null
}
