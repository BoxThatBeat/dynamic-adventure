import { createContext, useContext } from 'react'

/** The slice of the Firebase user the UI needs. Kept plain so components test without Firebase. */
export interface AuthUser {
  uid: string
  displayName: string | null
  email: string | null
  photoURL: string | null
}

export interface AuthState {
  /** null when signed out. */
  user: AuthUser | null
  /** true until Firebase reports the initial auth state. */
  loading: boolean
  /** Last sign-in error message, if any. */
  error: string | null
  signIn: () => Promise<void>
  signOut: () => Promise<void>
}

export const AuthContext = createContext<AuthState | null>(null)

export function useAuth(): AuthState {
  const value = useContext(AuthContext)
  if (!value) throw new Error('useAuth must be used inside <AuthProvider>')
  return value
}
