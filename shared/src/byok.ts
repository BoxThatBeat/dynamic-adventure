import { z } from 'zod'

/**
 * M18 — bring your own Gemini key. A signed-in Google account that is not on the guest list may
 * store its own Gemini API key and play; every model call made for that player (and for the
 * background jobs of that player's adventures) then uses that key and only that key.
 *
 * The key itself never comes back to a client: the server keeps it encrypted in a collection no
 * client can read (functions/src/byok). Clients are only ever told this summary.
 */

/** What a client may know about a stored key. */
export const KeySummarySchema = z.object({
  /** Last four characters, shown as "••••abcd". */
  last4: z.string().max(4),
  addedAtMs: z.number(),
  /** Last time Google accepted the key (the check on submit, later a successful call). */
  lastValidatedAtMs: z.number(),
  /** `invalid`: Google refused the key during play (deleted, restricted, project suspended). */
  status: z.enum(['valid', 'invalid']),
  /** The last thing that went wrong with it that the player should know about, if any. */
  problem: z.enum(['free_tier', 'billing', 'quota', 'denied']).nullable(),
})
export type KeySummary = z.infer<typeof KeySummarySchema>

/**
 * Why a call on a player's own key failed, as told to the client (`details.problem` with
 * `details.reason = 'gemini_key'`, and `AssetDoc.problem` for pictures):
 *  - `invalid`   Google refused the key itself (wrong, deleted, expired, API disabled).
 *  - `billing`   the key's project needs billing turned on for this.
 *  - `free_tier` the key is on the free tier, which has no pictures or music (limit 0).
 *  - `quota`     the key's project ran out of quota (rate or daily limit).
 *  - `denied`    Google refused this one request for the key's project (e.g. a model it may not use).
 */
export const KEY_PROBLEMS = ['invalid', 'billing', 'free_tier', 'quota', 'denied'] as const
export type KeyProblem = (typeof KEY_PROBLEMS)[number]

/** Longest input the key-submission callable accepts (real keys are about 40 characters). */
export const MAX_KEY_INPUT = 200

export type KeyFormatCheck = { ok: true; key: string } | { ok: false; message: string }

/**
 * Cheap shape check before anything is sent to Google (client and server run the same one). It
 * only refuses what cannot be a key; the real check is the free list-models call. Google's docs
 * (read 2026-12-08) document no key format: older AI Studio keys are 39 characters starting with
 * "AIza"; since 2026-05-28 AI Studio makes "auth keys", reported (forum, not docs) to start with
 * "AQ.". So no prefix or exact length is required here: printable key characters only, between
 * 20 and MAX_KEY_INPUT long. Whitespace (a copy-paste accident) is removed first.
 */
export function checkGeminiKeyFormat(raw: string): KeyFormatCheck {
  const key = raw.replace(/\s+/g, '')
  if (!key) return { ok: false, message: 'Paste your Gemini API key first.' }
  if (key.length > MAX_KEY_INPUT) return { ok: false, message: 'That is far too long for a Gemini API key. Copy just the key itself.' }
  if (!/^[A-Za-z0-9._~+/=-]+$/.test(key)) {
    return { ok: false, message: 'That doesn’t look like a Gemini API key: a key is letters, digits and a few symbols such as “-”, “_” and “.”. Copy just the key, without quotes.' }
  }
  if (key.length < 20) return { ok: false, message: 'That is too short to be a whole Gemini API key. Copy it again from Google AI Studio.' }
  return { ok: true, key }
}

/** "••••abcd" */
export function maskedKey(last4: string): string {
  return `••••${last4}`
}

// ---------------------------------------------------------------- callables

/** Store (or replace) the caller's own key after Google accepted it. */
export const SetGeminiKeyRequestSchema = z.object({ key: z.string().max(MAX_KEY_INPUT) }).strict()
export type SetGeminiKeyRequest = z.infer<typeof SetGeminiKeyRequestSchema>

/**
 * Why a submitted key was not stored:
 *  - `format`  it cannot be a key (checked before calling Google);
 *  - `invalid` Google says the key is not valid;
 *  - `network` Google could not be asked (try again; nothing counted against the player);
 *  - `attempts` too many refused keys today (`resetsAtMs`).
 */
export const KEY_REJECTIONS = ['format', 'invalid', 'network', 'attempts'] as const
export type KeyRejection = (typeof KEY_REJECTIONS)[number]

export const SetGeminiKeyResponseSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('saved'), key: KeySummarySchema }),
  z.object({ status: z.literal('rejected'), problem: z.enum(KEY_REJECTIONS), message: z.string(), resetsAtMs: z.number().nullable() }),
])
export type SetGeminiKeyResponse = z.infer<typeof SetGeminiKeyResponseSchema>

export const RemoveGeminiKeyRequestSchema = z.object({}).strict()
export type RemoveGeminiKeyRequest = z.infer<typeof RemoveGeminiKeyRequestSchema>

export const RemoveGeminiKeyResponseSchema = z.object({ ok: z.literal(true), removed: z.boolean() })
export type RemoveGeminiKeyResponse = z.infer<typeof RemoveGeminiKeyResponseSchema>
