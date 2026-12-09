import type { AccessDenial } from '@adventure/shared'
import { useState } from 'react'
import { useAuth } from '../auth/authContext'
import { btn } from '../components/ui'

const WHY: Record<AccessDenial, string> = {
  not_invited: 'Find Your Own Adventure is invite-only for now: the owner lets people in by their Google email address, and this one isn’t on the list.',
  email_unverified: 'Find Your Own Adventure is invite-only, and Google hasn’t verified this account’s email address, so it can’t be matched to the guest list.',
  wrong_provider: 'Find Your Own Adventure is invite-only, and only a Google sign-in can be matched to the guest list.',
  no_email: 'Find Your Own Adventure is invite-only, and this sign-in has no email address to match against the guest list.',
  // M18: normally shown on the key screen instead; kept for completeness.
  key_invalid: 'Google no longer accepts the Gemini API key you added. Add a new key to keep playing.',
  // M19: normally shown on the key screen instead.
  key_needed: 'You’re approved to play with your own Gemini API key. Add your key to start playing.',
}

export interface NotInvitedScreenProps {
  email: string | null
  reason: AccessDenial
  /** The player pressed "Check again" and the answer is still no. */
  stillDenied: boolean
  onCheckAgain: () => void
}

/**
 * Shown instead of the game to a signed-in account that cannot be matched to an address safely
 * (no email, unverified, not a Google sign-in). M19: someone who is simply not let in gets the
 * request screen (RequestScreen.tsx), someone approved without a key the key screen (KeyScreen.tsx).
 */
export function NotInvitedScreen({ email, reason, stillDenied, onCheckAgain }: NotInvitedScreenProps) {
  const { signIn, signOut, error } = useAuth()
  const [switching, setSwitching] = useState(false)
  return (
    <main
      className="flex min-h-dvh flex-col items-center justify-center gap-6 bg-slate-900 px-4 pt-[max(2rem,env(safe-area-inset-top))] pb-[max(2rem,env(safe-area-inset-bottom))] text-slate-100"
      data-testid="not-invited"
    >
      <div className="flex w-full max-w-md flex-col gap-4 text-center">
        <h1 className="text-3xl font-bold">You’re not on the guest list</h1>
        <p className="text-slate-300">
          You’re signed in as{' '}
          <strong className="break-all text-slate-100" data-testid="not-invited-email">
            {email ?? 'an account without an email address'}
          </strong>
          .
        </p>
        <p className="text-slate-400">{WHY[reason]}</p>
        <p className="text-slate-400">If you were invited with a different Google account, sign in with that one. If you’ve just been added, check again.</p>
      </div>
      <div className="flex w-full max-w-xs flex-col gap-3">
        <button type="button" className={btn.primary} onClick={onCheckAgain}>
          Check again
        </button>
        <button
          type="button"
          className={btn.secondary}
          disabled={switching}
          onClick={() => {
            // Opens Google's account picker straight from the tap (popup blockers allow that);
            // a successful sign-in replaces this account and the guest list is checked again.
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
      <p role="status" className="min-h-6 max-w-md text-center text-sm text-amber-300">
        {stillDenied ? 'Still not on the list. Ask the person who invited you which address they added.' : ''}
      </p>
      {error && (
        <p role="alert" className="max-w-md text-center text-sm text-red-400">
          {error}
        </p>
      )}
    </main>
  )
}
