import { MEMORY } from './balance'
import type { ResolvedEvent } from './events'
import { PLAYER_ID, type Character, type World } from './state'
import { cloneJson, truncate } from './util'

/**
 * Character memory (M4), pure. Every story turn a character takes part in leaves one short note
 * on them (`Character.notes`); the orchestrator sees memory + notes in its context. When the
 * player leaves the character (or notes pile up) the server folds the notes into `memory` with
 * one cheap summary call and applies it through `update_character_memory` (which clears the
 * notes). So an encounter of any length costs at most one extra call per character.
 */

export interface EncounterInput {
  /** Story turn the notes belong to. */
  turn: number
  /** What the player typed (or the text equivalent of a tapped hotspot). */
  input: string
  /** Character the player addressed directly (Reply / Talk), if any. */
  to: string | null
  /** Character the player tapped to look at closely (Examine), if any. */
  examined?: string | null
  events: readonly ResolvedEvent[]
}

const quote = (text: string, max: number) => `"${truncate(text.replace(/\s+/g, ' ').trim(), max)}"`

/** What each character did or had done to them this turn, in plain words (no numbers). */
function encounterParts(world: World, enc: EncounterInput): Map<string, string[]> {
  const parts = new Map<string, string[]>()
  const add = (id: string | null | undefined, text: string) => {
    if (!id || id === PLAYER_ID) return
    const list = parts.get(id) ?? []
    if (!list.includes(text)) list.push(text)
    parts.set(id, list)
  }
  if (enc.to) add(enc.to, 'the player spoke to them directly')
  if (enc.examined) add(enc.examined, 'the player looked them over closely')
  for (const e of enc.events) {
    switch (e.type) {
      case 'character_spoke':
        add(e.characterId, e.to && e.to !== PLAYER_ID ? `told ${e.toName ?? 'someone'} ${quote(e.line, 80)}` : `said ${quote(e.line, 90)}`)
        break
      case 'trust_changed':
        add(e.characterId, `${e.after >= e.before ? 'warmed to the player' : 'grew wary of the player'} (${truncate(e.reason, 60)})`)
        break
      case 'item_received':
        if (e.from === 'character') add(e.fromId, `gave the player ${e.item.name}${e.pricePaid ? ` for ${e.pricePaid} gold` : ''}`)
        break
      case 'item_removed':
        if (e.toCharacterId) add(e.toCharacterId, `got ${e.itemName} from the player${e.payment ? ` for ${e.payment} gold` : ''}`)
        break
      case 'attack':
        if (e.attackerId === PLAYER_ID) add(e.targetId, 'was attacked by the player')
        else if (e.targetId === PLAYER_ID) add(e.attackerId, 'fought the player')
        break
      case 'healed':
        if (e.targetId !== PLAYER_ID) add(e.targetId, `was healed (${truncate(e.source, 40)})`)
        break
      default:
        break
    }
  }
  // Only characters that still exist and are in play keep notes.
  for (const id of [...parts.keys()]) if (world.characters[id]?.status !== 'active') parts.delete(id)
  return parts
}

/**
 * Append this turn's encounter notes to the characters involved (bounded), and drop notes of
 * characters who left the story (nobody will ask them again). Returns the same world object if
 * nothing changed.
 */
export function noteEncounters(world: World, enc: EncounterInput): { world: World; noted: string[] } {
  const parts = encounterParts(world, enc)
  const stale = Object.values(world.characters).filter((c) => c.status !== 'active' && c.notes.length > 0)
  if (!parts.size && !stale.length) return { world, noted: [] }
  const next = cloneJson(world)
  for (const c of stale) next.characters[c.id]!.notes = []
  const input = enc.input.trim() ? `player: ${quote(enc.input, 70)}; ` : ''
  for (const [id, list] of parts) {
    const c = next.characters[id]!
    const note = truncate(`T${enc.turn}: ${input}${list.join('; ')}`, MEMORY.noteMaxChars)
    c.notes = [...c.notes, note].slice(-MEMORY.maxNotes)
  }
  return { world: next, noted: [...parts.keys()] }
}

/**
 * Characters whose notes should be summarised now: the player is no longer with them (moved on,
 * fled, they were sent elsewhere) or enough notes piled up. Oldest encounters first, at most
 * MEMORY.maxSummariesPerTurn.
 */
export function memoryDue(world: World): Character[] {
  if (world.adventure.status !== 'active') return []
  const here = world.adventure.currentRoomId
  return Object.values(world.characters)
    .filter((c) => c.status === 'active' && c.notes.length > 0 && (c.roomId !== here || c.notes.length >= MEMORY.summariseAfterNotes))
    .sort((a, b) => noteTurn(a) - noteTurn(b) || a.id.localeCompare(b.id))
    .slice(0, MEMORY.maxSummariesPerTurn)
}

function noteTurn(c: Character): number {
  return Number(/^T(\d+):/.exec(c.notes[0] ?? '')?.[1] ?? 0)
}

/** Deterministic fallback summary (memory + notes squeezed into the bound), e.g. for tests and the demo. */
export function naiveMemorySummary(c: Pick<Character, 'memory' | 'notes'>): string {
  const joined = [c.memory.trim(), ...c.notes.map((n) => n.replace(/^T\d+: /, ''))].filter(Boolean).join(' | ')
  return joined.length <= MEMORY.maxChars ? joined : `…${joined.slice(joined.length - MEMORY.maxChars + 1)}`
}
