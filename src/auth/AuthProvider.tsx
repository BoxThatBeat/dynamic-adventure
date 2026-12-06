import { getRedirectResult, onAuthStateChanged, signOut as fbSignOut } from 'firebase/auth'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { auth } from '../firebase'
import { AuthContext, type AuthState, type AuthUser } from './authContext'
import { IGNORED_AUTH_ERRORS, signInErrorText, signInWithGoogle } from './signIn'

/** Google sign-in only (see .planning/README.md). */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(
    () =>
      onAuthStateChanged(auth, (fbUser) => {
        setUser(
          fbUser
            ? {
                uid: fbUser.uid,
                displayName: fbUser.displayName,
                email: fbUser.email,
                photoURL: fbUser.photoURL,
              }
            : null,
        )
        setLoading(false)
      }),
    [],
  )

  // A redirect sign-in comes back here: surface its error, if any.
  useEffect(() => {
    getRedirectResult(auth).catch((err: { code?: string; message?: string }) => {
      if (err.code && IGNORED_AUTH_ERRORS.has(err.code)) return
      setError(signInErrorText(err.code, err.message ?? String(err)))
    })
  }, [])

  const value = useMemo<AuthState>(
    () => ({
      user,
      loading,
      error,
      signIn: async () => {
        setError(null)
        setError(await signInWithGoogle(auth))
      },
      signOut: () => fbSignOut(auth),
    }),
    [user, loading, error],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
