import {
  BACKGROUND_ASPECT_VALUE,
  SPRITE_PLACEHOLDER_ASPECT,
  type Character,
  type Orientation,
  type Preset,
  type Room,
} from '@adventure/shared'
import type { KeyProblem } from '@adventure/shared'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { KeyProblemLink } from '../../access/KeyProblemLink'
import { retryAsset } from '../../api'
import { useAssets, type AssetView } from '../../hooks/useAsset'
import { useMediaScope } from '../../hooks/mediaScopeContext'
import { toCallError } from '../../lib/errors'
import { MAX_SPRITE_CHAIN, firstReady, spriteChain } from '../../lib/combat'
import { coverLayout, spriteBox } from '../../lib/sceneLayout'
import { DefenceBadge } from '../combat/DefenceBadge'
import { CrossfadeImage } from './CrossfadeImage'
import { SceneGeometryContext, makeGeometry } from './sceneGeometry'
import { SCENE_TINTS } from './tints'
import { useElementSize } from './useElementSize'

const MAX_CHAIN = 7 // base + MAX_SCARS_PER_ROOM (6); drawn scars are capped lower (M6)

interface Props {
  room: Room | null
  /** Active characters in the room. */
  characters: Character[]
  /** Client orientation class (which background variant to show). */
  orientation: Orientation
  preset: Preset
  /** Overlays positioned with useSceneGeometry() (M4 speech bubbles, cards…), drawn above the sprites. */
  children?: ReactNode
  /** Layer drawn between the background and the sprites (M4 hotspots), with the same geometry. */
  below?: ReactNode
  /** Makes sprites tappable (M4: character card with Talk / Examine). */
  onCharacterSelect?: (character: Character) => void
  /** Sprite to highlight (its card is open). */
  selectedCharacterId?: string | null
  /**
   * Defeated characters of this room (M6). Each is drawn where it fell (its `slotId`) with a
   * "fallen" CSS treatment — no extra image — until someone else takes that slot.
   */
  fallen?: Character[]
  /** Characters whose HP the combat overlay shows as a bar (their name plate then omits it). */
  hpShownElsewhere?: ReadonlySet<string>
  /** Accessible name of a sprite's tap target (default "<Name>: talk or examine"). */
  spriteActionLabel?: (character: Character) => string
  /**
   * In a fight a sprite tap picks the attack target (M6): the highlighted sprite is "pressed"
   * rather than "expanded" (no card opens).
   */
  targeting?: boolean
  /** Extra CSS class per character for a moment (M6 hit feedback: "hit-shake"). */
  spriteEffects?: Readonly<Record<string, string>>
  /** M16 (phone look mode): outline every standing character that can be tapped, like the hotspots. */
  highlightCharacters?: boolean
  /**
   * M20: px of the scene covered at the top (header) and bottom (a tablet's story sheet): the
   * characters stand above what covers the bottom (sceneLayout.ts spriteBox).
   */
  insets?: { top: number; bottom: number }
}

/** Asset ids of a room's background chain for one orientation: base, then each scar edit. */
function chainIds(room: Room | null, o: Orientation): (string | null)[] {
  const v = room?.background.variants[o]
  const ids = v ? [v.assetId, ...v.scars.map((s) => s.assetId)] : []
  return Array.from({ length: MAX_CHAIN }, (_, i) => ids[i] ?? null)
}

function chainLength(room: Room | null, o: Orientation): number {
  const v = room?.background.variants[o]
  return v ? Math.min(MAX_CHAIN, 1 + v.scars.length) : 0
}

/** Latest ready link of a chain (shown while newer edits are still being drawn). */
function latestReady(views: AssetView[], length: number): AssetView | null {
  for (let i = length - 1; i >= 0; i--) if (views[i]!.status === 'ready') return views[i]!
  return null
}

type Problem = 'deferred' | 'failed' | null

/**
 * M18: pictures that failed because of the player's own Gemini key say why. The free-tier case
 * gets its full explanation once per session (the first scene that shows it); later only the short
 * line, so it does not nag. The story never waits for these (failed pictures settle the scene gate).
 */
const KEY_PICTURE_TEXT: Record<KeyProblem, { long: string; short: string }> = {
  free_tier: {
    long: 'Your Gemini key is on Google’s free tier, which can’t draw pictures (or music). The story goes on in words; turn on billing for the key’s project to get pictures.',
    short: 'No pictures on your key’s free tier.',
  },
  billing: { long: 'Your Gemini key’s project needs billing turned on (or Prepay credit topped up) to draw pictures.', short: 'Pictures need billing on your key.' },
  invalid: { long: 'Google no longer accepts your Gemini key, so no pictures can be drawn.', short: 'Google refused your key.' },
  quota: { long: 'Your Gemini key reached a Google usage limit; pictures can be drawn again later.', short: 'Your key reached a Google limit.' },
  denied: { long: 'Google refused to draw pictures for your key’s project.', short: 'Google refused pictures for your key.' },
}
let keyPictureExplained = false

