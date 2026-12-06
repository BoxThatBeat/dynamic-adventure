import { GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signOut as fbSignOut } from 'firebase/auth'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { auth } from '../firebase'
import { AuthContext, type AuthState, type AuthUser } from './authContext'

const provider = new GoogleAuthProvider()
provider.setCustomParameters({ prompt: 'select_account' })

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

  const value = useMemo<AuthState>(
    () => ({
      user,
      loading,
      error,
      signIn: async () => {
        setError(null)
        try {
          await signInWithPopup(auth, provider)
        } catch (err) {
          const code = (err as { code?: string }).code
          if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') return
          setError(err instanceof Error ? err.message : String(err))
        }
      },
      signOut: () => fbSignOut(auth),
    }),
    [user, loading, error],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
