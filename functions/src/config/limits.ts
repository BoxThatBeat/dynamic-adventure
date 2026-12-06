/**
 * Server-side limits for the turn loop. The one place to tune them.
 * (MAX_SAVES lives in shared/src/config.ts because the client shows it too.)
 */

/**
 * LLM-backed actions (story turns and new adventures) one player may take per UTC day.
 * Counted in `users/{uid}.quota`; failed turns are refunded.
 */
export const DAILY_TURN_LIMIT = 300

/** Orchestrator rounds per turn: propose → engine → function responses → propose again. */
export const MAX_TOOL_ROUNDS = 4

/** Tool calls applied per turn across all rounds; extra calls are answered as rejected. */
export const MAX_TOOL_CALLS_PER_TURN = 12

/** Recent log entries given to the orchestrator as context. */
export const RECENT_TURNS_IN_CONTEXT = 8

/** A turn lock older than this is considered abandoned (crashed instance) and may be taken over. */
export const TURN_LOCK_TTL_MS = 150_000

/** Function timeout for LLM callables; must stay below TURN_LOCK_TTL_MS. */
export const LLM_CALLABLE_TIMEOUT_SECONDS = 120

/** Hard cap on narration stored per turn. */
export const MAX_NARRATION_CHARS = 4000

// ---------------------------------------------------------------- images (M3)

/**
 * New images (cache misses: generations and edits) one player may cause per UTC day.
 * Counted in `users/{uid}.quota.images`; cache hits are free. At ~$0.034 per image this caps
 * one player at about $2 a day. Over the limit the game keeps going: new assets are stored as
 * `deferred` (placeholders with a message) until a later request or a retry tomorrow.
 */
export const DAILY_IMAGE_LIMIT = 60

/** Generation attempts per asset before retries are refused for ASSET_RETRY_COOLDOWN_MS. */
export const MAX_ASSET_ATTEMPTS = 3

/** After this long, an asset that used up its attempts may be retried again (attempts reset). */
export const ASSET_RETRY_COOLDOWN_MS = 6 * 60 * 60 * 1000

/** A `generating` claim older than this is considered abandoned (crashed instance) and may be retried. */
export const ASSET_CLAIM_TTL_MS = 6 * 60 * 1000

/** Timeout of the generation trigger; must stay below ASSET_CLAIM_TTL_MS. */
export const ASSET_TRIGGER_TIMEOUT_SECONDS = 300

/** Bumping this re-keys every asset (new hashes): use after changing prompts, model or keying. */
export const ASSET_PIPELINE_VERSION = 1
