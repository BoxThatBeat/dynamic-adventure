# M3 — images

Read `.planning/README.md` first for decisions, architecture and protocol.

## Scope

**M3 — Image pipeline and scene renderer.** Asset cache, generation trigger, Storage upload,
transparency handling, daily image cap. Client `Scene` component: background layer, sprite layers
at fixed character slots, loading placeholders. *Done when:* tests show identical prompts hit the
cache once, and the scene renders layered mock images.

## Added requirement: orientation and resolution

See "Screens and image sizes" in README. Backgrounds are generated per orientation (portrait for
small screens, landscape for desktop), only for the orientation in use, with the orientation in the
cache key. Output size is capped at the HD (~1K) tier by a single constant; add a test that no
request exceeds it. The `Scene` component is mobile-first and fills the viewport on both a phone in
portrait and a 1080p-or-larger desktop without requesting bigger images.

## Handoff

**Status: done** (commit on `build/find-your-own-adventure`). `npm run build`, `npm run lint`, `npm test` (root 111 + functions 74),
`npm run test:rules` (8) and `npm run test:integration` (16, run 3+ times in a row on the final code, all green) pass. Driven
in headless Chromium against the emulators (auth, firestore, functions, storage) at 390×844 (phone), a rotation to 844×390, and
1920×1080, with MockGemini art: the background, a sprite with real alpha and a scar edit appear; rotating generates the
landscape background lazily with the scar replayed; the saves screen shows thumbnails. No console errors.

**Asset doc** `assets/{assetId}` (`AssetDocSchema` in `shared/src/assets.ts`). Only Functions write it; signed-in clients read it.
Fields: `kind`, `status`, `prompt` (normalised), `artStyle`, `aspectRatio`, `orientation` (backgrounds/scars), `transparent`,
`keyColor` (`magenta`|`green`), `parentId` (edits), `file {path,url,width,height}` and `thumb` (backgrounds only) once ready,
`attempts`, `error`, `claim {token,atMs}`, `version`, timestamps.
Lifecycle: `pending` → (trigger claims) `generating` → `ready` | `failed`. If the parent is not ready yet, the job parks the
child as `waiting`; when the parent becomes ready, `requeueWaitingChildren` sets it back to `pending`. A request made after the
player's daily cap is used creates the doc as `deferred` (no generation). `ready` is final and its files never change.
- **Hash** (`functions/src/images/hash.ts`): sha256 of `[ASSET_PIPELINE_VERSION, kind, normalisePrompt(prompt), artStyle,
  aspectRatio, transparent, parentId]`, first 40 hex chars. The orientation is part of it through `aspectRatio` (9:16 / 16:9).
  The uid and adventure id are not in it, so identical requests from any adventure share one image. A scar's parent is the
  previous link of that orientation's chain, so the same edit on a different base is a different asset. Bump
  `ASSET_PIPELINE_VERSION` (config/limits.ts) to regenerate everything after prompt or processing changes.
