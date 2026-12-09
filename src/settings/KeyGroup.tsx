import { maskedKey, type KeySummary } from '@adventure/shared'
import { useEffect, useRef, useState } from 'react'
import { removeGeminiKey } from '../api'
import { useAccess } from '../access/accessContext'
import { KeyForm } from '../access/KeyForm'
import { KeyGuide } from '../access/KeyGuide'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { SettingsGroup } from '../components/settings/controls'
import { btn } from '../components/ui'
import { errorText } from '../lib/errors'

const PROBLEMS: Record<NonNullable<KeySummary['problem']>, string> = {
  free_tier: 'Google’s free tier: no pictures or character themes until billing is turned on for the key’s project (see “How to create a key”, step 3).',
  billing: 'Google says the key’s project needs billing turned on (or its Prepay credit topped up).',
  quota: 'The key’s project reached a Google usage limit recently. It comes back by itself; billing raises the limits.',
  denied: 'Google refused a request for the key’s project recently (it may not be allowed to use one of the models).',
}

function addedOn(ms: number): string {
  return new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
}

export interface KeyGroupProps {
  remove?: typeof removeGeminiKey
}

/**
 * Settings, "Your Gemini key" (M18): only for players who have one (a guest-list player without a
 * key never sees it). Shows ••••abcd and the date it was added, with Replace and Remove. Removing
 * it locks a key player out (they see the key screen again; their adventures stay stored).
 */
export function KeyGroup({ remove = removeGeminiKey }: KeyGroupProps) {
  const info = useAccess()
  const [replacing, setReplacing] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // The gate asked when the app opened; ask again so a problem noticed since (free tier…) shows.
  const recheck = useRef(info?.recheck)
  useEffect(() => {
    recheck.current?.()
  }, [])
  const key = info?.access.key ?? null
  if (!info || !key) return null
  const listed = info.access.via === 'allowlist'

  async function doRemove() {
    setConfirming(false)
    setBusy(true)
    setError(null)
    try {
      await remove()
      info!.recheck()
    } catch (err) {
      setError(errorText(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <SettingsGroup title="Your Gemini key" id="gemini-key" description="Every story, picture, voice and theme of yours is made with this key and billed to its Google account.">
      <div className="flex flex-col gap-3 px-2 py-2" data-testid="key-settings">
        <p className="text-slate-100" data-testid="key-summary">
          Your key <span className="font-mono">{maskedKey(key.last4)}</span>, added {addedOn(key.addedAtMs)}
        </p>
        {listed && <p className="text-sm text-slate-400">You are on the guest list, so the game’s own key is used and this one is not.</p>}
        {key.problem && (
          <p className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-100" data-testid="key-problem">
            {PROBLEMS[key.problem]}
          </p>
        )}
        {replacing ? (
          <div className="flex flex-col gap-3">
            <KeyForm
              submitLabel="Save the new key"
              autoFocus
              onSaved={() => {
                setReplacing(false)
                info.recheck()
              }}
            />
            <button type="button" className={btn.ghost} onClick={() => setReplacing(false)}>
              Cancel
            </button>
            <KeyGuide />
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            <button type="button" className={btn.secondary} onClick={() => setReplacing(true)} disabled={busy} data-testid="key-replace">
              Replace
            </button>
            <button type="button" className={btn.secondary} onClick={() => setConfirming(true)} disabled={busy} data-testid="key-remove">
              Remove
            </button>
          </div>
        )}
        {error && (
          <p role="alert" className="text-sm text-red-300">
            {error}
          </p>
        )}
      </div>
      {confirming && (
        <ConfirmDialog title="Remove your Gemini key?" confirmLabel="Remove key" onCancel={() => setConfirming(false)} onConfirm={() => void doRemove()}>
          {listed
            ? 'The key is deleted from this game. You keep playing with the game’s own key.'
            : 'The key is deleted from this game, and you can’t play until you add a key again. Your adventures stay saved. To delete the key at Google too, see “How to create a key”.'}
        </ConfirmDialog>
      )}
    </SettingsGroup>
  )
}
