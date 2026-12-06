import {
  BACKGROUND_ASPECT_VALUE,
  SPRITE_PLACEHOLDER_ASPECT,
  type Character,
  type Orientation,
  type Preset,
  type Room,
} from '@adventure/shared'
import { useMemo, useRef, useState, type ReactNode } from 'react'
import { retryAsset } from '../../api'
import { useAssets, type AssetView } from '../../hooks/useAsset'
import { toCallError } from '../../lib/errors'
import { coverLayout, spriteBox } from '../../lib/sceneLayout'
import { SceneGeometryContext, makeGeometry } from './sceneGeometry'
import { SCENE_TINTS } from './tints'
import { useElementSize } from './useElementSize'


const MAX_CHAIN = 7 // base + MAX_SCARS_PER_ROOM (6)
const MAX_SPRITE_IDS = 2 // active variant + base sprite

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

function spriteIds(c: Character): [string | null, string | null] {
  const variant = c.sprite.activeVariant ? (c.sprite.variants.find((v) => v.key === c.sprite.activeVariant)?.assetId ?? null) : null
  return [variant, c.sprite.assetId]
}

type Problem = 'deferred' | 'failed' | null

function problemOf(views: AssetView[]): Problem {
  if (views.some((v) => v.status === 'deferred')) return 'deferred'
  if (views.some((v) => v.status === 'failed' || v.status === 'missing')) return 'failed'
  return null
}

/**
 * The layered scene (mobile-first): background for the current orientation drawn with
 * `object-fit: cover` (fills the box on a phone in portrait and on 1080p+ desktops; images are
 * never larger than the ~1K tier, CSS scales them), transparent character sprites standing at
 * the room's slots, shimmer placeholders while images are generated and a failed/limit state
 * with retry. The box never changes size when images arrive (geometry uses the known aspect).
 */
