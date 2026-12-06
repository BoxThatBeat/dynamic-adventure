import { render } from '@testing-library/react'
import type { ReactNode } from 'react'
import { vi } from 'vitest'
import { AuthContext, type AuthState, type AuthUser } from '../auth/authContext'

export const testUser: AuthUser = {
  uid: 'user-1',
  displayName: 'Ada Lovelace',
  email: 'ada@example.com',
  photoURL: null,
}

/** Render UI with a fake auth state (no Firebase). */
export function renderWithAuth(ui: ReactNode, overrides: Partial<AuthState> = {}) {
  const state: AuthState = {
    user: null,
    loading: false,
    error: null,
    signIn: vi.fn<() => Promise<void>>(async () => {}),
    signOut: vi.fn<() => Promise<void>>(async () => {}),
    ...overrides,
  }
  return { state, ...render(<AuthContext.Provider value={state}>{ui}</AuthContext.Provider>) }
}
