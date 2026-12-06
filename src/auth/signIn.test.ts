import type { Auth } from 'firebase/auth'
import { describe, expect, it, vi } from 'vitest'

vi.mock('firebase/auth', () => ({
  GoogleAuthProvider: class {
    setCustomParameters() {}
  },
  signInWithPopup: vi.fn<() => Promise<void>>(),
  signInWithRedirect: vi.fn<() => Promise<void>>(),
}))

const { signInWithGoogle } = await import('./signIn')
const auth = {} as Auth

describe('Google sign-in (M8)', () => {
  it('falls back to a redirect when the popup is blocked', async () => {
    const deps = { signInWithPopup: vi.fn<() => Promise<never>>(async () => Promise.reject({ code: 'auth/popup-blocked', message: 'blocked' })), signInWithRedirect: vi.fn<() => Promise<void>>(async () => {}) }
    await expect(signInWithGoogle(auth, deps as never)).resolves.toBeNull()
    expect(deps.signInWithRedirect).toHaveBeenCalledOnce()
  })

  it('a closed popup is not an error; other failures get friendly text', async () => {
    const closed = { signInWithPopup: vi.fn<() => Promise<never>>(async () => Promise.reject({ code: 'auth/popup-closed-by-user' })), signInWithRedirect: vi.fn<() => Promise<void>>() }
    await expect(signInWithGoogle(auth, closed as never)).resolves.toBeNull()
    expect(closed.signInWithRedirect).not.toHaveBeenCalled()
    const offline = { signInWithPopup: vi.fn<() => Promise<never>>(async () => Promise.reject({ code: 'auth/network-request-failed', message: 'x' })), signInWithRedirect: vi.fn<() => Promise<void>>() }
    await expect(signInWithGoogle(auth, offline as never)).resolves.toMatch(/Could not reach Google/)
  })
})
