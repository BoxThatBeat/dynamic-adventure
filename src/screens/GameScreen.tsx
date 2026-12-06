import { PRESET_INFO, type ClientPlayerAction } from '@adventure/shared'
import { useEffect, useState } from 'react'
import { ensureOrientation, playerAction, takeTurn } from '../api'
import { Spinner } from '../components/Spinner'
import { CombatPanel } from '../components/game/CombatPanel'
import { PlayerPanel } from '../components/game/PlayerPanel'
import { SavedIndicator } from '../components/game/SavedIndicator'
import { ScenePlaceholder } from '../components/game/ScenePlaceholder'
import { StoryLog } from '../components/game/StoryLog'
import { TurnInput } from '../components/game/TurnInput'
import { btn } from '../components/ui'
import { useAdventureLive } from '../hooks/useAdventureLive'
import { toCallError, type CallError } from '../lib/errors'
import { useOrientation } from '../lib/orientation'
import { useNow } from '../lib/time'

const LOG_PREF_KEY = 'fyoa.logOpen'
/** Matches the server's TURN_LOCK_TTL_MS: an older lock is abandoned and no longer blocks input. */
const TURN_LOCK_TTL_MS = 150_000
/** Event-handler timestamps (kept out of render). */
const clock = () => Date.now()

type Pending = { kind: 'turn' | 'action'; label: string } | null
type Failure = { error: CallError; retry: (() => void) | null } | null

