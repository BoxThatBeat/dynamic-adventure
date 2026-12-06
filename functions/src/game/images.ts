import type { ImageRequest, World } from '@adventure/shared'
import type { Transaction } from 'firebase-admin/firestore'

/**
 * ================= M3 SEAM: image requests =================
 *
 * Every persisting transaction (createAdventure, takeTurn, playerAction, ensureOrientation)
 * calls this BEFORE any write, with the world about to be saved and the engine's image
 * requests (`imageRequestsOf(events)`, or the requests returned by `ensureOrientation`).
 *
 * M2: no-op. The requests stay recorded as `image_requested` events in `turns/{n}.events`
 * and asset ids in the world stay null (the UI shows a placeholder).
 *
 * M3 should, inside the same transaction:
 *   1. for each request compute the asset hash (kind, normalised prompt, artStyle,
 *      orientation, parent asset id via `assetIdAt(world, request.parent)`),
 *   2. `tx.get(assets/{hash})` (reads must happen before writes — this hook runs first),
 *      and create the doc with `status: 'pending'` if missing (after all reads),
 *   3. `world = withAssetId(world, request.target, hash) ?? world`.
 * Returning a changed world is enough: callers diff the saved world against the loaded one,
 * so any room/character/adventure doc touched here is written.
 */
export async function prepareImageRequests(
  _tx: Transaction,
  world: World,
  _requests: readonly ImageRequest[],
): Promise<{ world: World }> {
  return { world }
}
