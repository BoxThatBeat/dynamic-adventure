import { attitudeOf, tradeOffer, type Adventure, type Character, type TradeAction, type TradeRow } from '@adventure/shared'
import { useEffect, useRef } from 'react'
import { useFocusTrap } from '../../lib/focusTrap'
import { Spinner } from '../Spinner'
import { btn } from '../ui'
import { ItemDetails } from './ItemDetails'

interface Props {
  adventure: Adventure
  trader: Character
  /** A trade (or any step) is in flight: the buttons wait. */
  busy: boolean
  /** What the last trade said when it was refused, or null. */
  note: string | null
  onTrade: (action: TradeAction) => void
  onClose: () => void
}

export function CoinIcon({ className = 'h-4 w-4' }: { className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className={`${className} text-amber-300`} fill="none" stroke="currentColor" strokeWidth="2.2">
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5v9M9.5 9.5h4a1.5 1.5 0 010 3h-3a1.5 1.5 0 000 3h4" strokeWidth="1.6" />
    </svg>
  )
}

/**
 * The trade panel (M21): buying from and selling to a trader is the game's own, not the
 * storyteller's. The trader's wares with what each costs, the player's items with what the trader
 * pays, and the player's gold; a row that cannot be traded now says why (not enough gold, hands
 * full, a quest item, worth nothing to them, they carry too much). The numbers and reasons come
 * from the shared rules (tradeOffer), the same ones the server applies. A modal sheet like the
 * player view, so it opens over the scene and over the phone's transcript alike.
 */
export function TradePanel({ adventure, trader, busy, note, onTrade, onClose }: Props) {
  const ref = useRef<HTMLDivElement>(null)
  useFocusTrap(ref)
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('[data-autofocus]')?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault() // consumed: the phone transcript underneath stays open
      onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  const offer = tradeOffer({ adventure }, trader)
  const prices = attitudeOf(trader).prices
  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-slate-950/60 backdrop-blur-[2px] sm:items-center sm:p-6" role="presentation" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby="trade-title"
        data-testid="trade-panel"
        className="flex max-h-[88dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-2xl border border-slate-700 bg-slate-950 shadow-2xl sm:rounded-2xl"
      >
        <header className="flex items-center gap-2 border-b border-slate-800 px-4 py-2">
          <CoinIcon className="h-5 w-5" />
          <div className="min-w-0 flex-1">
            <h2 id="trade-title" className="truncate font-semibold text-slate-50">
              Trade with {trader.name}
            </h2>
            {prices && <p className="text-xs text-slate-400">{prices}</p>}
          </div>
          <p className="flex shrink-0 items-center gap-1 rounded-full bg-slate-900 px-2.5 py-1 text-sm ring-1 ring-white/10" data-testid="trade-gold" aria-label={`Your gold ${offer.gold}`} role="img">
            <CoinIcon />
            <span className="tabular-nums text-amber-100">{offer.gold}</span>
          </p>
          <button type="button" className={btn.ghost} onClick={onClose} aria-label="Close trade" data-autofocus>
            ✕
          </button>
        </header>
        <div className="flex flex-col gap-3 overflow-y-auto overscroll-contain px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3">
          {offer.refusal && (
            <p role="status" className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-100" data-testid="trade-closed">
              {capitalise(offer.refusal)}.
            </p>
          )}
          {note && (
            <p role="status" className="rounded-lg bg-slate-800 px-3 py-2 text-sm text-slate-200" data-testid="trade-note">
              {note}
            </p>
          )}
          {busy && (
            <p className="flex items-center gap-2 text-sm text-slate-400" data-testid="trade-pending">
              <Spinner /> Trading…
            </p>
          )}
          <TradeList
            title="For sale"
            empty={`${trader.name} has nothing left to sell.`}
            rows={offer.wares}
            testId="trade-ware"
            verb="Buy"
            busy={busy}
            onPick={(row) => onTrade({ kind: 'buy', traderId: trader.id, itemId: row.item.id })}
          />
          <TradeList
            title={`${trader.name} buys`}
            empty="You carry nothing to sell."
            rows={offer.sellable}
            testId="trade-own"
            verb="Sell"
            busy={busy}
            onPick={(row) => onTrade({ kind: 'sell', traderId: trader.id, itemId: row.item.id })}
          />
        </div>
      </div>
    </div>
  )
}

interface ListProps {
  title: string
  empty: string
  rows: TradeRow[]
  testId: string
  verb: 'Buy' | 'Sell'
  busy: boolean
  onPick: (row: TradeRow) => void
}

function TradeList({ title, empty, rows, testId, verb, busy, onPick }: ListProps) {
  const id = `${testId}-h`
  return (
    <section aria-labelledby={id} className="flex flex-col gap-1">
      <h3 id={id} className="text-xs font-semibold uppercase tracking-wider text-slate-400">
        {title}
      </h3>
      {rows.length === 0 ? (
        <p className="text-sm text-slate-400">{empty}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-slate-800/80">
          {rows.map((row) => (
            <li key={row.item.id} className="py-2" data-testid={testId} data-refused={row.refusal ? 'true' : 'false'}>
              <ItemDetails
                item={row.item}
                variant="row"
                aside={
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <span className="flex items-center gap-1 text-sm font-semibold tabular-nums text-amber-100">
                      <CoinIcon className="h-3.5 w-3.5" />
                      {verb === 'Sell' ? `+${row.price}` : row.price}
                    </span>
                    <button
                      type="button"
                      className={`${verb === 'Buy' ? btn.primary : btn.secondary} text-sm`}
                      disabled={busy || !!row.refusal}
                      aria-label={`${verb} ${row.item.name} for ${row.price} gold`}
                      onClick={() => onPick(row)}
                    >
                      {verb}
                    </button>
                  </div>
                }
              />
              {row.refusal && (
                <p className="mt-1 text-xs text-amber-200" data-testid="trade-refusal">
                  {capitalise(row.refusal)}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1)
}
