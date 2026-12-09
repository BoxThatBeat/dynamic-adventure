import type { TurnVia } from '@adventure/shared'

/**
 * M16 (phone): tapping a highlight on the scene does not play it at once; it puts the action's
 * words in the input ("I examine the rusty lever") for the player to send or edit. The draft
 * remembers where those words came from, so a send of the very same words still counts as that
 * tap (the server marks a used hotspot, M10). Editing the words makes it an ordinary typed turn.
 */
export interface TapDraft {
  /** The words the tap put in the input. */
  text: string
  /** What the tap would have sent (hotspot, examine, or an item used on something). */
  via: TurnVia
}

/** The draft still stands after the input changed to `next` (only while the words are untouched). */
export function keepDraft(draft: TapDraft | null, next: string): TapDraft | null {
  return draft && draft.text === next ? draft : null
}

/**
 * The tap's `via` for sending `text`, or null when it is a typed turn: the words were edited, or an
 * item draft whose item is no longer the selected one.
 */
export function draftVia(draft: TapDraft | null, text: string, usingItemId: string | null): TurnVia | null {
  if (!draft || draft.text.trim() !== text.trim()) return null
  if (draft.via.kind === 'use' && draft.via.itemId !== usingItemId) return null
  return draft.via
}
