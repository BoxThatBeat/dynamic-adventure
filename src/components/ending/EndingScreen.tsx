import { MAX_SAVES, OUTCOME_TITLES, PRESET_INFO, type AdventureDoc, type EndingOutcome } from '@adventure/shared'
import { useEffect, useRef, useState } from 'react'
import type { RecapState } from '../../hooks/useRecap'
import { statItems } from '../../lib/postcard/render'
import { ConfirmDialog } from '../ConfirmDialog'
import { AssetThumb } from '../scene/AssetThumb'
import { btn } from '../ui'
import { useFocusTrap } from '../../lib/focusTrap'

/**
 * The end screen (M7) for every outcome: the epilogue, a few stats and what to do next (postcard,
 * read the story, back to the saves, a new adventure). A finished save still uses a slot until it
 * is deleted, so the screen offers the delete here, and leads with it when all slots are full.
 */

const TONE: Record<EndingOutcome, { ring: string; title: string; line: string }> = {
  victory: { ring: 'border-amber-400/60', title: 'text-amber-200', line: 'You did it.' },
  bittersweet: { ring: 'border-violet-400/60', title: 'text-violet-200', line: 'It is over, and it cost something.' },
  tragedy: { ring: 'border-sky-400/50', title: 'text-sky-200', line: 'Not every story ends well.' },
  defeat: { ring: 'border-red-500/60', title: 'text-red-300', line: 'You fell for the last time.' },
}

function OutcomeIcon({ outcome }: { outcome: EndingOutcome }) {
  const common = { 'aria-hidden': true, viewBox: '0 0 24 24', className: `h-9 w-9 ${TONE[outcome].title}` } as const
  if (outcome === 'victory')
    return (
      <svg {...common} fill="currentColor">
        <path d="M12 2l2.9 6.2 6.8.8-5 4.6 1.3 6.7L12 17l-6 3.3 1.3-6.7-5-4.6 6.8-.8z" />
      </svg>
    )
  if (outcome === 'bittersweet')
    return (
      <svg {...common} fill="none" stroke="currentColor" strokeWidth="1.8">
        <circle cx="12" cy="12" r="8" />
        <path d="M12 4a8 8 0 010 16z" fill="currentColor" />
      </svg>
    )
  if (outcome === 'tragedy')
    return (
      <svg {...common} fill="currentColor">
        <path d="M12 2c1.6 2.2 2.4 3.9 2.4 5.2A2.4 2.4 0 0112 9.6a2.4 2.4 0 01-2.4-2.4C9.6 5.9 10.4 4.2 12 2z" />
        <rect x="9.5" y="11" width="5" height="10" rx="1" />
      </svg>
    )
  return (
    <svg {...common} fill="currentColor">
      <path d="M11 6.2C9.4 4.9 8.2 4.5 6.6 4.5 3 4.5.9 8.2 2.4 11.7 4.5 16.4 11 20.6 11 20.6l1.2-5.1-2.4-3.3 2.6-2.7z" />
      <path d="M13 20.6s6.5-4.2 8.6-8.9c1.5-3.5-.6-7.2-4.2-7.2-1.6 0-2.8.4-4.4 1.7l1.4 3.3-2.6 2.8 2.3 3.2z" />
    </svg>
  )
}

export interface EndingScreenProps {
  adventure: AdventureDoc
  /** The final turn's narration (else the ending summary). */
  epilogue: string
  recap: RecapState
  /** Saves the player has (this finished one included); null while unknown. */
  savesUsed: number | null
  onClose: () => void
  onPostcard: () => void
  onNewAdventure: () => void
  /** Delete this adventure; `thenNew` starts a new one afterwards. */
  onDelete: (thenNew: boolean) => Promise<void>
}

