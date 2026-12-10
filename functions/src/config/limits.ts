import { THEME_PIPELINE_VERSION } from '@adventure/shared'

/**
 * Server-side limits for the turn loop. The one place to tune them.
 * (MAX_SAVES lives in shared/src/config.ts because the client shows it too.)
 */

/**
 * LLM-backed actions (story turns and new adventures) one player may take per UTC day.
 * Counted in `users/{uid}.quota`; failed turns are refunded. M13: a long adventure is closed by
 * turn 90 (100 at most with a fight running), so one full adventure always fits with room to spare.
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

/**
 * Model time one story turn or new adventure may use, so the callable always answers (with a
 * clean error and a refund, or with what was already resolved) before LLM_CALLABLE_TIMEOUT_SECONDS
 * kills it mid-call. The first real-model run (2026-12-06, an unbilled key) saw gemini-3.8-flash
 * take 197 s for the setup and 246 s for one orchestrator round.
 */
export const STORY_MODEL_BUDGET_MS = 100_000

/** Of that budget, kept for the narrator: later orchestrator rounds are skipped to leave it. */
export const NARRATOR_RESERVE_MS = 20_000

/**
 * M17: the dedicated storyteller call that writes an overdue fight's foe or the owed trader (both
 * attempts together). It runs before the orchestrator, inside STORY_MODEL_BUDGET_MS: at most this
 * long, so the orchestrator's first round (and the narrator's reserve) always keep at least
 * 100 − 25 − 20 = 55 s. A slow or failed call stages nothing; the debt stays owed for a later turn.
 */
export const CAST_CALL_TIMEOUT_MS = 25_000

/** Hard cap on narration stored per turn. */
export const MAX_NARRATION_CHARS = 4000

// ---------------------------------------------------------------- images (M3)

/**
 * New images (cache misses: generations and edits) one player may cause per UTC day.
 * Counted in `users/{uid}.quota.images`; cache hits are free. At ~$0.035 per image this caps
 * one player at about $3.50 a day. Over the limit the game keeps going: new assets are stored as
 * `deferred` (placeholders with a message) until a later request or a retry tomorrow.
 * M13 (60 → 100): a long adventure needs about 70 new pictures in typical play and about 100 at
 * the worst (every scar and look cap used: see NOTES-FOR-USER.md "M13"), so one full adventure
 * no longer runs into the cap mid-story.
 */
export const DAILY_IMAGE_LIMIT = 100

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

// ---------------------------------------------------------------- short-window rate limits (M8)

/**
 * Per-player burst limits, enforced server-side on every callable (token buckets stored in
 * `users/{uid}.rate.<name>`). `burst` calls may be made at once; one more becomes available
 * every `refillMs`. These stop scripted hammering and runaway clients; normal play never hits
 * them (a story turn takes several seconds anyway). Daily caps above are separate.
 */
export const RATE_LIMITS = {
  /** takeTurn: 5 at once, then one every 3 s (20 a minute). */
  turn: { burst: 5, refillMs: 3_000 },
  /** playerAction (drop, pick up, combat buttons; free, no model call). */
  action: { burst: 12, refillMs: 500 },
  /** M21 tradeItem (buy / sell in the trade panel; free, no model call). */
  trade: { burst: 12, refillMs: 500 },
  /** craftItems. */
  craft: { burst: 5, refillMs: 3_000 },
  /** createAdventure: 2 at once, then one a minute. */
  create: { burst: 2, refillMs: 60_000 },
  /** retryAsset. */
  retryAsset: { burst: 6, refillMs: 5_000 },
  /** speakLine (a turn can bring several lines plus narration). */
  tts: { burst: 12, refillMs: 1_000 },
  /** ensureOrientation (device rotation). */
  orientation: { burst: 6, refillMs: 5_000 },
  /** renameAdventure / deleteAdventure. */
  manage: { burst: 10, refillMs: 2_000 },
  /** updateSettings (toggles). */
  settings: { burst: 20, refillMs: 500 },
  /** getAllowances (settings screen, read-only). */
  allowances: { burst: 6, refillMs: 5_000 },
  /** getStorybook (M15; a stored book answers without a model call, a new one is also capped per day). */
  storybook: { burst: 4, refillMs: 10_000 },
  /**
   * M18 setGeminiKey: reachable by any signed-in Google account (that is how a stranger gets in),
   * so kept tight: 3 at once, then one every 20 s. Stored in `byokAttempts/{uid}.rate` (not
   * `users/{uid}`: someone not let in still gets no user document).
   */
  keySubmit: { burst: 3, refillMs: 20_000 },
} as const satisfies Record<string, { burst: number; refillMs: number }>

export type RateLimitName = keyof typeof RATE_LIMITS

// ---------------------------------------------------------------- voices / TTS (M8)

/**
 * Voice units one player may use per UTC day (`users/{uid}.quota.tts`). A character line costs 1
 * unit; narration costs 1 unit per started 500 characters. Cache hits are free.
 * Cost (gemini-3.8-flash-lite-tts, audio output $6.00 / 1M tokens at 25 tokens per second until
 * 2026-12-31, $12.00 from 2027; see config/models.ts): a typical 3–6 s line is $0.0005–0.001;
 * the worst case per unit (a full 500 characters, about 30 s of speech) is about $0.0045. Over the
 * cap the game goes on silently.
 * M13 (200 → 300): a long adventure of up to ~90 turns with about two lines a turn would run out
 * mid-story at 200 (narration, off by default, adds 1-2 units a turn on top). Worst case now
 * ≈ $1.35 a day ($2.70 at the 2027 price).
 */
export const DAILY_TTS_LIMIT = 300

/** Characters per voice unit (narration is billed per started block). */
export const TTS_CHARS_PER_UNIT = 500