export function GameScreen({ adventureId }: { adventureId: string }) {
  const live = useAdventureLive(adventureId)
  const orientation = useOrientation()
  const [text, setText] = useState('')
  const [pending, setPending] = useState<Pending>(null)
  const [failure, setFailure] = useState<Failure>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [savedAt, setSavedAt] = useState<number | null>(null)
  const [logOpen, setLogOpen] = useState(() => localStorage.getItem(LOG_PREF_KEY) !== 'false')
  const { adventure, room, characters, turns } = live
  const now = useNow(5000)

  useEffect(() => localStorage.setItem(LOG_PREF_KEY, String(logOpen)), [logOpen])

  // A room opened in an orientation it has no background for yet (rotated device, other
  // screen): ask the server to queue that variant (M3 generates it).
  const missingVariant = !!room && room.background.variants[orientation] === null
  useEffect(() => {
    if (!missingVariant || adventure?.status !== 'active') return
    ensureOrientation({ adventureId, orientation }).catch((err) => console.warn('ensureOrientation failed', err))
  }, [adventureId, orientation, missingVariant, adventure?.status])

  async function submitTurn(input: string) {
    if (!adventure) return
    setPending({ kind: 'turn', label: input })
    setFailure(null)
    setNotice(null)
    try {
      await takeTurn({ adventureId, text: input, orientation, expectedTurn: adventure.turn })
      setText((current) => (current.trim() === input ? '' : current))
      setSavedAt(clock())
    } catch (err) {
      const error = toCallError(err)
      setFailure({ error, retry: error.retryable ? () => void submitTurn(input) : null })
    } finally {
      setPending(null)
    }
  }

  async function submitAction(action: ClientPlayerAction) {
    setPending({ kind: 'action', label: action.kind.replace(/_/g, ' ') })
    setFailure(null)
    setNotice(null)
    try {
      const res = await playerAction({ adventureId, action, orientation })
      if (res.status === 'rejected') setNotice(res.narration)
      else setSavedAt(clock())
    } catch (err) {
      const error = toCallError(err)
      setFailure({ error, retry: error.retryable ? () => void submitAction(action) : null })
    } finally {
      setPending(null)
    }
  }

  if (live.status === 'loading') {
    return (
      <main className="flex min-h-dvh items-center justify-center gap-2 text-slate-400" aria-busy="true">
        <Spinner /> Opening your adventure…
      </main>
    )
  }
  if (live.status !== 'ready' || !adventure) {
    return (
      <main className="flex min-h-dvh flex-col items-center justify-center gap-4 px-4 text-center">
        <p className="text-slate-300">{live.status === 'missing' ? 'This adventure no longer exists.' : `Could not open this adventure: ${live.error}`}</p>
        <a href="#/" className={btn.primary}>
          Back to your adventures
        </a>
      </main>
    )
  }

  const ended = adventure.status === 'ended'
  const otherTabBusy = !pending && !!adventure.lock && now - adventure.lock.startedAtMs < TURN_LOCK_TTL_MS
  const busy = !!pending || otherTabBusy
  const serverError = !failure && !pending && adventure.lastError ? adventure.lastError : null

  return (
    <div className="flex h-dvh flex-col overflow-hidden wide:grid wide:grid-cols-[minmax(0,1fr)_minmax(20rem,30rem)] wide:grid-rows-[auto_minmax(0,1fr)]">
      <header className="flex shrink-0 items-center gap-2 border-b border-slate-800 bg-slate-950 px-2 pb-1.5 pt-[max(0.375rem,env(safe-area-inset-top))] wide:col-span-2 wide:px-4">
        <a href="#/" className={btn.ghost} aria-label="Back to your adventures">
          ←<span className="hidden sm:inline">Saves</span>
        </a>
        <div className="min-w-0 flex-1">
          <h1 className="truncate font-semibold leading-tight">{adventure.title}</h1>
          <p className="flex flex-wrap items-center gap-x-2 text-xs text-slate-400">
            <span>
              {PRESET_INFO[adventure.preset].label} · Act {adventure.act} · Turn {adventure.turn}
            </span>
            <SavedIndicator flashAt={savedAt} updatedAtMs={adventure.updatedAtMs} />
          </p>
        </div>
        <button type="button" className={btn.ghost} aria-pressed={logOpen} onClick={() => setLogOpen((v) => !v)}>
          {logOpen ? 'Hide log' : 'Show log'}
        </button>
      </header>

      <div className={`${logOpen ? 'h-[30dvh]' : 'min-h-[30dvh] flex-1'} shrink-0 wide:h-auto wide:min-h-0`}>
        <ScenePlaceholder preset={adventure.preset} room={room} characters={characters} />
      </div>

      <section className={`flex min-h-0 flex-col ${logOpen ? 'flex-1' : 'shrink-0'} wide:flex-1 wide:border-l wide:border-slate-800`} aria-label="Story">
        <div
          className={`overflow-y-auto overscroll-contain px-4 py-3 ${logOpen ? 'min-h-0 flex-1' : 'max-h-[28dvh] wide:min-h-0 wide:flex-1 wide:max-h-none'}`}
        >
          <StoryLog turns={turns} pending={pending?.kind === 'turn' ? pending.label : null} expanded={logOpen} />
        </div>

        <div className="flex shrink-0 flex-col gap-2 border-t border-slate-800 bg-slate-950 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2">
          {/* Controls scroll on short screens (phone in landscape, keyboard open) so the input stays visible. */}
          <div className="flex max-h-[45dvh] flex-col gap-2 overflow-y-auto overscroll-contain">
            {failure && (
              <div role="alert" className="flex items-center gap-2 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-200">
                <span className="flex-1">{failure.error.message}</span>
                {failure.retry && (
                  <button type="button" className={btn.secondary} onClick={failure.retry}>
                    Retry
                  </button>
                )}
              </div>
            )}
            {serverError && (
              <div role="alert" className="flex items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-100">
                <span className="flex-1">
                  “{serverError.input}” didn't go through: {serverError.message}
                </span>
                <button type="button" className={btn.secondary} onClick={() => void submitTurn(serverError.input)}>
                  Retry
                </button>
              </div>
            )}
            {notice && (
              <p role="status" className="rounded-lg bg-slate-800 px-3 py-2 text-sm text-slate-200">
                {notice}
              </p>
            )}
            {pending?.kind === 'action' && (
              <p className="flex items-center gap-2 text-sm text-slate-400">
                <Spinner /> {pending.label}…
              </p>
            )}
            {otherTabBusy && (
              <p className="flex items-center gap-2 text-sm text-slate-400">
                <Spinner /> A turn is being played in another window…
              </p>
            )}

            {ended ? (
              <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3">
                <p className="font-semibold text-amber-200">The adventure has ended{adventure.ending ? ` — ${adventure.ending.outcome}` : ''}.</p>
                {adventure.ending?.summary && <p className="mt-1 text-sm text-slate-200">{adventure.ending.summary}</p>}
                <a href="#/" className={`${btn.secondary} mt-2`}>
                  Back to your adventures
                </a>
              </div>
            ) : (
              <>
                {adventure.combat && <CombatPanel adventure={adventure} characters={characters} disabled={busy} onAction={(a) => void submitAction(a)} />}
                <PlayerPanel adventure={adventure} room={room} disabled={busy} onAction={(a) => void submitAction(a)} onSuggest={setText} />
              </>
            )}
          </div>
          {!ended && <TurnInput value={text} onChange={setText} onSubmit={(t) => void submitTurn(t)} disabled={otherTabBusy} pending={!!pending} />}
        </div>
      </section>
    </div>
  )
}
