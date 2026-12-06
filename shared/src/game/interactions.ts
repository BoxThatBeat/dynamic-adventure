import type { Hotspot } from './state'

/**
 * Text equivalents of scene taps (M4). A tapped hotspot or a character's "Examine" button is
 * submitted as an ordinary story turn with this text, so the orchestrator handles it like typed
 * input (the request also says it came from a tap; see TurnVia in ../api.ts).
 */

const VERB: Record<Hotspot['kind'], string> = {
  exit: 'Go',
  item: 'Take',
  feature: 'Examine',
  character: 'Talk',
}

function bare(label: string): string {
  const t = label.trim().replace(/\s+/g, ' ')
  return t.replace(/^(the|a|an)\s+/i, '') || 'it'
}

/** Short button verb for a hotspot kind ("Examine", "Go", "Take"). */
export function hotspotVerb(kind: Hotspot['kind']): string {
  return VERB[kind]
}

/** "I examine the rusty lever" / "I go through the narrow stair" / "I pick up the brass key". */
export function hotspotActionText(h: Pick<Hotspot, 'kind' | 'label'>): string {
  const thing = bare(h.label)
  switch (h.kind) {
    case 'exit':
      return `I go through the ${thing}`
    case 'item':
      return `I pick up the ${thing}`
    case 'character':
      return `I talk to the ${thing}`
    default:
      return `I examine the ${thing}`
  }
}

/** Text of the "Examine" action on a character. */
export function examineCharacterText(name: string): string {
  return `I take a closer look at ${name.trim() || 'them'}`
}

/**
 * Text of using a selected hotbar item on a target (M5): "I use the coil of rope on the rusty
 * lever" / "I use the tonic on Mira" / "I use the coil of rope". Item names keep their case.
 */
export function useItemText(itemName: string, target?: { label: string; character?: boolean } | null): string {
  const item = bare(itemName)
  if (!target) return `I use the ${item}`
  return `I use the ${item} on ${target.character ? target.label.trim() || 'them' : `the ${bare(target.label)}`}`
}

/** Text of combining two hotbar items (log line of a craft). */
export function combineText(nameA: string, nameB: string): string {
  return `Combine ${nameA.trim()} and ${nameB.trim()}`
}