/** Longest text ever sent to the voice model in one clip (narration is capped at 4000 anyway). */
export const MAX_TTS_CHARS = 4000

/** A `generating` voice clip older than this is abandoned (crashed instance) and may be redone. */
export const TTS_CLAIM_TTL_MS = 90_000

/** How long a request waits for another request already generating the same clip. */
export const TTS_WAIT_MS = 25_000

/** Timeout of the speakLine callable. */
export const TTS_CALLABLE_TIMEOUT_SECONDS = 60

/** Bumping this re-keys every voice clip (after changing voices, styles or encoding). */
export const TTS_PIPELINE_VERSION = 1

// ---------------------------------------------------------------- character themes (M9)

/**
 * New character themes (Lyria clips, $0.04 each, see config/models.ts) one player may cause per
 * UTC day (`users/{uid}.quota.music`). Cache hits (the same character prompt in the same preset
 * style, from any player) are free and not counted. Worst case $0.40 per player per day.
 */
export const DAILY_MUSIC_LIMIT = 10

/**
 * New themes one adventure may pay for (`adventure.themesRequested`); worst case $0.32 per
 * adventure. Over either cap no theme is requested and the game simply stays quiet. M13 (5 → 8):
 * a long adventure meets about twice as many characters (the engine's own foes and traders share
 * one cached theme across adventures, so they rarely cost anything).
 */
export const MAX_THEMES_PER_ADVENTURE = 8

/** Generation attempts per theme before it is left failed (a later request after the cooldown may retry). */
export const MAX_THEME_ATTEMPTS = 3

/** After this long a theme that used up its attempts may be tried again (attempts reset). */
export const THEME_RETRY_COOLDOWN_MS = 6 * 60 * 60 * 1000

/** A `generating` claim older than this is abandoned (crashed instance) and may be redone. */
export const THEME_CLAIM_TTL_MS = 6 * 60 * 1000

/** Timeout of the theme generation trigger; must stay below THEME_CLAIM_TTL_MS. */
export const THEME_TRIGGER_TIMEOUT_SECONDS = 300

/**
 * Bumping this re-keys every theme (after changing the prompt builder, model or encoding).
 * 2 (M14): ~3 s character-specific stings, so no 30 s loop from version 1 is ever reused.
 */
export const MUSIC_PIPELINE_VERSION = THEME_PIPELINE_VERSION

// ---------------------------------------------------------------- storybook (M15)

/**
 * New storybooks (model retellings) one player may have written per UTC day
 * (`users/{uid}.quota.storybooks`). A storybook is written once per finished adventure and then
 * read from its stored copy for free, and a player has at most MAX_SAVES (5) adventures, so 5 a
 * day is more than normal play needs. One storybook is one text call (a second only if the first
 * reply is unusable) of about 10–15k input and 3–5k output tokens on MODELS.text: about $0.02–0.03
 * at the 2026 list price ($0.75 / $3.75 per 1M), $0.05 from 2027; worst case for the cap ≈ $0.25
 * a day per player ($0.50 from 2027). A failed model call is refunded.
 */
export const DAILY_STORYBOOK_LIMIT = 5

/**
 * Characters of stored narration given to the model across the whole story (one passage per
 * place). Each log entry gets an equal share (at least STORYBOOK_MIN_ENTRY_CHARS, at most
 * STORYBOOK_MAX_ENTRY_CHARS), cut at a sentence end; the epilogue gets STORYBOOK_EPILOGUE_CHARS.
 * 36k characters is about 9k tokens: one call even for a 100-turn adventure.
 */
export const STORYBOOK_INPUT_BUDGET_CHARS = 36_000
export const STORYBOOK_MIN_ENTRY_CHARS = 160
export const STORYBOOK_MAX_ENTRY_CHARS = 1_200
export const STORYBOOK_EPILOGUE_CHARS = 2_000

/** Output cap for the storybook call (thinking tokens count against it; low thinking). */
export const STORYBOOK_MAX_OUTPUT_TOKENS = 12_000

/** A `generating` storybook claim older than this is abandoned (crashed instance) and may be taken over. */
export const STORYBOOK_CLAIM_TTL_MS = 150_000

/** How long a second request waits for the one already writing the same storybook. */
export const STORYBOOK_WAIT_MS = 100_000

/** How often that waiting request looks again. */
export const STORYBOOK_POLL_MS = 750

// ---------------------------------------------------------------- bring your own key (M18)

/**
 * Keys Google refused (or that failed the format check after a submit) one account may submit per
 * UTC day (`byokAttempts/{uid}`). A key that could not be checked because of network trouble does
 * not count. Removing a key does not reset the count.
 */
export const DAILY_KEY_FAILURES = 10

/** Timeout of the key-submission callable (one list-models call of at most 10 s). */
export const KEY_CALLABLE_TIMEOUT_SECONDS = 30

// ---------------------------------------------------------------- access requests (M19)

/**
 * Requests waiting for the admin at most. Beyond this, new requests get a plain "try again
 * later" (nothing stored), so the admin page cannot be flooded. Counted in `accessMeta/requests`.
 */
export const MAX_PENDING_ACCESS_REQUESTS = 50

/** New access requests accepted per UTC day, from everyone together (`accessMeta/requests`). */
export const DAILY_ACCESS_REQUESTS = 20

/** After a decline (or a revoke), the same account may ask again only after this long. */
export const ACCESS_REQUEST_COOLOFF_MS = 7 * 24 * 60 * 60 * 1000

/** The admin page shows at most this many pending requests (more than MAX_PENDING_ACCESS_REQUESTS). */
export const ADMIN_LIST_MAX_REQUESTS = 100

/** The admin page shows at most this many people with access (it says when there are more). */
export const ADMIN_LIST_MAX_PEOPLE = 200
