import { ACCESS_NAME_MAX, cleanAccessText, type AccessRequestSummary } from '@adventure/shared'
import { z } from 'zod'
import { ACCESS_REQUEST_COOLOFF_MS } from '../config/limits'
import { utcDay } from '../game/quota'

/**
 * M19 — access requests (`accessRequests/{uid}`, server-only) and the counters behind their caps
 * (`accessMeta/requests`). One request per account, keyed by uid; it carries the verified address
 * the request was made under, which is what an approval is written for (`allowlist/{email}` with
 * that `uid`, see access/allowlist.ts).
 */

export const ACCESS_REQUEST_STATUSES = ['pending', 'approved', 'declined', 'revoked'] as const

export const StoredRequestSchema = z.object({
  uid: z.string(),
  email: z.string(),
  name: z.string().nullable(),
  note: z.string(),
  status: z.enum(ACCESS_REQUEST_STATUSES),
  createdAtMs: z.number(),
  updatedAtMs: z.number(),
  decidedAtMs: z.number().nullable(),
  decidedBy: z.string().nullable(),
})
export type StoredRequest = z.infer<typeof StoredRequestSchema>

export function parseRequest(data: unknown): StoredRequest | null {
  const parsed = StoredRequestSchema.safeParse(data)
  return parsed.success ? parsed.data : null
}

/**
 * What the sender is told about their request. An approved request is not reported (they are let
 * in; if they are not, e.g. the script removed them, they may simply ask again).
 */
export function requestSummary(r: StoredRequest | null): AccessRequestSummary | null {
  if (!r || r.status === 'approved') return null
  if (r.status === 'pending') return { status: 'pending', createdAtMs: r.createdAtMs, decidedAtMs: null, retryAtMs: null }
  const decided = r.decidedAtMs ?? r.updatedAtMs
  return { status: r.status, createdAtMs: r.createdAtMs, decidedAtMs: decided, retryAtMs: decided + ACCESS_REQUEST_COOLOFF_MS }
}

/** Declined or revoked, and the cool-off has not run out yet. */
export function inCoolOff(r: StoredRequest | null, nowMs: number): boolean {
  const s = requestSummary(r)
  return !!s && s.retryAtMs !== null && nowMs < s.retryAtMs
}

/** `accessMeta/requests`: requests made today (all accounts together) and requests waiting. */
export interface RequestCounters {
  day: string
  createdToday: number
  pending: number
}

export function readCounters(data: unknown, nowMs: number): RequestCounters {
  const d = (data ?? {}) as Partial<RequestCounters>
  const day = utcDay(nowMs)
  const count = (n: unknown) => (typeof n === 'number' && n > 0 ? Math.floor(n) : 0)
  return { day, createdToday: d.day === day ? count(d.createdToday) : 0, pending: count(d.pending) }
}

/** The requester's Google display name from the ID token, cleaned like any untrusted text. */
export function requesterName(token: unknown): string | null {
  const name = (token as { name?: unknown } | undefined)?.name
  if (typeof name !== 'string') return null
  return cleanAccessText(name, ACCESS_NAME_MAX) || null
}
