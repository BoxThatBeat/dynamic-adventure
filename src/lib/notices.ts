import type { EventOf, PlayerStat, ResolvedEvent } from '@adventure/shared'

/**
 * Notices (M12): every change to the player's health, max health, gold or a stat, and every item
 * that is spent or breaks, as a short line naming the cause ("−3 health: the falling beam",
 * "+5 gold: the reward for The Lost Satchel", "The vial is spent"). They are interface, so numbers
 * are fine here (the narration stays number-free). Shown as toasts while playing and as lines under
 * each log entry, always (not only with the dice setting on).
 */

export type NoticeTone = 'gain' | 'loss' | 'growth' | 'item'

export interface Notice {
  key: string
  text: string
  tone: NoticeTone
}

const WORDS: Record<PlayerStat, string> = { hp: 'health', maxHp: 'max health', gold: 'gold', might: 'might', agility: 'agility', wits: 'wits', armor: 'armour' }

const signed = (n: number) => `${n > 0 ? '+' : '−'}${Math.abs(n)}`

type Change = EventOf<'player_changed'>

/**
 * The notices of one log entry, in order. Changes with the same number, kind and cause are added
 * up (three blows from the same goblin are one "−7 health: the Goblin's club"); a max-health growth
 * carries its health rise, so that rise gets no notice of its own.
 */
export function noticesOf(events: readonly ResolvedEvent[], keyPrefix = ''): Notice[] {
  const groups = new Map<string, { first: number; change: Change; delta: number }>()
  const items: { at: number; notice: Omit<Notice, 'key'> }[] = []
  events.forEach((e, i) => {
    if (e.type === 'player_changed') {
      if (e.kind === 'growth' && e.stat === 'hp') return
      const id = `${e.stat}|${e.kind}|${e.cause}`
      const g = groups.get(id)
      if (g) g.delta += e.delta
      else groups.set(id, { first: i, change: e, delta: e.delta })
    } else if (e.type === 'item_removed' && (e.cause === 'consumed' || e.cause === 'broken')) {
      items.push({ at: i, notice: { text: e.cause === 'broken' ? `${e.itemName} broke` : `${e.itemName} is spent`, tone: 'item' } })
    }
  })
  const changes = [...groups.values()]
    .filter((g) => g.delta !== 0)
    .map((g) => ({ at: g.first, notice: changeNotice(g.change, g.delta) }))
  return [...changes, ...items].sort((a, b) => a.at - b.at).map(({ at, notice }) => ({ key: `${keyPrefix}${at}`, ...notice }))
}

function changeNotice(e: Change, delta: number): Omit<Notice, 'key'> {
  const amount = `${signed(delta)} ${WORDS[e.stat]}`
  if (e.kind === 'growth') return { text: `You grew stronger: ${amount} (${e.cause})`, tone: 'growth' }
  return { text: `${amount}: ${e.cause}`, tone: delta > 0 ? 'gain' : 'loss' }
}

// ---------------------------------------------------------------- toasts

/** Every toast over the scene: quest changes (M11), notices (M12) and warnings (a rejected input). */
export type ToastTone = 'new' | 'progress' | 'done' | 'lost' | NoticeTone | 'warn'

export interface GameToast {
  key: string
  text: string
  tone: ToastTone
}

/** The toast text for a rejected input (M12 reject_input), exactly as the owner asked. */
export const INPUT_REJECTED_TOAST = 'Input rejected — please allow the storyteller to direct the story.'
