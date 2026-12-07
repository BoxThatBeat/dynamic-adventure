import { ACCESS_DENIALS, ERROR_REASONS, type AccessDenial } from '@adventure/shared'

/**
 * Mid-session "you are not on the guest list" signal. Every callable wrapper in src/api.ts
 * reports a `not_invited` refusal here (access removed while playing); <AccessGate> listens and
 * swaps the game for the not-invited screen, which unmounts every listener.
 */
type Listener = (denial: AccessDenial) => void

const listeners = new Set<Listener>()

export function onNotInvited(listener: Listener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** True (and listeners told) if `err` is a callable error with reason `not_invited`. */
export function reportIfNotInvited(err: unknown): boolean {
  const details = (err as { details?: { reason?: unknown; denial?: unknown } } | null)?.details
  if (details?.reason !== ERROR_REASONS.notInvited) return false
  const denial = ACCESS_DENIALS.find((d) => d === details.denial) ?? 'not_invited'
  for (const listener of [...listeners]) listener(denial)
  return true
}
