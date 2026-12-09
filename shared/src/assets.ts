import { z } from 'zod'
import { KEY_PROBLEMS } from './byok'
import { ImageRequestSchema } from './game/events'
import { OrientationSchema, type Orientation } from './game/state'

/**
 * Global image cache: `assets/{assetId}` (M3). Written only by Cloud Functions; any signed-in
 * client may read it. The id is a hash of what was asked for (kind, normalised prompt, art
 * style, aspect ratio, transparency, parent asset id, pipeline version), never of who asked, so
 * identical requests from different adventures share one image.
 *
 * Lifecycle:
 *   (created by a turn)  pending ──claim──▶ generating ──▶ ready
 *                           │                    └──────▶ failed ──retry──▶ pending
 *                           └─ parent not ready ─▶ waiting ──parent ready──▶ pending
 *   (created over the player's daily cap) deferred ──retry / later request──▶ pending
 * `ready` is final: the files at `path` / `thumb.path` never change (immutable cache headers).
 */

export const ASSET_STATUSES = ['pending', 'waiting', 'generating', 'ready', 'failed', 'deferred'] as const
export const AssetStatusSchema = z.enum(ASSET_STATUSES)
export type AssetStatus = z.infer<typeof AssetStatusSchema>

export const AssetKindSchema = ImageRequestSchema.shape.kind
export type AssetKind = z.infer<typeof AssetKindSchema>

export const AssetFileSchema = z.object({
  /** Storage object path, e.g. `assets/<id>.webp`. */
  path: z.string(),
  /** Public download URL (Storage rules allow public read under assets/). Use it directly in <img>. */
  url: z.string(),
  width: z.int().min(1),
  height: z.int().min(1),
})
export type AssetFile = z.infer<typeof AssetFileSchema>

export const AssetDocSchema = z.object({
  id: z.string(),
  kind: AssetKindSchema,
  status: AssetStatusSchema,
  /** Engine prompt (generation) or edit instruction (edits), normalised. */
  prompt: z.string(),
  artStyle: z.string(),
  aspectRatio: ImageRequestSchema.shape.aspectRatio,
  /** Room backgrounds and scars only. */
  orientation: OrientationSchema.nullable(),
  /** Keyed to alpha after generation (sprites, sprite variants, item icons). */
  transparent: z.boolean(),
  /** Chroma colour the model was asked to paint behind a transparent subject. */
  keyColor: z.enum(['magenta', 'green']).nullable(),
  /** Asset this one edits (scars, sprite variants); null = generated from scratch. */
  parentId: z.string().nullable(),
  /** Main image (WebP; alpha for transparent kinds). Set when ready. */
  file: AssetFileSchema.nullable(),
  /** Small preview (backgrounds only: saves screen, end screen). */
  thumb: AssetFileSchema.nullable(),
  /** Generation attempts so far (bounded; see MAX_ASSET_ATTEMPTS server-side). */
  attempts: z.int().min(0),
  /** Last failure, for logs and the UI's failed state (never holds a key: errors are redacted). */
  error: z.string().nullable(),
  /** M18: the failure was a problem with the adventure owner's own Gemini key (absent on older docs). */
  problem: z.enum(KEY_PROBLEMS).nullable().optional(),
  /** Set while one trigger invocation owns the generation (idempotency). */
  claim: z.object({ token: z.string(), atMs: z.number() }).nullable(),
  version: z.int(),
  createdAtMs: z.number(),
  updatedAtMs: z.number(),
})
export type AssetDoc = z.infer<typeof AssetDocSchema>

// ---------------------------------------------------------------- scene geometry (client + prompts)

/**
 * Nominal background aspect (width / height) per orientation, matching the engine's
 * BACKGROUND_ASPECT (9:16 / 16:9). The client lays the scene out with these before the image
 * arrives, so nothing moves when it does.
 */
export const BACKGROUND_ASPECT_VALUE: Record<Orientation, number> = { portrait: 9 / 16, landscape: 16 / 9 }

/**
 * Sprite height at slot scale 1, as a fraction of the background image's height. Sprites are
 * trimmed to their content server-side, so this is head-to-feet height. M10 (first playtest:
 * "characters are too small"): about 40% taller than before (0.27 / 0.45); feet stay on the slot.
 * Only the CSS size changes: the generated sprite images are the same (1K cap).
 */
export const SPRITE_HEIGHT: Record<Orientation, number> = { portrait: 0.38, landscape: 0.63 }

/**
 * Where a sprite's face ends, as a fraction of its height from the top (head-to-feet figures).
 * Speech bubbles that cannot fit above a head hang below this point instead of covering the face.
 */
export const SPRITE_FACE_DEPTH = 0.2

/** Aspect assumed for a sprite before its image (and real size) is known. */
export const SPRITE_PLACEHOLDER_ASPECT = 0.5