export function EndingScreen({ adventure, epilogue, recap, savesUsed, onClose, onPostcard, onNewAdventure, onDelete }: EndingScreenProps) {
  const outcome: EndingOutcome = adventure.ending?.outcome ?? 'defeat'
  const tone = TONE[outcome]
  const full = savesUsed !== null && savesUsed >= MAX_SAVES
  const [confirm, setConfirm] = useState<null | { thenNew: boolean }>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const ref = useRef<HTMLDivElement>(null)
  useFocusTrap(ref, !confirm)
  const summary = adventure.ending?.summary ?? ''
  // M11: a defeat by losing the main quest says so; completed quests are listed (titles only).
  const objectives = adventure.objectives ?? []
  const questLost = outcome === 'defeat' && objectives.some((o) => o.kind === 'primary' && o.status === 'failed')
  const completed = objectives.filter((o) => o.status === 'completed')
  const story = epilogue || summary

  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('[data-autofocus]')?.focus()
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !confirm && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, confirm])

  async function remove() {
    if (!confirm) return
    setBusy(true)
    setError(null)
    try {
      await onDelete(confirm.thenNew)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setBusy(false)
      setConfirm(null)
    }
  }

  const stats = recap.status === 'ready' ? statItems(recap.recap.stats) : null
  return (
    <div className="fixed inset-0 z-50 overflow-y-auto overscroll-contain bg-slate-950/80 backdrop-blur-sm" role="presentation">
      <div className="flex min-h-full items-end justify-center sm:items-center sm:p-6">
        <div
          ref={ref}
          role="dialog"
          aria-modal="true"
          aria-labelledby="ending-title"
          data-testid="ending-screen"
          data-outcome={outcome}
          className={`relative w-full max-w-xl overflow-hidden rounded-t-3xl border bg-slate-950 shadow-2xl sm:rounded-3xl ${tone.ring}`}
        >
          <div className="relative">
            <AssetThumb assetId={adventure.thumbnailAssetId} preset={adventure.preset} className="aspect-[16/7] w-full" />
            <div className="absolute inset-0 bg-gradient-to-t from-slate-950 via-slate-950/50 to-transparent" />
            <button type="button" onClick={onClose} aria-label="Close" className={`${btn.ghost} absolute right-2 top-2 bg-slate-950/50`}>
              ✕
            </button>
            <div className="absolute inset-x-0 bottom-0 flex items-end gap-3 px-5 pb-2">
              <OutcomeIcon outcome={outcome} />
              <div className="min-w-0">
                <p className="text-xs uppercase tracking-wider text-slate-300">
                  {PRESET_INFO[adventure.preset].label} · {adventure.title}
                </p>
                <h2 id="ending-title" data-testid="end-title" className={`font-serif text-3xl font-bold leading-tight ${tone.title}`}>
                  {OUTCOME_TITLES[outcome]}
                </h2>
              </div>
            </div>
          </div>

          <div className="flex flex-col gap-4 px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-3">
            <p className="text-sm text-slate-400">{questLost ? 'Your quest was lost for good.' : tone.line}</p>
            {story && (
              <div className="font-serif text-[1.05rem] leading-relaxed text-slate-100" data-testid="epilogue">
                {story.split(/\n+/).map((para, i) => (
                  <p key={i} className={i ? 'mt-2' : ''}>
                    {para}
                  </p>
                ))}
              </div>
            )}

            {completed.length > 0 && (
              <section aria-labelledby="ending-quests" data-testid="end-quests">
                <h3 id="ending-quests" className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  Quests completed
                </h3>
                <ul className="mt-1 flex flex-wrap gap-1.5">
                  {completed.map((o) => (
                    <li key={o.id} className={`flex items-center gap-1 rounded-full px-2.5 py-1 text-sm ring-1 ${o.kind === 'primary' ? 'bg-amber-400/10 text-amber-100 ring-amber-400/40' : 'bg-slate-900 text-slate-200 ring-white/10'}`}>
                      <span aria-hidden="true" className="text-emerald-300">
                        ✓
                      </span>
                      {o.title}
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <dl className="grid grid-cols-3 gap-2 sm:grid-cols-6" data-testid="end-stats" aria-busy={recap.status === 'loading'}>
              {(stats ?? statItems({ turns: adventure.turn, rooms: 0, characters: 0, fights: 0, crafts: 0, deaths: adventure.player.deaths })).map((s, i) => (
                <div key={s.label + i} className="flex flex-col items-center rounded-xl bg-slate-900/80 px-1 py-2 ring-1 ring-white/5">
                  <dt className="order-2 text-xs text-slate-400">{s.label}</dt>
                  <dd className="order-1 font-serif text-xl font-bold tabular-nums text-slate-50">{stats || i === 0 || i === 5 ? s.value : '…'}</dd>
                </div>
              ))}
            </dl>
            {recap.status === 'error' && (
              <p className="flex flex-wrap items-center gap-2 text-xs text-slate-400" role="alert">
                Some numbers could not be counted: {recap.error}
                {recap.retry && (
                  <button type="button" className="min-h-10 rounded-full border border-slate-600 px-3 text-slate-200 hover:bg-slate-800" onClick={recap.retry}>
                    Try again
                  </button>
                )}
              </p>
            )}

            {error && (
              <p role="alert" className="text-sm text-red-400">
                {error}
              </p>
            )}

            <div className="flex flex-col gap-2 sm:flex-row">
              <button type="button" className={`${btn.primary} flex-1`} onClick={onPostcard} data-autofocus>
                <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2">
                  <rect x="3" y="5" width="18" height="14" rx="2" />
                  <path d="M3 15l5-4 4 3 3-2 6 4" />
                  <circle cx="16" cy="9" r="1.5" />
                </svg>
                Postcard
              </button>
              <button type="button" className={`${btn.secondary} flex-1`} onClick={onClose}>
                Read the story
              </button>
            </div>

            {full ? (
              <div className="flex flex-col gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3" data-testid="saves-full">
                <p className="text-sm text-amber-100">
                  All {MAX_SAVES} save slots are in use. This finished adventure still takes one until you delete it (make a postcard first if you want to keep it).
                </p>
                <button type="button" className={btn.danger} onClick={() => setConfirm({ thenNew: true })}>
                  Delete it and start a new adventure
                </button>
              </div>
            ) : (
              <button type="button" className={btn.secondary} onClick={onNewAdventure} disabled={savesUsed === null}>
                Start a new adventure
              </button>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <a href="#/" className="min-h-11 content-center text-amber-200 underline-offset-4 hover:underline">
                ← Back to your adventures
              </a>
              {!full && (
                <button type="button" className="min-h-11 px-2 text-slate-400 underline-offset-4 hover:text-red-300 hover:underline" onClick={() => setConfirm({ thenNew: false })}>
                  Delete this adventure
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
      {confirm && (
        <ConfirmDialog
          title="Delete this adventure?"
          confirmLabel={confirm.thenNew ? 'Delete and start new' : 'Delete'}
          busy={busy}
          onConfirm={() => void remove()}
          onCancel={() => setConfirm(null)}
        >
          <p>“{adventure.title}” and its whole story will be gone for good, postcard included. Save the postcard first if you want to keep it.</p>
        </ConfirmDialog>
      )}
    </div>
  )
}
