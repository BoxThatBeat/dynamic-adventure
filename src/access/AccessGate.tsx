import type { AccessDenial, GetAccessResponse, KeySummary } from '@adventure/shared'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { getAccess } from '../api'
import { useAuth } from '../auth/authContext'
import { Spinner } from '../components/Spinner'
import { btn } from '../components/ui'
import { errorText } from '../lib/errors'
import { AccessContext } from './accessContext'
import { KeyScreen } from './KeyScreen'
import { NotInvitedScreen } from './NotInvitedScreen'
import { onNotInvited } from './notInvited'

type AccessState =
  | { status: 'checking' }
  | { status: 'allowed'; access: GetAccessResponse }
  | { status: 'denied'; email: string | null; reason: AccessDenial; key: KeySummary | null; rechecked: boolean }
  | { status: 'error'; message: string }

export interface AccessGateProps {
  children: ReactNode
  /** The access check (the `getAccess` callable); injectable for tests. */
  check?: () => Promise<GetAccessResponse>
}

/**
 * Inside <AuthGate>: asks the server once whether the signed-in account is on the guest list
 * (or, M18, has its own valid Gemini key) and renders the game only if it is. A stranger sees the
 * key screen (M18: paste your own key; a sign-in that cannot be matched to an address safely
 * still gets the not-invited screen) and nothing else: no game UI, no Firestore listeners, no
 * callables but getAccess and setGeminiKey until they are let in.
 * A `not_invited` refusal from any callable later on (access removed mid-session) switches to
 * the same screen. A different account (new uid) is checked afresh.
 */
export function AccessGate({ children, check = getAccess }: AccessGateProps) {
  const { user } = useAuth()
  if (!user) return null
  return (
    <AccessCheck key={user.uid} check={check}>
      {children}
    </AccessCheck>
  )
}

function AccessCheck({ children, check }: { children: ReactNode; check: () => Promise<GetAccessResponse> }) {
  const { user, signOut } = useAuth()
  const [state, setState] = useState<AccessState>({ status: 'checking' })
  // Bumped by every new check and by a mid-session refusal: only the latest answer counts.
  const generation = useRef(0)

  const ask = useCallback(
    async (isCurrent: () => boolean, recheck: boolean) => {
      try {
        const access = await check()
        if (!isCurrent()) return
        setState(
          access.allowed
            ? { status: 'allowed', access }
            : { status: 'denied', email: access.email, reason: access.reason ?? 'not_invited', key: access.key ?? null, rechecked: recheck },
        )
      } catch (err) {
        if (isCurrent()) setState({ status: 'error', message: errorText(err) })
      }
    },
    [check],
  )

  // Once per mounted account (a ref, so StrictMode's double effect run in development does not
  // ask twice). An answer arriving after unmount is simply dropped by React.
  const started = useRef(false)
  useEffect(() => {
    if (started.current) return
    started.current = true
    const gen = generation.current
    void ask(() => generation.current === gen, false)
  }, [ask])

  const checkAgain = useCallback(
    (recheck: boolean) => {
      const gen = ++generation.current
      setState({ status: 'checking' })
      void ask(() => generation.current === gen, recheck)
    },
    [ask],
  )
  // Settings re-asks after replacing or removing a key, without the "checking" flash for a yes.
  const refresh = useCallback(() => {
    const gen = ++generation.current
    void ask(() => generation.current === gen, false)
  }, [ask])
  const info = useMemo(() => (state.status === 'allowed' ? { access: state.access, recheck: refresh } : null), [state, refresh])

  useEffect(
    () =>
      onNotInvited((reason) => {
        generation.current++
        setState({ status: 'denied', email: null, reason, key: null, rechecked: false })
      }),
    [],
  )

  if (state.status === 'allowed') return <AccessContext.Provider value={info}>{children}</AccessContext.Provider>
  if (state.status === 'denied' && (state.reason === 'not_invited' || state.reason === 'key_invalid')) {
    return (
      <KeyScreen
        email={state.email ?? user?.email ?? null}
        reason={state.reason}
        storedKey={state.key}
        stillDenied={state.rechecked}
        onCheckAgain={() => checkAgain(true)}
        onKeySaved={() => checkAgain(false)}
      />
    )
  }
  if (state.status === 'denied') {
    return <NotInvitedScreen email={state.email ?? user?.email ?? null} reason={state.reason} stillDenied={state.rechecked} onCheckAgain={() => checkAgain(true)} />
  }
  if (state.status === 'error') {
    return (
      <main className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-slate-900 px-4 py-[max(1.5rem,env(safe-area-inset-top))] text-center text-slate-100">
        <h1 className="text-2xl font-bold">Couldn’t check your invitation</h1>
        <p role="alert" className="max-w-md text-slate-300">
          {state.message}
        </p>
        <div className="flex w-full max-w-xs flex-col gap-3">
          <button type="button" className={btn.primary} onClick={() => checkAgain(false)}>
            Try again
          </button>
          <button type="button" className={btn.secondary} onClick={() => void signOut()}>
            Sign out
          </button>
        </div>
      </main>
    )
  }
  return (
    <main className="flex min-h-dvh items-center justify-center gap-2 bg-slate-900 text-slate-400" aria-busy="true">
      <Spinner /> Checking your invitation…
    </main>
  )
}
