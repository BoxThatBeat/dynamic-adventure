import { useEffect, useRef } from 'react'
import { useFocusTrap } from '../../lib/focusTrap'
import type { GameToast, ToastTone } from '../../lib/notices'
import type { JournalQuest, JournalStep, JournalView } from '../../lib/objectives'
import { btn } from '../ui'

/**
 * The journal (M11): the main quest with the steps of the current chapter, open side quests,
 * and the ones that are over. Opened from a button in the story sheet (thumb reach, never over
 * the sprites or the hotbar). Ticks, never numbers.
 */

function BookIcon({ className = 'h-5 w-5' }: { className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 5.5A2.5 2.5 0 016.5 3H20v15H6.5A2.5 2.5 0 004 20.5z" />
      <path d="M4 20.5A2.5 2.5 0 006.5 23H20v-5" />
      <path d="M9 8h7M9 12h5" />
    </svg>
  )
}

export function JournalButton({ onOpen, compact = false }: { onOpen: () => void; compact?: boolean }) {
  return (
    <button
      type="button"
      data-testid="journal-button"
      aria-haspopup="dialog"
      aria-label="Journal: your quests"
      onClick={onOpen}
      className={`inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-lg border border-amber-400/40 bg-amber-400/10 px-3 text-sm font-medium text-amber-100 hover:bg-amber-400/20 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-300 ${compact ? 'min-h-9 px-2 text-xs' : ''}`}
    >
      <BookIcon className={compact ? 'h-4 w-4' : 'h-5 w-5'} />
      Journal
    </button>
  )
}

const STEP_WORDS: Record<JournalStep['state'], string> = { done: 'done', open: 'to do', waived: 'no longer needed' }

