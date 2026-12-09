import type { KeyProblem } from '@adventure/shared'

/**
 * Reading Gemini API errors (M18) for players' own keys, and scrubbing secrets out of any error
 * text before it is logged, stored or returned.
 *
 * The Google Gen AI SDK throws `ApiError { status, message }` whose message carries the JSON
 * error body, e.g. 400 INVALID_ARGUMENT with ErrorInfo reason API_KEY_INVALID ("API key not
 * valid. Please pass a valid API key."), 403 PERMISSION_DENIED (API disabled, key restricted or
 * reported as leaked), 429 RESOURCE_EXHAUSTED with the quota metric and limit (a free-tier key
 * asking for a model without a free tier gets "limit: 0"; seen live on 2026-12-06 for every image
 * model and Lyria). Network trouble arrives as a TypeError ("fetch failed"), an abort/timeout,
 * or a 5xx.
 */

/**
 * What a failed call tells us about the key: a KeyProblem, transient trouble, or nothing known.
 * Codes per the official error table (aistudio.google.com/docs/api-errors, read 2026-12-08):
 * 400 API_KEY_INVALID, 402 Prepay credits used up, 403 wrong/blocked/leaked key or
 * FREE_TIER_VERIFICATION_REQUIRED, 429 RESOURCE_EXHAUSTED; 401 ACCESS_TOKEN_TYPE_UNSUPPORTED is
 * reported for auth keys sent the wrong way.
 */
export type CallTrouble = KeyProblem | 'network' | 'other'

const statusOf = (err: unknown): number | null => {
  const s = (err as { status?: unknown; code?: unknown } | null)?.status ?? (err as { code?: unknown } | null)?.code
  return typeof s === 'number' ? s : null
}

const textOf = (err: unknown): string => {
  if (err instanceof Error) return `${err.name}: ${err.message}`
  return typeof err === 'string' ? err : ''
}

/** The key itself is not accepted: Google will refuse every call with it. */
const INVALID_KEY = /API_KEY_INVALID|ACCESS_TOKEN_TYPE_UNSUPPORTED|reported as leaked|API key not valid|API_KEY_EXPIRED|API key expired|API key.{0,40}(?:leaked|suspended|revoked|deleted)|CONSUMER_SUSPENDED|SERVICE_DISABLED|API_KEY_SERVICE_BLOCKED|has not been used in project .{0,80} or it is disabled/i
const BILLING = /BILLING_DISABLED|billing (?:is )?(?:not )?(?:enabled|disabled|required)|enable billing|requires? (?:a )?billing|billing account|FREE_TIER_NOT_SUPPORTED|not available (?:on|in) the free tier|paid tier/i
const ZERO_LIMIT = /limit:\s*0\b|free_tier[^,]{0,80},\s*limit:\s*0/i
const NETWORK = /fetch failed|ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|socket hang up|network|timed out|AbortError|TimeoutError|aborted/i

/**
 * Classify an error from a model call or the key check. Order matters: an invalid key first (it
 * explains everything else), then billing, then quota (a zero limit means "not on this tier").
 */
export function classifyCallError(err: unknown): CallTrouble {
  const status = statusOf(err)
  const text = textOf(err)
  if (INVALID_KEY.test(text) || status === 401) return 'invalid'
  // 402: the Prepay balance of the key's billing account is used up (docs: api-errors, 2026-12-08).
  if (status === 402 || BILLING.test(text)) return 'billing'
  if (status === 429 || /RESOURCE_EXHAUSTED|quota/i.test(text)) return ZERO_LIMIT.test(text) ? 'free_tier' : 'quota'
  if (status === 403 || /PERMISSION_DENIED/.test(text)) return 'denied'
  if ((status !== null && status >= 500) || NETWORK.test(text) || /\b(?:500|502|503|504)\b|UNAVAILABLE|INTERNAL|high demand/.test(text)) return 'network'
  return 'other'
}

/** Anything that looks like a Google API key ("AIza…" standard keys, "AQ.…" auth keys), wherever it appears. */
const GOOGLE_KEY_SHAPE = /AIza[0-9A-Za-z_-]{10,}|\bAQ\.[0-9A-Za-z._~+/=-]{10,}/g
/** `key=…` / `x-goog-api-key: …` style fragments (URLs, header dumps). */
const KEY_PARAM = /((?:[?&]|\b)(?:key|api[_-]?key|x-goog-api-key)["']?\s*[=:]\s*["']?)[^\s&"',}]+/gi

export const REDACTED = '[redacted]'

/**
 * Remove secrets from text: every exact occurrence of the given secrets (and of any 12+ character
 * run of them, in case one is cut or wrapped), anything shaped like a Google API key, and
 * `key=` / API-key header values. Used on every error message that might hold request details
 * before it is logged, stored on a document or sent to a client.
 */
export function redact(text: string, secrets: readonly string[] = []): string {
  let out = text
  for (const secret of secrets) {
    if (!secret || secret.length < 8) continue
    out = out.split(secret).join(REDACTED)
    // Long fragments (a key split across lines, or truncated by a log line limit).
    for (let len = Math.min(secret.length - 1, 24); len >= 12; len -= 4) {
      for (let i = 0; i + len <= secret.length; i += 4) out = out.split(secret.slice(i, i + len)).join(REDACTED)
    }
  }
  return out.replace(GOOGLE_KEY_SHAPE, REDACTED).replace(KEY_PARAM, `$1${REDACTED}`)
}
