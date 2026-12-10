import { SPRITE_FACE_DEPTH, attitudeOf, buyPrice, isTrader, type Character } from '@adventure/shared'
import { useEffect, useRef } from 'react'
import { DefenceBadge } from '../combat/DefenceBadge'
import { BUBBLE_MARGIN, placeBubbles } from '../../lib/bubbleLayout'
import { useMeasuredHeights } from './useMeasuredHeights'
import { useSceneGeometry } from './sceneGeometry'

interface Props {
  character: Character
  slotId: string
  insets: { top: number; bottom: number }
  /** Turn in flight: Examine is unavailable (Talk only prepares the input). */
  busy: boolean
  onTalk: () => void
  onExamine: () => void
  onClose: () => void
  /** Selected hotbar item (M5): offers "Use <item> on <name>" first. */
  usingItem?: string | null
  onUseItem?: () => void
  /** M21: open the trade panel with this trader (shown for a peaceful trader outside a fight). */
  onTrade?: () => void
}

const MOOD_COLOURS = { bad: 'bg-red-400', neutral: 'bg-slate-300', good: 'bg-emerald-400' } as const

/**
 * Shown when the player taps a character sprite (M4): name, a short description and a
 * light-touch attitude (a word, a five-step meter and what it means for help and prices; the
 * raw trust score is never shown), with Talk (address them) and Examine (a story turn). A trader
 * also shows their wares at the price they would charge the player (M13), and (M21) a Trade button
 * that opens the trade panel: buying and selling are the game's, not the storyteller's.
 */

