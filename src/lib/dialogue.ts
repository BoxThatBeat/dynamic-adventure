import { PLAYER_ID, type TurnRecord } from '@adventure/shared'

/** One character's speech in a turn (several `speak` calls by the same character are joined). */
export interface SpeechLine {
  /** Stable per turn and speaker: `${n}:${characterId}` (dismissals are keyed by it). */
  key: string
  n: number
  characterId: string
  name: string
  text: string
  emotion: string | null
  /** Addressed character's name, or null when spoken to the player. */
  toName: string | null
}

/** Speech of one log entry, in speaking order. */
export function speechOf(turn: TurnRecord): SpeechLine[] {
  const byId = new Map<string, SpeechLine>()
  for (const e of turn.events) {
    if (e.type !== 'character_spoke') continue
    const existing = byId.get(e.characterId)
    const toName = e.to && e.to !== PLAYER_ID ? e.toName : null
    if (existing) {
      existing.text = `${existing.text} ${e.line}`
      existing.emotion = e.emotion ?? existing.emotion
      existing.toName = existing.toName ?? toName
    } else {
      byId.set(e.characterId, { key: `${turn.n}:${e.characterId}`, n: turn.n, characterId: e.characterId, name: e.name, text: e.line, emotion: e.emotion, toName })
    }
  }
  return [...byId.values()]
}

/**
 * Lines to show as speech bubbles: those of the latest story entry (typed turn, tap or the
 * opening). Direct actions (drop, combat buttons) do not clear them; the next story turn does.
 */
export function currentSpeech(turns: readonly TurnRecord[]): SpeechLine[] {
  for (let i = turns.length - 1; i >= 0; i--) {
    const t = turns[i]!
    if (t.input.kind !== 'action') return speechOf(t)
  }
  return []
}

/** Character names seen in the log (spawn and speech events), for labelling replies. */
export function characterNames(turns: readonly TurnRecord[]): Record<string, string> {
  const names: Record<string, string> = {}
  for (const t of turns) {
    for (const e of t.events) {
      if (e.type === 'character_spawned' || e.type === 'character_spoke' || e.type === 'character_defeated' || e.type === 'peace_made') names[e.characterId] = e.name
    }
  }
  return names
}

export type NameOf = (id: string) => string

/** "You" for the player, else the character's name (fight log rows). */
export function makeNameOf(names: Record<string, string>): NameOf {
  return (id) => (id === PLAYER_ID ? 'You' : (names[id] ?? 'Someone'))
}
