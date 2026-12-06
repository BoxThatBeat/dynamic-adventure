/**
 * Token-bucket rate limiting (pure). A bucket `{ tokens, atMs }` refills one token every
 * `refillMs` up to `burst`; each call takes one. Stored per player and limit name in
 * `users/{uid}.rate` (see store.ts `userGateTx`).
 */

export interface RateRule {
  burst: number
  refillMs: number
}

export interface RateBucket {
  tokens: number
  atMs: number
}

export type RateResult = { ok: true; bucket: RateBucket } | { ok: false; retryAfterMs: number }

function readBucket(raw: unknown): RateBucket | null {
  if (!raw || typeof raw !== 'object') return null
  const b = raw as Partial<RateBucket>
  return typeof b.tokens === 'number' && typeof b.atMs === 'number' && Number.isFinite(b.tokens) && Number.isFinite(b.atMs) ? { tokens: b.tokens, atMs: b.atMs } : null
}

/** Take one token at `nowMs`, or say how long until one is available. */
export function takeToken(raw: unknown, nowMs: number, rule: RateRule): RateResult {
  const stored = readBucket(raw)
  // A clock that went backwards (or a corrupt value) never locks a player out: treat as full.
  const elapsed = stored ? Math.max(0, nowMs - stored.atMs) : Infinity
  const tokens = stored && stored.atMs <= nowMs ? Math.min(rule.burst, stored.tokens + elapsed / rule.refillMs) : rule.burst
  if (tokens >= 1) return { ok: true, bucket: { tokens: tokens - 1, atMs: nowMs } }
  return { ok: false, retryAfterMs: Math.max(1, Math.ceil((1 - tokens) * rule.refillMs)) }
}

/** "a moment" / "3 seconds" / "2 minutes" for limit messages. */
export function waitPhrase(ms: number): string {
  const s = Math.ceil(ms / 1000)
  if (s <= 1) return 'a moment'
  if (s < 90) return `${s} seconds`
  return `${Math.ceil(s / 60)} minutes`
}

/**
 * Emulator-only relaxation for the browser end-to-end tests (`npm run test:e2e`): when the code
 * runs inside the Functions emulator (`FUNCTIONS_EMULATOR=true`) and `EMULATOR_RATE_LIMIT_BURST`
 * is a positive integer, every bucket may hold at least that many tokens. The refill rate stays
 * as in production, so a bucket that is emptied still refuses calls with the real message and
 * wait (the e2e rate-limit test relies on that). Deployed functions never run in the emulator,
 * so production limits are untouched; unset, behaviour is exactly the production rule.
 */
export function effectiveRule(rule: RateRule, env: Record<string, string | undefined> = process.env): RateRule {
  if (env.FUNCTIONS_EMULATOR !== 'true') return rule
  const raw = env.EMULATOR_RATE_LIMIT_BURST?.trim()
  if (!raw || !/^\d+$/.test(raw)) return rule
  const burst = Number(raw)
  return burst > rule.burst ? { ...rule, burst } : rule
}
