import { MAX_DEATHS, type ClientPlayerAction, type EventOf, type Item } from '@adventure/shared'
import { useEffect, useRef, type ReactNode } from 'react'
import type { DeathNotice } from '../../lib/combat'
import { btn } from '../ui'
import { useFocusTrap } from '../../lib/focusTrap'

/**
 * After a fight (M6): "Victory!" (or "You got away" / "They stand down") with the loot the
 * defeated dropped that is still on the ground, each one tap to pick up.
 */
export function FightOverCard({
  outcome,
  loot,
  hotbarFull,
  busy,
  onAction,
  onClose,
}: {
  outcome: EventOf<'combat_ended'>['outcome']
  loot: Item[]
  hotbarFull: boolean
  busy: boolean
  onAction: (a: ClientPlayerAction) => void
  onClose: () => void
}) {
  const title = outcome === 'victory' ? 'Victory!' : outcome === 'fled' ? 'You got away' : outcome === 'truce' ? 'They stand down' : 'The fight is over'
  return (
    <section aria-label="Fight over" data-testid="fight-over" className="flex flex-col gap-2 rounded-xl border border-amber-500/50 bg-amber-500/10 p-2.5">
      <div className="flex items-center gap-2">
        <h3 className="font-semibold text-amber-200">{title}</h3>
        {loot.length > 0 && <span className="text-xs text-slate-300">Loot on the ground:</span>}
        <button type="button" className="ml-auto min-h-9 rounded-lg px-2 text-sm text-slate-300 hover:bg-slate-800" onClick={onClose} aria-label="Close">
          ✕
        </button>
      </div>
      {loot.length > 0 && (
        <ul className="flex flex-wrap gap-1.5">
          {loot.map((it) => (
            <li key={it.id}>
              <button
                type="button"
                data-testid="loot-pick-up"
                className={`${btn.chip} border-amber-400/60`}
                disabled={busy || hotbarFull}
                title={hotbarFull ? 'Your hotbar is full' : undefined}
                onClick={() => onAction({ kind: 'pick_up', itemId: it.id })}
              >
                Take {it.name}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

/** Modal frame: dims the game, focuses its main button, Escape closes when allowed. */
function Modal({ label, children, onClose, tone }: { label: string; children: ReactNode; onClose?: () => void; tone: string }) {
  const ref = useRef<HTMLDivElement>(null)
  useFocusTrap(ref)
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('[data-autofocus]')?.focus()
    if (!onClose) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-sm" role="presentation">
      <div ref={ref} role="dialog" aria-modal="true" aria-label={label} className={`flex w-full max-w-sm flex-col items-center gap-3 rounded-2xl border p-5 text-center shadow-2xl ${tone}`}>
        {children}
      </div>
    </div>
  )
}

/**
 * The player fell (M6) but has lives left: they wake in the room they came from (M20; where they
 * fell when there is none) with the checkpoint's health. One tap to carry on.
 */
export function DeathScreen({ notice, roomName, onContinue }: { notice: DeathNotice; roomName: string | null; onContinue: () => void }) {
  // M11: the main quest's condition broke. The very same flow as a death (a life, the checkpoint);
  // only the words differ.
  const lost = notice.kind === 'objective_lost'
  const title = lost ? 'The quest is lost' : 'You fell'
  return (
    <Modal label={title} onClose={onContinue} tone="border-red-500/50 bg-slate-950">
      {/* A broken heart (drawn, so it looks the same everywhere; no emoji). */}
      <svg aria-hidden="true" viewBox="0 0 24 24" className="h-10 w-10 text-red-500" fill="currentColor">
        <path d="M11 6.2C9.4 4.9 8.2 4.5 6.6 4.5 3 4.5.9 8.2 2.4 11.7 4.5 16.4 11 20.6 11 20.6l1.2-5.1-2.4-3.3 2.6-2.7z" />
        <path d="M13 20.6s6.5-4.2 8.6-8.9c1.5-3.5-.6-7.2-4.2-7.2-1.6 0-2.8.4-4.4 1.7l1.4 3.3-2.6 2.8 2.3 3.2z" />
      </svg>
      <h2 className="text-xl font-bold text-red-200">{title}</h2>
      <p className="text-sm text-slate-300">{lost ? `${notice.cause}, and with them the quest.` : notice.cause}</p>
      <p className="text-sm text-slate-200" data-testid="death-restore">
        {lost ? 'Time turns back. You find yourself ' : 'You wake '}
        {roomName ? `in ${roomName}` : 'at your last checkpoint'}
        {notice.restored ? ` with ${notice.restored.hp} HP` : ''}
        {lost ? ', and all is as it was.' : '.'}
      </p>
      <p className="text-sm font-semibold text-amber-200" data-testid="lives-left">
        {notice.livesLeft} of {MAX_DEATHS} lives left
      </p>
      <button type="button" className={btn.primary} data-autofocus onClick={onContinue}>
        {lost ? 'Try again' : 'Get up'}
      </button>
    </Modal>
  )
}
