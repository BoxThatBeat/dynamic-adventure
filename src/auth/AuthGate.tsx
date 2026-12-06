import type { ReactNode } from 'react'
import { useAuth } from './authContext'
import { SignInScreen } from './SignInScreen'

/** Renders children only for a signed-in user; otherwise the sign-in screen. */
export function AuthGate({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth()
  if (loading) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-slate-900 text-slate-400" aria-busy="true">
        Loading…
      </main>
    )
  }
  if (!user) return <SignInScreen />
  return <>{children}</>
}