function keyProblemOf(views: AssetView[]): KeyProblem | null {
  for (const v of views) if (v.status === 'failed' && v.doc?.problem) return v.doc.problem
  return null
}

function problemOf(views: AssetView[]): Problem {
  if (views.some((v) => v.status === 'deferred')) return 'deferred'
  if (views.some((v) => v.status === 'failed' || v.status === 'missing')) return 'failed'
  return null
}

/**
 * The layered scene (mobile-first): background for the current orientation drawn with
 * `object-fit: cover` (fills the box on a phone in portrait and on 1080p+ desktops; images are
 * never larger than the ~1K tier, CSS scales them), transparent character sprites standing at
 * the room's slots, and a failed/limit state with retry. No shimmer placeholders (M10): the
 * game screen's scene gate passes a room and its cast only once their pictures are decoded. The box never changes size when images arrive (geometry uses the known aspect).
 */
export function Scene({
  room,
  characters,
  orientation,
  preset,
  children,
  below,
  onCharacterSelect,
  selectedCharacterId = null,
  fallen = [],
  hpShownElsewhere,
  spriteActionLabel,
  targeting = false,
  spriteEffects,
  highlightCharacters = false,
  insets,
}: Props) {
  const boxRef = useRef<HTMLDivElement>(null)
  const size = useElementSize(boxRef)
  const other: Orientation = orientation === 'portrait' ? 'landscape' : 'portrait'

  const occupied = useMemo(() => {
    const byId = new Map(characters.map((c) => [c.id, c]))
    const standing = (room?.slots ?? []).flatMap((slot) => {
      const c = slot.characterId ? byId.get(slot.characterId) : undefined
      return c ? [{ slot, character: c, down: false }] : []
    })
    // The fallen lie where they fell while nobody else stands there.
    const lying = fallen.flatMap((c) => {
      const slot = room?.slots.find((s) => s.id === c.slotId && !s.characterId)
      return slot && c.roomId === room?.id && !standing.some((x) => x.slot.id === slot.id) ? [{ slot, character: c, down: true }] : []
    })
    const seen = new Set<string>()
    return [...standing, ...lying].filter((x) => (seen.has(x.slot.id) ? false : (seen.add(x.slot.id), true)))
  }, [room, characters, fallen])

  const ids = [...chainIds(room, orientation), ...chainIds(room, other), ...occupied.flatMap(({ character }) => spriteChain(character))]
  const views = useAssets(ids)
  const adventureId = useMediaScope()
  const primary = views.slice(0, MAX_CHAIN)
  const secondary = views.slice(MAX_CHAIN, 2 * MAX_CHAIN)
  const spriteViews = views.slice(2 * MAX_CHAIN)
  const primaryLength = chainLength(room, orientation)
  const primaryIds = chainIds(room, orientation).slice(0, primaryLength)

  // What to show: newest ready link of this orientation; else the other orientation's while
  // this one is drawn (rotated device); else a placeholder.
  const ownReady = latestReady(primary, primaryLength)
  const otherReady = ownReady ? null : latestReady(secondary, chainLength(room, other))
  const shown = ownReady ?? otherReady
  const shownOrientation: Orientation = ownReady || !otherReady ? orientation : other
  const latest = primaryLength ? primary[primaryLength - 1]! : null
  const upToDate = !!latest && latest.status === 'ready'
  const problem = problemOf([...primary.slice(0, primaryLength), ...spriteViews])
  const working = !upToDate && !problem
  const keyProblem = problem === 'failed' ? keyProblemOf([...primary.slice(0, primaryLength), ...spriteViews]) : null
  const [explainKey] = useState(() => !keyPictureExplained)
  useEffect(() => {
    if (keyProblem) keyPictureExplained = true
  }, [keyProblem])

  const file = shown?.doc?.file ?? null
  const aspect = file ? file.width / file.height : BACKGROUND_ASPECT_VALUE[shownOrientation]
  const cover = coverLayout(size.width, size.height, aspect)
  const layout = insets ? { ...cover, stage: insets } : cover
  const geometry = makeGeometry(layout, shownOrientation, room, SPRITE_PLACEHOLDER_ASPECT)

  const [retryNote, setRetryNote] = useState<string | null>(null)
  async function retry(assetId: string | null) {
    if (!assetId) return
    setRetryNote(null)
    try {
      if (!adventureId) return
      const res = await retryAsset({ adventureId, assetId })
      if (res.result === 'daily_limit') setRetryNote('Daily picture limit reached. Pictures come back after midnight UTC.')
      else if (res.result === 'exhausted') setRetryNote('That picture failed several times. Try again in a few hours.')
    } catch (err) {
      setRetryNote(toCallError(err).message)
    }
  }
  // Retry the newest background link if the chain is stuck (the server walks up to a failed
  // parent), else the first stuck sprite.
  const isStuck = (v: AssetView) => v.status === 'failed' || v.status === 'deferred'
  const spriteTarget = occupied
    .flatMap(({ character }, i) => spriteChain(character).map((id, k) => (isStuck(spriteViews[i * MAX_SPRITE_CHAIN + k]!) ? id : null)))
    .find((id) => !!id)
  const retryTarget = (problemOf(primary.slice(0, primaryLength)) ? primaryIds.at(-1) : spriteTarget) ?? null

  return (
    <div ref={boxRef} data-testid="scene" data-orientation={shownOrientation} className={`relative h-full w-full overflow-hidden bg-gradient-to-br ${SCENE_TINTS[preset]}`}>
      {/* A new room starts a fresh layer (no cross-fade from the last room's picture: the scene gate
          reveals rooms whole, M10); scars and redraws within a room still cross-fade. */}
      <BackgroundLayer key={room?.id ?? ''} url={file?.url ?? null} />

      {size.width > 0 && below && <SceneGeometryContext.Provider value={geometry}>{below}</SceneGeometryContext.Provider>}

      {size.width > 0 &&
        occupied
          .map(({ slot, character, down }, i) => ({ slot, character, down, i, pos: slot[shownOrientation] }))
          .sort((a, b) => a.pos.y - b.pos.y)
          .map(({ slot, character, down, i, pos }) => {
            // Newest ready link of the sprite's edit chain: a variant being drawn falls back to
            // the one before it (or the base), so the character never disappears.
            const view = firstReady(spriteViews.slice(i * MAX_SPRITE_CHAIN, (i + 1) * MAX_SPRITE_CHAIN))
            const spriteFile = view.status === 'ready' ? view.doc!.file : null
            const box = spriteBox(layout, pos, shownOrientation, spriteFile ? spriteFile.width / spriteFile.height : SPRITE_PLACEHOLDER_ASPECT)
            return (
              <Sprite
                key={character.id}
                slotId={slot.id}
                character={character}
                view={view}
                box={box}
                selected={!down && selectedCharacterId === character.id}
                down={down}
                showHp={!hpShownElsewhere?.has(character.id)}
                actionLabel={spriteActionLabel?.(character) ?? `${character.name}: talk or examine`}
                targeting={targeting}
                effect={spriteEffects?.[character.id] ?? ''}
                highlighted={highlightCharacters && !down && !!onCharacterSelect}
                onSelect={onCharacterSelect && !down ? () => onCharacterSelect(character) : undefined}
              />
            )
          })}

      <div className="pointer-events-none absolute left-[max(0.75rem,env(safe-area-inset-left))] top-[var(--scene-top-inset,0.75rem)] flex max-w-[80%] flex-col items-start gap-1.5">
        {room && <h2 className="rounded-lg bg-slate-950/55 px-2.5 py-1 text-sm font-semibold text-white shadow backdrop-blur-sm">{room.name}</h2>}
        {working && (
          <p className="rounded-full bg-slate-950/55 px-2.5 py-1 text-xs text-slate-200 backdrop-blur-sm" role="status">
            {shown ? (otherReady ? 'Redrawing for this screen…' : 'Updating the scene…') : 'Painting the scene…'}
          </p>
        )}
        {problem && (
          <div role="status" className="pointer-events-auto flex flex-wrap items-center gap-2 rounded-lg bg-slate-950/75 px-2.5 py-1.5 text-xs text-amber-100 backdrop-blur-sm">
            <span data-testid={keyProblem ? 'key-picture-problem' : undefined}>
              {problem === 'deferred'
                ? 'Daily picture limit reached — the story goes on without new pictures until tomorrow.'
                : keyProblem
                  ? KEY_PICTURE_TEXT[keyProblem][explainKey ? 'long' : 'short']
                  : 'Some pictures could not be drawn.'}
            </span>
            {keyProblem && <KeyProblemLink from={adventureId} />}
            {retryTarget && (
              <button type="button" className="rounded-full border border-amber-300/60 px-2.5 py-1 font-semibold hover:bg-amber-300/10" onClick={() => void retry(retryTarget)}>
                Try again
              </button>
            )}
          </div>
        )}
        {retryNote && <p className="rounded-lg bg-slate-950/75 px-2.5 py-1 text-xs text-slate-200">{retryNote}</p>}
      </div>

      {size.width > 0 && (
        <SceneGeometryContext.Provider value={geometry}>
          <div className="pointer-events-none absolute inset-0 [&>*]:pointer-events-auto">{children}</div>
        </SceneGeometryContext.Provider>
      )}
    </div>
  )
}

