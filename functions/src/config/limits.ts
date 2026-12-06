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