function StepList({ steps }: { steps: JournalStep[] }) {
  if (!steps.length) return <p className="text-sm text-slate-400">Follow the story where it leads.</p>
  return (
    <ul className="flex flex-col gap-1" aria-label="Steps">
      {steps.map((s) => (
        <li key={s.id} data-step-state={s.state} className={`flex items-start gap-2 text-sm ${s.state === 'open' ? 'text-slate-100' : 'text-slate-400'}`}>
          <span
            aria-hidden="true"
            className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border text-[11px] leading-none ${s.state === 'done' ? 'border-emerald-400 bg-emerald-500/80 text-slate-950' : s.state === 'waived' ? 'border-slate-500 text-slate-400' : 'border-slate-400'}`}
          >
            {s.state === 'done' ? '✓' : s.state === 'waived' ? '–' : ''}
          </span>
          <span className={s.state === 'waived' ? 'line-through decoration-slate-500' : ''}>{s.label}</span>
          <span className="sr-only">({STEP_WORDS[s.state]})</span>
        </li>
      ))}
    </ul>
  )
}

function Warnings({ items }: { items: string[] }) {
  if (!items.length) return null
  return (
    <ul className="flex flex-col gap-1" aria-label="Must not happen">
      {items.map((w) => (
        <li key={w} className="flex items-start gap-2 text-sm text-rose-200" data-testid="quest-warning">
          <svg aria-hidden="true" viewBox="0 0 24 24" className="mt-0.5 h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M12 3l10 18H2z" />
            <path d="M12 10v4M12 17.5v.5" />
          </svg>
          {w}
        </li>
      ))}
    </ul>
  )
}

const PAST_WORDS: Record<JournalQuest['status'], string> = { active: '', completed: 'Done', failed: 'Failed', expired: 'Passed by' }

function QuestBlock({ q, main = false }: { q: JournalQuest; main?: boolean }) {
  return (
    <article className={`flex flex-col gap-2 rounded-xl p-3 ${main ? 'border border-amber-400/40 bg-amber-400/5' : 'border border-slate-700 bg-slate-900/70'}`} data-testid={main ? 'journal-main' : 'journal-quest'} aria-label={q.title}>
      <header className="flex flex-wrap items-baseline gap-x-2">
        <h4 className={`font-serif text-lg font-bold leading-tight ${main ? 'text-amber-200' : 'text-slate-50'}`}>{q.title}</h4>
        {q.status !== 'active' && <span className={`text-xs font-semibold uppercase tracking-wide ${q.status === 'completed' ? 'text-emerald-300' : 'text-rose-300'}`}>{q.status === 'completed' ? 'Complete' : q.status === 'failed' ? 'Lost' : PAST_WORDS[q.status]}</span>}
      </header>
      {q.giver && <p className="-mt-1 text-xs text-slate-400">Asked by {q.giver}</p>}
      {q.description && <p className="text-sm leading-snug text-slate-300">{q.description}</p>}
      {q.status === 'active' && <StepList steps={q.steps} />}
      <Warnings items={q.warnings} />
      {q.reward && q.status === 'active' && <p className="text-xs text-amber-100/80">Reward: {q.reward}</p>}
    </article>
  )
}

export function JournalSheet({ view, onClose }: { view: JournalView; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  useFocusTrap(ref)
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('[data-autofocus]')?.focus()
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-slate-950/60 backdrop-blur-[2px] sm:items-center sm:p-6" role="presentation" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby="journal-title"
        data-testid="journal"
        className="flex max-h-[85dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-2xl border border-slate-700 bg-slate-950 shadow-2xl sm:rounded-2xl"
      >
        <header className="flex items-center gap-2 border-b border-slate-800 px-4 py-2">
          <BookIcon className="h-5 w-5 text-amber-200" />
          <h2 id="journal-title" className="flex-1 font-semibold text-slate-50">
            Journal
          </h2>
          <button type="button" className={btn.ghost} onClick={onClose} aria-label="Close the journal" data-autofocus>
            ✕
          </button>
        </header>
        <div className="flex flex-col gap-4 overflow-y-auto overscroll-contain px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3">
          <section aria-labelledby="journal-main-h" className="flex flex-col gap-2">
            <h3 id="journal-main-h" className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Main quest
            </h3>
            {view.main ? <QuestBlock q={view.main} main /> : <p className="text-sm text-slate-400">Nothing is written here yet.</p>}
          </section>
          <section aria-labelledby="journal-side-h" className="flex flex-col gap-2">
            <h3 id="journal-side-h" className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Side quests
            </h3>
            {view.active.length ? view.active.map((q) => <QuestBlock key={q.id} q={q} />) : <p className="text-sm text-slate-400">None right now. The people you meet may ask for your help.</p>}
          </section>
          {view.past.length > 0 && (
            <details className="group rounded-xl border border-slate-800 bg-slate-900/40" data-testid="journal-past">
              <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 px-3 text-sm text-slate-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-300">
                <span aria-hidden="true" className="transition-transform group-open:rotate-90">
                  ›
                </span>
                Finished and lost quests
              </summary>
              <ul className="flex flex-col gap-1.5 px-3 pb-3">
                {view.past.map((q) => (
                  <li key={q.id} className="text-sm text-slate-300" data-status={q.status}>
                    <span className={q.status === 'completed' ? 'text-emerald-300' : 'text-rose-300'}>{PAST_WORDS[q.status]}:</span> {q.title}
                    {q.status !== 'completed' && q.closedReason && <span className="text-slate-400"> ({q.closedReason})</span>}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      </div>
    </div>
  )
}

/**
 * The main quest, shown once when a new adventure's first scene is revealed (M11): a card in the
 * story sheet (it never covers the scene), gone after "Got it" or the first turn.
 */
export function QuestIntro({ quest, onOpen, onClose }: { quest: JournalQuest; onOpen: () => void; onClose: () => void }) {
  return (
    <section aria-labelledby="quest-intro-title" data-testid="quest-intro" className="flex flex-col gap-1.5 rounded-xl border border-amber-400/50 bg-amber-400/10 p-2.5">
      <p className="text-[11px] font-semibold uppercase tracking-wider text-amber-200/80">Your quest</p>
      <h3 id="quest-intro-title" className="font-serif text-base font-bold leading-tight text-amber-100">
        {quest.title}
      </h3>
      {quest.description && <p className="text-sm leading-snug text-slate-200">{quest.description}</p>}
      <Warnings items={quest.warnings} />
      <div className="mt-0.5 flex flex-wrap justify-end gap-2">
        <button type="button" className={`${btn.secondary} min-h-10 py-1 text-sm`} onClick={onOpen}>
          Open journal
        </button>
        <button type="button" className={`${btn.primary} min-h-10 py-1 text-sm`} onClick={onClose}>
          Got it
        </button>
      </div>
    </section>
  )
}

const TONE: Record<ToastTone, string> = {
  new: 'border-amber-400/60 text-amber-100',
  progress: 'border-emerald-400/60 text-emerald-100',
  done: 'border-emerald-400/70 text-emerald-100',
  lost: 'border-rose-400/60 text-rose-100',
  gain: 'border-emerald-400/50 text-emerald-100',
  loss: 'border-rose-400/60 text-rose-100',
  growth: 'border-violet-300/80 bg-violet-950/90 font-semibold text-violet-100',
  item: 'border-amber-300/50 text-amber-100',
  warn: 'border-amber-400/80 bg-amber-950/90 font-medium text-amber-50',
}

const ICON: Record<ToastTone, string> = { new: '✦', progress: '✓', done: '✓', lost: '✕', gain: '▲', loss: '▼', growth: '★', item: '◇', warn: '!' }

/**
 * Brief notes over the top of the scene: quest changes (M11), changes to the player's numbers and
 * spent items (M12), and a rejected input. They never take taps (pointer-events: none).
 */
export function ObjectiveToasts({ toasts }: { toasts: readonly GameToast[] }) {
  return (
    <div aria-live="polite" className="pointer-events-none absolute inset-x-0 top-[calc(var(--scene-top-inset,0.75rem)+2.75rem)] z-30 flex flex-col items-center gap-1.5 px-4" data-testid="objective-toasts">
      {toasts.map((t) => (
        <p key={t.key} data-testid="objective-toast" data-tone={t.tone} className={`flex max-w-sm items-center gap-2 rounded-full border bg-slate-950/90 px-3 py-1.5 text-sm shadow-lg backdrop-blur-sm ${TONE[t.tone]}`}>
          <span aria-hidden="true">{ICON[t.tone]}</span>
          {t.text}
        </p>
      ))}
    </div>
  )
}