/**
 * Background image. A new link of the chain (a scar edit, or the picture for this screen shape)
 * cross-fades in over the old one once it has loaded; until then the old picture stays. No
 * shimmer placeholder (M10): the scene gate shows a room only once its picture is decoded, and
 * if a picture is still missing after that (failed, daily limit, safety timeout) the preset's
 * tint stays with a calm note in the corner.
 */
function BackgroundLayer({ url }: { url: string | null }) {
  return (
    <div className="absolute inset-0" data-testid="scene-background">
      <CrossfadeImage url={url} className="absolute inset-0 h-full w-full object-cover" />
    </div>
  )
}

interface SpriteProps {
  slotId: string
  character: Character
  view: AssetView
  box: ReturnType<typeof spriteBox>
  selected: boolean
  /** Defeated: drawn slumped and greyed out (CSS only), not tappable. */
  down: boolean
  /** Name plate shows HP (off when the combat overlay draws an HP bar). */
  showHp: boolean
  actionLabel: string
  targeting: boolean
  effect: string
  /** M16 look mode: a dashed outline says "you can tap this one". */
  highlighted: boolean
  onSelect?: () => void
}

function Sprite({ slotId, character, view, box, selected, down, showHp, actionLabel, targeting, effect, highlighted, onSelect }: SpriteProps) {
  const url = view.status === 'ready' ? view.doc!.file!.url : null
  const failed = view.status === 'failed' || view.status === 'deferred' || view.status === 'missing'
  // A picture that could not be drawn leaves a still silhouette; one still being drawn (only after
  // the scene gate's safety timeout) shows nothing but the name plate until it arrives (M10).
  const silhouette = failed ? (
    <div aria-hidden="true" data-testid="sprite-silhouette" className="absolute inset-0 flex flex-col items-center opacity-60">
      <div className="aspect-square w-[38%] rounded-full bg-slate-300/30" />
      <div className="mt-[4%] w-[70%] flex-1 rounded-t-[40%] rounded-b-lg bg-slate-300/25" />
    </div>
  ) : null
  const glow = selected ? (targeting ? 'drop-shadow-[0_0_10px_rgba(248,113,113,0.95)]' : 'drop-shadow-[0_0_10px_rgba(251,191,36,0.85)]') : 'drop-shadow-[0_6px_10px_rgba(0,0,0,0.45)]'
  return (
    <figure
      data-slot-id={slotId}
      data-character-id={character.id}
      data-state={down ? 'defeated' : 'standing'}
      data-highlighted={highlighted || undefined}
      className="absolute m-0"
      style={{ left: box.left, top: box.top, width: box.width, height: box.height }}
      aria-label={down ? `${character.name} (defeated)` : character.name}
    >
      <div className={`absolute inset-0 ${down ? 'sprite-fallen' : effect}`}>
        <CrossfadeImage url={url} placeholder={silhouette} className={`absolute inset-0 h-full w-full object-contain object-bottom ${glow}`} />
      </div>
      {highlighted && (
        <span aria-hidden="true" className="pointer-events-none absolute inset-x-[8%] inset-y-0 rounded-xl border-2 border-dashed border-amber-300/90 bg-amber-200/5 shadow-[0_0_14px_rgba(251,191,36,0.45)]" />
      )}
      {onSelect && (
        // Tap target over the sprite (at least 44 px wide even for slim sprites).
        <button
          type="button"
          onClick={onSelect}
          aria-label={actionLabel}
          aria-expanded={targeting ? undefined : selected}
          aria-pressed={targeting ? selected : undefined}
          className="absolute inset-y-0 left-1/2 min-w-11 -translate-x-1/2 cursor-pointer rounded-xl focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
          style={{ width: '100%' }}
        />
      )}
      {/* Name plate: over the feet on phones (the story sheet covers what is below), under them on wide screens. */}
      <figcaption className="pointer-events-none absolute bottom-1 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full bg-slate-950/70 px-2 py-0.5 text-[11px] font-medium text-slate-100 shadow wide:bottom-auto wide:top-full wide:mt-1">
        {character.name}
        {down ? (
          <span className="ml-1 text-slate-400">· defeated</span>
        ) : (
          showHp &&
          (character.hostile || character.stats.hp < character.stats.maxHp) && (
            <span className={`ml-1 ${character.hostile ? 'text-red-300' : 'text-slate-300'}`}>
              {character.stats.hp}/{character.stats.maxHp}
            </span>
          )
        )}
        {/* M20: an enemy's defence wherever its health shows. */}
        {!down && showHp && character.hostile && <DefenceBadge character={character} className="ml-1 align-[-0.15em] text-sky-200" />}
      </figcaption>
    </figure>
  )
}
