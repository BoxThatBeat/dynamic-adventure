import {
  currentMilestone,
  objectivesOf,
  primaryOf,
  protectedItems,
  type Adventure,
  type EventOf,
  type Gate,
  type Objective,
  type TurnRecord,
} from '@adventure/shared'

/**
 * Client views of the objectives (M11): what the journal shows, the toasts a new log entry
 * raises, and which hotbar items a quest needs. Every word here is in-fiction (M10): no numbers,
 * no mechanics; progress is ticks.
 */

export interface JournalStep {
  id: string
  label: string
  state: Gate['state']
}

export interface JournalQuest {
  id: string
  title: string
  description: string
  status: Objective['status']
  /** Steps of the current chapter (the primary) or of the side quest. */
  steps: JournalStep[]
  /** Keep-alive conditions, shown from the start (no hidden fail states). */
  warnings: string[]
  giver: string | null
  reward: string | null
  /** Why it failed or passed by, in story words. */
  closedReason: string | null
}

export interface JournalView {
  main: JournalQuest | null
  active: JournalQuest[]
  past: JournalQuest[]
}

function quest(o: Objective, act: Adventure['act'], names: Readonly<Record<string, string>>): JournalQuest {
  const m = currentMilestone(o, act) ?? o.steps.at(-1) ?? null
  return {
    id: o.id,
    title: o.title,
    description: o.description,
    status: o.status,
    steps: (m?.gates ?? []).map((g) => ({ id: g.id, label: g.label, state: g.state })),
    warnings: o.status === 'active' ? o.failConditions.map((f) => f.label) : [],
    giver: o.giverCharacterId ? (names[o.giverCharacterId] ?? null) : null,
    reward: o.reward?.label || null,
    closedReason: o.closedReason,
  }
}

export function journalView(adv: Pick<Adventure, 'objectives' | 'act'>, names: Readonly<Record<string, string>> = {}): JournalView {
  const primary = primaryOf(adv)
  const sides = objectivesOf(adv).filter((o) => o.kind === 'secondary')
  return {
    main: primary ? quest(primary, adv.act, names) : null,
    active: sides.filter((o) => o.status === 'active').map((o) => quest(o, adv.act, names)),
    // Newest first.
    past: sides
      .filter((o) => o.status !== 'active')
      .sort((a, b) => (b.closedTurn ?? 0) - (a.closedTurn ?? 0))
      .map((o) => quest(o, adv.act, names)),
  }
}

export function hasObjectives(adv: Pick<Adventure, 'objectives'> | null | undefined): boolean {
  return !!adv && objectivesOf(adv).length > 0
}

/** Hotbar items a quest needs: item id → quest title (no Drop, Combine or Drink for them). */
export function neededItems(adv: Pick<Adventure, 'objectives'> | null | undefined): ReadonlyMap<string, string> {
  if (!adv) return new Map()
  return new Map([...protectedItems(adv)].map(([id, g]) => [id, g.title]))
}

// ---------------------------------------------------------------- toasts

export type ToastTone = 'new' | 'progress' | 'done' | 'lost'

export interface ObjectiveToast {
  key: string
  text: string
  tone: ToastTone
}

/** The toast for one objective change, or null for changes that stay quiet (placed, waived, setback). */
export function toastFor(e: EventOf<'objective_updated'>): Omit<ObjectiveToast, 'key'> | null {
  switch (e.change) {
    case 'added':
      return { text: `${e.objectiveKind === 'primary' ? 'Your quest' : 'New quest'}: ${e.title}`, tone: 'new' }
    case 'progress':
      return { text: e.detail, tone: 'progress' }
    case 'milestone':
      return { text: `A chapter of ${e.title} is behind you`, tone: 'done' }
    case 'completed':
      return { text: `Quest complete: ${e.title}`, tone: 'done' }
    case 'failed':
      return { text: `Quest failed: ${e.title}`, tone: 'lost' }
    case 'expired':
      return { text: `The chance has passed: ${e.title}`, tone: 'lost' }
    default:
      return null
  }
}

/** Toasts raised by a log entry, in order. */
export function objectiveToasts(entry: TurnRecord): ObjectiveToast[] {
  return entry.events.flatMap((e, i) => {
    if (e.type !== 'objective_updated') return []
    const t = toastFor(e)
    return t ? [{ key: `${entry.n}:${i}`, ...t }] : []
  })
}
