import { ACCESS_NOTE_MAX, type AccessRequestSummary } from '@adventure/shared'
import { useId, useState } from 'react'
import { requestAccess } from '../api'
import { useAuth } from '../auth/authContext'
import { Spinner } from '../components/Spinner'
import { btn, input } from '../components/ui'
import { errorText } from '../lib/errors'

function day(ms: number): string {
  return new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
}

export interface RequestScreenProps {
  email: string | null
  /** Their request as the server reported it (null: none yet, or they may ask again). */
  request: AccessRequestSummary | null
  /** The player pressed "Check again" and the answer is still no. */
  stillDenied: boolean
  onCheckAgain: () => void
  /** The request was sent (or the server said they are already let in: `admitted`). */
  onSent: (request: AccessRequestSummary | null, admitted: boolean) => void
  /** The request call (the `requestAccess` callable); injectable for tests. */
  submit?: typeof requestAccess
  /** For tests: "now". */
  nowMs?: number
}

/**
 * M19: shown instead of the game to a signed-in Google account the owner has not let in (it
 * replaces M18's "paste your own key" screen for strangers: only approved people may add a key).
 * Who they are signed in as, an optional short note for the owner, and "Request access"; then a
 * lasting "Request sent" (the server keeps it, so it survives a reload), or "declined" / "access
 * removed" with the date they may ask again. Mobile-first.
 */
export function RequestScreen({ email, request, stillDenied, onCheckAgain, onSent, submit = requestAccess, nowMs }: RequestScreenProps) {
  const { signIn, signOut, error } = useAuth()
  const [switching, setSwitching] = useState(false)
  const [note, setNote] = useState('')
  const [sending, setSending] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const noteId = useId()
  // "Now" for the cool-off, taken once (the server re-checks it anyway).
  const [now] = useState(() => nowMs ?? Date.now())
  const waiting = request?.status === 'pending'
  const refused = request && request.status !== 'pending' ? request : null
  const mayAsk = !waiting && (!refused || refused.retryAtMs === null || refused.retryAtMs <= now)

  async function send(event: React.FormEvent) {
    event.preventDefault()
    if (sending) return
    setSending(true)
    setProblem(null)
    try {
      const res = await submit(note)
      setNote('')
      onSent(res.request, res.admitted)
    } catch (err) {
      setProblem(errorText(err))
    } finally {
      setSending(false)
    }
  }

  return (
    <main
      className="flex min-h-dvh flex-col items-center gap-5 bg-slate-900 px-4 pt-[max(2rem,env(safe-area-inset-top))] pb-[max(2rem,env(safe-area-inset-bottom))] text-slate-100"
      data-testid="request-screen"
    >
      <div className="flex w-full max-w-md flex-col gap-3">
        <h1 className="text-3xl font-bold">{waiting ? 'Request sent' : 'Ask to play'}</h1>
        <p className="text-sm text-slate-400">
          Signed in as{' '}
          <strong className="break-all text-slate-200" data-testid="not-invited-email">
            {email ?? 'an account without an email address'}
          </strong>
          .
        </p>
        {waiting ? (
          <p role="status" className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-emerald-100" data-testid="request-status">
            Request sent — you’ll get in once it’s approved. Sent {day(request.createdAtMs)}. Come back later and press Check again.
          </p>
        ) : (
          <p className="text-slate-200">
            Find Your Own Adventure is invite-only. Ask the owner to let you in: once they approve, you add your own Gemini API key (billed to your own Google account)
            and play.
          </p>
        )}
        {refused && (
          <p role="status" className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-amber-100" data-testid="request-status">
            {refused.status === 'declined' ? 'Your request was declined.' : 'The owner has removed your access. Your adventures are kept, but you can’t open them unless you’re let in again.'}{' '}
            {mayAsk ? 'You can ask again.' : `You can ask again after ${day(refused.retryAtMs!)}.`}
          </p>
        )}
      </div>

      {mayAsk && (
        <form className="flex w-full max-w-md flex-col gap-3" onSubmit={(e) => void send(e)}>
          <label htmlFor={noteId} className="text-sm font-medium text-slate-200">
            A note for the owner (optional)
          </label>
          <textarea
            id={noteId}
            className={`${input} min-h-24 resize-y`}
            maxLength={ACCESS_NOTE_MAX}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Who you are, so they know it’s you"
            autoComplete="off"
          />
          <p className="text-right text-xs text-slate-500">
            {note.length}/{ACCESS_NOTE_MAX}
          </p>
          <button type="submit" className={btn.primary} disabled={sending}>
            {sending ? (
              <>
                <Spinner /> Sending…
              </>
            ) : (
              'Request access'
            )}
          </button>
          {problem && (
            <p role="alert" className="text-sm text-red-300" data-testid="request-problem">
              {problem}
            </p>
          )}
        </form>
      )}

      <div className="flex w-full max-w-md flex-col gap-2 border-t border-slate-800 pt-4">
        <p className="text-sm text-slate-400">Already let in with a different Google account, or just approved?</p>
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
          <button type="button" className={btn.secondary} onClick={onCheckAgain}>
            Check again
          </button>
          <button
            type="button"
            className={btn.secondary}
            disabled={switching}
            onClick={() => {
              setSwitching(true)
              void signIn().finally(() => setSwitching(false))
            }}
          >
            Sign in with a different account
          </button>
          <button type="button" className={btn.ghost} onClick={() => void signOut()}>
            Sign out
          </button>
        </div>
        <p role="status" className="min-h-5 text-sm text-amber-300">
          {stillDenied ? (waiting ? 'Not approved yet.' : 'Still not let in.') : ''}
        </p>
        {error && (
          <p role="alert" className="text-sm text-red-400">
            {error}
          </p>
        )}
      </div>
    </main>
  )
}