export function Scene({ room, characters, orientation, preset, children, below, onCharacterSelect, selectedCharacterId = null }: Props) {
  const boxRef = useRef<HTMLDivElement>(null)
  const size = useElementSize(boxRef)
  const other: Orientation = orientation === 'portrait' ? 'landscape' : 'portrait'

  const occupied = useMemo(() => {
    const byId = new Map(characters.map((c) => [c.id, c]))
    return (room?.slots ?? []).flatMap((slot) => {
      const c = slot.characterId ? byId.get(slot.characterId) : undefined
      return c ? [{ slot, character: c }] : []
    })
  }, [room, characters])

  const ids = [...chainIds(room, orientation), ...chainIds(room, other), ...occupied.flatMap(({ character }) => spriteIds(character))]
  const views = useAssets(ids)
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

  const file = shown?.doc?.file ?? null
  const aspect = file ? file.width / file.height : BACKGROUND_ASPECT_VALUE[shownOrientation]
  const layout = coverLayout(size.width, size.height, aspect)
  const geometry = makeGeometry(layout, shownOrientation, room, SPRITE_PLACEHOLDER_ASPECT)

  const [retryNote, setRetryNote] = useState<string | null>(null)
  async function retry(assetId: string | null) {
    if (!assetId) return
    setRetryNote(null)
    try {
      const res = await retryAsset({ assetId })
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
    .flatMap(({ character }, i) => {
      const [vid, bid] = spriteIds(character)
      return [isStuck(spriteViews[i * MAX_SPRITE_IDS]!) ? vid : null, isStuck(spriteViews[i * MAX_SPRITE_IDS + 1]!) ? bid : null]
    })
    .find((id) => !!id)
  const retryTarget = (problemOf(primary.slice(0, primaryLength)) ? primaryIds.at(-1) : spriteTarget) ?? null

  return (
    <div ref={boxRef} data-testid="scene" data-orientation={shownOrientation} className={`relative h-full w-full overflow-hidden bg-gradient-to-br ${SCENE_TINTS[preset]}`}>
      <BackgroundLayer url={file?.url ?? null} pending={!shown && !problem} />

      {size.width > 0 && below && <SceneGeometryContext.Provider value={geometry}>{below}</SceneGeometryContext.Provider>}

      {size.width > 0 &&
        occupied
          .map(({ slot, character }, i) => ({ slot, character, i, pos: slot[shownOrientation] }))
          .sort((a, b) => a.pos.y - b.pos.y)
          .map(({ slot, character, i, pos }) => {
            const [variant, base] = [spriteViews[i * MAX_SPRITE_IDS]!, spriteViews[i * MAX_SPRITE_IDS + 1]!]
            const view = variant.status === 'ready' ? variant : base.status === 'ready' ? base : variant.status !== 'none' ? variant : base
            const spriteFile = view.status === 'ready' ? view.doc!.file : null
            const box = spriteBox(layout, pos, shownOrientation, spriteFile ? spriteFile.width / spriteFile.height : SPRITE_PLACEHOLDER_ASPECT)
            return (
              <Sprite
                key={character.id}
                slotId={slot.id}
                character={character}
                view={view}
                box={box}
                selected={selectedCharacterId === character.id}
                onSelect={onCharacterSelect ? () => onCharacterSelect(character) : undefined}
              />
            )
          })}

      <div className="pointer-events-none absolute left-3 top-[var(--scene-top-inset,0.75rem)] flex max-w-[80%] flex-col items-start gap-1.5">
        {room && <h2 className="rounded-lg bg-slate-950/55 px-2.5 py-1 text-sm font-semibold text-white shadow backdrop-blur-sm">{room.name}</h2>}
        {working && (
          <p className="shimmer rounded-full bg-slate-950/55 px-2.5 py-1 text-xs text-slate-200 backdrop-blur-sm" role="status">
            {shown ? (otherReady ? 'Redrawing for this screen…' : 'Updating the scene…') : 'Painting the scene…'}
          </p>
        )}
        {problem && (
          <div role="status" className="pointer-events-auto flex flex-wrap items-center gap-2 rounded-lg bg-slate-950/75 px-2.5 py-1.5 text-xs text-amber-100 backdrop-blur-sm">
            <span>{problem === 'deferred' ? 'Daily picture limit reached — the story goes on without new pictures until tomorrow.' : 'Some pictures could not be drawn.'}</span>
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

/** Background image with a crossfade: the previous picture stays until the next has loaded. */
function BackgroundLayer({ url, pending }: { url: string | null; pending: boolean }) {
  const [loaded, setLoaded] = useState<string | null>(null)
  const [previous, setPrevious] = useState<string | null>(null)
  return (
    <div className={`absolute inset-0 ${pending || (url && loaded !== url) ? 'shimmer' : ''}`}>
      {previous && previous !== url && <img src={previous} alt="" aria-hidden="true" className="absolute inset-0 h-full w-full object-cover" draggable={false} />}
      {url && (
        <img
          key={url}
          src={url}
          alt=""
          aria-hidden="true"
          decoding="async"
          draggable={false}
          onLoad={() => {
            setLoaded(url)
            setPrevious(url)
          }}
          className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-500 ${loaded === url ? 'opacity-100' : 'opacity-0'}`}
        />
      )}
    </div>
  )
}

interface SpriteProps {
  slotId: string
  character: Character
  view: AssetView
  box: ReturnType<typeof spriteBox>
  selected: boolean
  onSelect?: () => void
}

function Sprite({ slotId, character, view, box, selected, onSelect }: SpriteProps) {
  const [loaded, setLoaded] = useState<string | null>(null)
  const url = view.status === 'ready' ? view.doc!.file!.url : null
  const failed = view.status === 'failed' || view.status === 'deferred' || view.status === 'missing'
  const showSilhouette = !url || loaded !== url
  return (
    <figure
      data-slot-id={slotId}
      data-character-id={character.id}
      className="absolute m-0"
      style={{ left: box.left, top: box.top, width: box.width, height: box.height }}
      aria-label={character.name}
    >
      {showSilhouette && (
        <div aria-hidden="true" className={`absolute inset-0 flex flex-col items-center opacity-60 ${failed ? '' : 'shimmer'}`}>
          <div className="aspect-square w-[38%] rounded-full bg-slate-300/30" />
          <div className="mt-[4%] w-[70%] flex-1 rounded-t-[40%] rounded-b-lg bg-slate-300/25" />
        </div>
      )}
      {url && (
        <img
          key={url}
          src={url}
          alt=""
          decoding="async"
          draggable={false}
          onLoad={() => setLoaded(url)}
          className={`absolute inset-0 h-full w-full object-contain object-bottom transition-opacity duration-300 ${selected ? 'drop-shadow-[0_0_10px_rgba(251,191,36,0.85)]' : 'drop-shadow-[0_6px_10px_rgba(0,0,0,0.45)]'} ${loaded === url ? 'opacity-100' : 'opacity-0'}`}
        />
      )}
      {onSelect && (
        // Tap target over the sprite (at least 44 px wide even for slim sprites).
        <button
          type="button"
          onClick={onSelect}
          aria-label={`${character.name}: talk or examine`}
          aria-expanded={selected}
          className="absolute inset-y-0 left-1/2 min-w-11 -translate-x-1/2 cursor-pointer rounded-xl focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
          style={{ width: '100%' }}
        />
      )}
      {/* Name plate: over the feet on phones (the story sheet covers what is below), under them on wide screens. */}
      <figcaption className="pointer-events-none absolute bottom-1 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full bg-slate-950/70 px-2 py-0.5 text-[11px] font-medium text-slate-100 shadow wide:bottom-auto wide:top-full wide:mt-1">
        {character.name}
        {(character.hostile || character.stats.hp < character.stats.maxHp) && (
          <span className={`ml-1 ${character.hostile ? 'text-red-300' : 'text-slate-300'}`}>
            {character.stats.hp}/{character.stats.maxHp}
          </span>
        )}
      </figcaption>
    </figure>
  )
}
