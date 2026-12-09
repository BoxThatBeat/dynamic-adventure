import type { KeySummary } from '@adventure/shared'
import { useState } from 'react'
import { useAuth } from '../auth/authContext'
import { btn } from '../components/ui'
import { KeyForm, type KeyFormProps } from './KeyForm'
import { KeyGuide } from './KeyGuide'

export interface KeyScreenProps {
  email: string | null
  /**
   * `key_needed`: approved by the admin to play on their own key, none stored yet (M19);
   * `key_invalid`: Google stopped accepting the key they had added (shown with its last 4).
   */
  reason: 'key_needed' | 'key_invalid'
  /** The stored key that stopped working, if any. */
  storedKey: KeySummary | null
  /** The player pressed "Check again" and the answer is still no. */
  stillDenied: boolean
  onCheckAgain: () => void
  /** A key was stored: ask the server again (it lets them in). */
  onKeySaved: () => void
  submit?: KeyFormProps['submit']
}

/**
 * M18: where a player adds their own Gemini key. M19: only for people the admin approved to play
 * on their own key (strangers get the request screen instead). Mobile-first: two plain sentences,
 * the key field, the guide "How to create a key" (collapsed), and the ways out.
 */
export function KeyScreen({ email, reason, storedKey, stillDenied, onCheckAgain, onKeySaved, submit }: KeyScreenProps) {
  const { signIn, signOut, error } = useAuth()
  const [switching, setSwitching] = useState(false)
  return (
    <main
      className="flex min-h-dvh flex-col items-center gap-5 bg-slate-900 px-4 pt-[max(2rem,env(safe-area-inset-top))] pb-[max(2rem,env(safe-area-inset-bottom))] text-slate-100"
      data-testid="key-screen"
    >
      <div className="flex w-full max-w-md flex-col gap-3">
        <h1 className="text-3xl font-bold">Play with your own Gemini key</h1>
        <p className="text-sm text-slate-400">
          Signed in as{' '}
          <strong className="break-all text-slate-200" data-testid="not-invited-email">
            {email ?? 'an account without an email address'}
          </strong>
          . You’re approved to play with your own Gemini key.
        </p>
        {reason === 'key_invalid' && (
          <p role="alert" className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-100" data-testid="key-invalid">
            Google no longer accepts the key you added{storedKey ? ` (••••${storedKey.last4})` : ''}: it may have been deleted or restricted, or its project
            suspended. Paste a new key to keep playing. Your adventures are safe.
          </p>
        )}
        <p className="text-slate-200" data-testid="key-explainer">
          A Gemini API key is a password-like code from Google that lets this game use Google’s Gemini AI on your behalf. Everything you play is then billed to
          your own Google account: roughly $2.75–$3.60 in pictures for one long adventure, plus a little for the story text, voices and music.
        </p>
      </div>
      <div className="flex w-full max-w-md flex-col gap-4">
        <KeyForm onSaved={() => onKeySaved()} autoFocus={false} {...(submit && { submit })} />
        <KeyGuide />
      </div>
      <div className="flex w-full max-w-md flex-col gap-2 border-t border-slate-800 pt-4">
        <p className="text-sm text-slate-400">Approved with a different Google account, or told the game’s own key now pays for you?</p>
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
          {stillDenied ? 'Still no key on file. Add your key above, or ask the owner which address they approved.' : ''}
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
