import { DAILY_TURN_LIMIT } from '../config/limits'

/** `users/{uid}.quota`: LLM-backed actions taken on one UTC day. */
export interface TurnQuota {
  day: string
  turns: number
}

export function utcDay(nowMs: number): string {
  return new Date(nowMs).toISOString().slice(0, 10)
}

function readQuota(raw: unknown): TurnQuota | null {
  if (!raw || typeof raw !== 'object') return null
  const q = raw as Partial<TurnQuota>
  return typeof q.day === 'string' && typeof q.turns === 'number' ? { day: q.day, turns: q.turns } : null
}

/** Count one more turn today, or report that the daily limit is reached. Resets each UTC day. */
export function consumeQuota(
  raw: unknown,
  nowMs: number,
  limit = DAILY_TURN_LIMIT,
): { ok: true; quota: TurnQuota } | { ok: false; quota: TurnQuota } {
  const day = utcDay(nowMs)
  const current = readQuota(raw)
  const used = current && current.day === day ? current.turns : 0
  if (used >= limit) return { ok: false, quota: { day, turns: used } }
  return { ok: true, quota: { day, turns: used + 1 } }
}

/** Give one turn back (failed turn). Only refunds within the same day. */
export function refundQuota(raw: unknown, day: string): TurnQuota | null {
  const current = readQuota(raw)
  if (!current || current.day !== day || current.turns <= 0) return null
  return { day, turns: current.turns - 1 }
}