- **Trigger** `generateAsset` (`functions/src/images/trigger.ts`): `onDocumentWritten('assets/{assetId}')` with
  `GEMINI_SECRETS`, 1 GiB, 300 s, `retry:false`. It acts only when the doc is `pending`. `runAssetJob` (`images/job.ts`) claims
  the doc in a transaction (status `generating` + claim token + attempts+1), so duplicate trigger runs are skipped. It generates
  (or edits the parent's stored source PNG), processes the image, uploads it, and completes only if its token still holds.
  On error the doc becomes `failed` with `error` set. A claim older than `ASSET_CLAIM_TTL_MS` counts as abandoned.
  Bounded retry: `MAX_ASSET_ATTEMPTS` (3); after that a failed asset is retried only after `ASSET_RETRY_COOLDOWN_MS` (6 h).
- **Storage**: `assets/{id}.webp` (main) and `assets/{id}-thumb.webp` (background thumbnail) are public-read with
  `Cache-Control: public, max-age=31536000, immutable`. `asset-sources/{id}` holds the raw model PNG, private, and is used as
  the input for edits. `file.url` is a Firebase download URL; use it directly in `<img>`.
- **Requesting a new image / edit** (M4–M6): do not write asset docs yourself. Have the engine emit an `ImageRequest` (the M1
  events: background, scar edit, sprite, sprite variant, item icon). Then, in the turn transaction after all reads, call
  `prepareImageRequests(tx, world, requests, { uid?, nowMs? })` (`functions/src/game/images.ts` → `images/prepare.ts`). It fills
  every target's `assetId` in the returned world, creates or revives docs, and charges the quota. It returns
  `{ world, hits, queued, deferred }`. All existing callables (createAdventure, takeTurn, playerAction, ensureOrientation)
  already do this. An edit is a request whose target already has a parent asset (scar on a room background, variant on a
  sprite). The parent id is taken from the world, and the child waits for the parent if needed.
- **Orientation**: only the client's orientation is requested. `ensureOrientation` creates the other orientation's
  background chain on first use (base + every scar replayed as edits, in order). It also repairs pre-M3 saves:
  `missingImageRequests(world, orientation)` in `shared/src/game/world.ts` re-requests visible images that never got an id.
- **Retry** callable `retryAsset({ assetId })` → `{ result: 'queued'|'busy'|'daily_limit'|'exhausted' }`. For a `waiting`
  child it walks up to the failed/deferred ancestor and re-queues that. Re-queueing a waiting child whose parent is ready is
  free; any other retry costs 1 image.

**Size cap and limits**: `functions/src/config/models.ts`: `MAX_IMAGE_SIZE = '1K'`, `capImageSize()` (every generate/edit
request in `gemini/real.ts` passes `imageConfig.imageSize` through it), `IMAGE_DIMENSIONS_1K`, `ASSET_OUTPUT` (output widths
and WebP quality: background 1376, thumb 360, sprite 768, icon 256). Test: `functions/src/images/sizeCap.test.ts`.
`functions/src/config/limits.ts`: `DAILY_IMAGE_LIMIT = 60` per player per UTC day, stored in `users/{uid}.quota.images`
`{day,count}` (`game/quota.ts`). It counts only cache misses and re-queues; cache hits are free.

**Transparency** (`functions/src/images/chroma.ts`, `process.ts`): the model cannot output alpha, so sprite and icon prompts ask
for a flat #FF00FF magenta background (#00FF00 green if the prompt mentions pink/purple/magenta colours; stored as `keyColor`).
The pipeline estimates the real key colour from the border ring, computes alpha from "key excess", refines edge pixels against
nearby solid foreground colours (removes the coloured fringe), despills, feathers 3×3, trims to the alpha bounds and encodes
WebP with alpha (sharp). It fails the asset (`AssetProcessingError`, retryable) if the border does not look like the key or
almost nothing became transparent. Unit tests use synthetic images (`chroma.test.ts`, `process.test.ts`). MockGemini
(`gemini/mockArt.ts`) paints chroma-background sprites and icons, so the whole path runs in the emulator.

**Client** (`src/components/scene/`, `src/hooks/useAsset.ts`, `src/lib/sceneLayout.ts`):
- `<Scene room characters orientation preset>{overlays}</Scene>` fills its parent. It shows the newest ready link of the
  background chain with `object-fit: cover`. While the current orientation is being drawn it shows the other orientation, and
  a shimmer if there is nothing yet. Sprites stand at `room.slots` (feet at the slot x/y; height
  `SPRITE_HEIGHT[orientation] × slot.scale` of the image height; trimmed sprites, so the height runs head to feet), with a
  silhouette shimmer while loading. Problems show a chip (daily-limit message, or "could not be drawn" + Try again → `retryAsset`).
  Layout uses the known aspect (`BACKGROUND_ASPECT_VALUE`), so nothing moves when images arrive.
- **Positioning API for M4–M6**: inside `<Scene>`, `useSceneGeometry()` returns `{ orientation, layout, toScreen(x,y),
  rectToScreen(rect), hotspotBox(hotspot), slotBox(slotId, aspect?) }`, in px relative to the scene box. `slotBox().head` is
  the speech-bubble anchor. Always use the returned `orientation` to pick coordinates: it can differ from the device's while
  the background is redrawn. Children are rendered in an absolute full-size layer with pointer events enabled.
- `useAsset(id)` / `useAssets(ids)`: one shared Firestore listener per id, closed when the asset is ready (ready docs are
  cached for the session) or when the last user unmounts. `AssetThumb` renders a background thumbnail.
  `adventures/{id}.thumbnailAssetId` (landscape preferred) is written on every save for the saves screen.
- Default slots changed (`shared/src/game/balance.ts`): fill order left, right, center-left, center-right. Portrait feet are at
  y 0.44–0.5 because the story sheet covers the lower half of a phone screen; the portrait background prompt keeps that band clear.
