import { GoogleAuthProvider, signInWithPopup, signInWithRedirect, type Auth } from 'firebase/auth'

const provider = new GoogleAuthProvider()
provider.setCustomParameters({ prompt: 'select_account' })

/** Popup problems that a full-page redirect sign-in avoids (popup blockers, in-app browsers, home-screen apps). */
const USE_REDIRECT = new Set(['auth/popup-blocked', 'auth/operation-not-supported-in-this-environment', 'auth/web-storage-unsupported'])
/** The player closed the popup or started another one: not an error. */
export const IGNORED_AUTH_ERRORS = new Set(['auth/popup-closed-by-user', 'auth/cancelled-popup-request', 'auth/user-cancelled'])

/** Friendly text for a Firebase Auth error code. */
export function signInErrorText(code: string | undefined, fallback: string): string {
  switch (code) {
    case 'auth/network-request-failed':
      return 'Could not reach Google. Check your connection and try again.'
    case 'auth/unauthorized-domain':
      return 'Sign-in is not enabled for this web address yet (add it to Authorized domains in the Firebase console).'
    case 'auth/too-many-requests':
      return 'Too many sign-in attempts. Wait a minute and try again.'
    case 'auth/user-disabled':
      return 'This account has been disabled.'
    case 'auth/internal-error':
      return 'Sign-in failed on Google’s side. Try again in a moment.'
    default:
      return `Sign-in failed: ${fallback}`
  }
}

/** Installed to the home screen (iOS/Android standalone): popups open outside the app, so redirect instead. */
function standalone(): boolean {
  return typeof window !== 'undefined' && (window.matchMedia?.('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true)
}

/**
 * Google sign-in with a popup, falling back to a full-page redirect when the popup is blocked
 * or popups don't work here (M8). Redirect results (and their errors) are picked up on load.
 */
export async function signInWithGoogle(a: Auth, deps = { signInWithPopup, signInWithRedirect }): Promise<string | null> {
  if (standalone()) {
    await deps.signInWithRedirect(a, provider)
    return null
  }
  try {
    await deps.signInWithPopup(a, provider)
    return null
  } catch (err) {
    const code = (err as { code?: string }).code
    if (code && IGNORED_AUTH_ERRORS.has(code)) return null
    if (code && USE_REDIRECT.has(code)) {
      try {
        await deps.signInWithRedirect(a, provider)
        return null
      } catch (e) {
        return signInErrorText((e as { code?: string }).code, e instanceof Error ? e.message : String(e))
      }
    }
    return signInErrorText(code, err instanceof Error ? err.message : String(err))
  }
}