/** Wares listed on a trader's card before "and N more". */
const WARES_SHOWN = 5
export function CharacterCard({ character, slotId, insets, busy, onTalk, onExamine, onClose, usingItem = null, onUseItem, onTrade }: Props) {
  const geometry = useSceneGeometry()
  const { heights, ref } = useMeasuredHeights()
  const cardRef = useRef<HTMLElement | null>(null)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    const onDown = (e: PointerEvent) => {
      const t = e.target
      if (!(t instanceof Element)) return
      // Taps on this card or on a sprite (which switches the card) are handled elsewhere.
      if (cardRef.current?.contains(t) || t.closest('[data-character-id]')) return
      onClose()
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onDown)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onDown)
    }
  }, [onClose])

  const box = geometry?.slotBox(slotId)
  if (!geometry || !box) return null
  const { width: W, height: H } = geometry.layout.container
  const width = Math.min(300, W - 2 * BUBBLE_MARGIN)
  // Above the head, or (no room under the phone header) below the face so it stays visible (M10).
  const below = { x: box.head.x, y: box.head.y + SPRITE_FACE_DEPTH * box.height }
  const [p] = placeBubbles([{ id: 'card', anchor: box.head, below, width, height: heights.card ?? 0 }], { width: W, height: H, top: insets.top, bottom: insets.bottom })
  const a = attitudeOf(character)
  const hurt = character.stats.hp < character.stats.maxHp

  return (
    <section
      ref={(el) => {
        cardRef.current = el
        ref('card')(el)
      }}
      role="dialog"
      aria-label={character.name}
      data-testid="character-card"
      className="absolute z-30 rounded-2xl bg-slate-900/95 p-3 text-slate-100 shadow-[0_8px_28px_rgba(0,0,0,0.55)] ring-1 ring-slate-600 backdrop-blur"
      style={{ left: p!.left, top: p!.top, width: p!.width, visibility: heights.card === undefined ? 'hidden' : 'visible' }}
    >
      <header className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-base font-bold text-amber-200">{character.name}</h3>
          <p className="text-xs capitalize text-slate-400">
            {[character.attributes.species, character.role === 'npc' ? null : character.role].filter(Boolean).join(' · ')}
            {(hurt || character.hostile) && (
              <span className={character.hostile ? 'text-red-300' : ''}>
                {' '}
                · {character.stats.hp}/{character.stats.maxHp} HP
              </span>
            )}
            {character.hostile && (
              <span className="normal-case text-sky-200">
                {' '}
                · <DefenceBadge character={character} className="align-[-0.15em]" />
              </span>
            )}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="-mr-1.5 -mt-1.5 inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-xl text-slate-400 hover:bg-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
          aria-label="Close"
        >
          ×
        </button>
      </header>
      {/* M14: the whole description, never cut off (scrolls only if it would outgrow a third of the screen). */}
      {character.description && (
        <p className="mt-1 max-h-[30dvh] overflow-y-auto overscroll-contain text-sm leading-snug text-slate-200" data-testid="character-description">
          {character.description}
        </p>
      )}
      <div className="mt-2 rounded-lg bg-slate-800/80 px-2.5 py-2" data-testid="attitude">
        <div className="flex items-center gap-2">
          <span className="text-sm font-semibold">{a.word}</span>
          <span className="flex gap-0.5" aria-hidden="true">
            {[0, 1, 2, 3, 4].map((i) => (
              <span key={i} className={`h-1.5 w-4 rounded-full ${i <= a.level ? MOOD_COLOURS[a.mood] : 'bg-slate-600'}`} />
            ))}
          </span>
        </div>
        <p className="text-xs text-slate-300">
          {a.help}
          {a.prices ? ` · ${a.prices}` : ''}
        </p>
      </div>
      {isTrader(character) && !character.hostile && (
        <div className="mt-2 rounded-lg bg-slate-800/80 px-2.5 py-2" data-testid="wares">
          <p className="text-xs font-semibold text-slate-300">{character.inventory.length ? 'Wares' : 'Sold out'} · buys goods too</p>
          {character.inventory.length > 0 && (
            <ul className="mt-1 space-y-0.5 text-sm">
              {character.inventory.slice(0, WARES_SHOWN).map((it) => (
                <li key={it.id} className="flex items-baseline justify-between gap-2">
                  <span className="truncate">{it.name}</span>
                  <span className="shrink-0 text-xs font-semibold text-amber-200">{buyPrice(it.attributes.value, character.trust)} gold</span>
                </li>
              ))}
              {character.inventory.length > WARES_SHOWN && <li className="text-xs text-slate-400">and {character.inventory.length - WARES_SHOWN} more</li>}
            </ul>
          )}
        </div>
      )}
      {usingItem && onUseItem && (
        <button
          type="button"
          onClick={onUseItem}
          disabled={busy}
          className="mt-2 inline-flex min-h-11 w-full items-center justify-center rounded-lg bg-amber-500 px-3 font-semibold text-slate-950 hover:bg-amber-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-200 disabled:opacity-50"
        >
          <span className="truncate">
            Use {usingItem} on {character.name}
          </span>
        </button>
      )}
      {onTrade && isTrader(character) && !character.hostile && (
        <button
          type="button"
          onClick={onTrade}
          data-testid="trade-button"
          aria-label={`Trade with ${character.name}`}
          className="mt-2 inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-lg border border-amber-400/60 bg-amber-400/10 px-3 font-semibold text-amber-100 hover:bg-amber-400/20 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-200"
        >
          Trade
        </button>
      )}
      <div className="mt-2 grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={onTalk}
          className="inline-flex min-h-11 items-center justify-center rounded-lg bg-amber-500 px-3 font-semibold text-slate-950 hover:bg-amber-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-200"
        >
          Talk
        </button>
        <button
          type="button"
          onClick={onExamine}
          disabled={busy}
          className="inline-flex min-h-11 items-center justify-center rounded-lg border border-slate-600 px-3 text-slate-100 hover:bg-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-300 disabled:opacity-50"
        >
          Examine
        </button>
      </div>
      {p!.tailX !== null && (
        <span aria-hidden="true" className="absolute top-full h-0 w-0 border-x-[9px] border-t-[11px] border-x-transparent border-t-slate-900/95" style={{ left: p!.tailX - 9 }} />
      )}
    </section>
  )
}
