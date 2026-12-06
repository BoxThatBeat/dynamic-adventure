import { COLLECTIONS, USER_PRIVATE, applySettingsPatch, normaliseSettings, type PlayerSettings, type SettingsPatch } from '@adventure/shared'
import { doc, onSnapshot } from 'firebase/firestore'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { updateSettings } from '../api'
import { db } from '../firebase'
import { toCallError } from '../lib/errors'
import { SettingsContext, type SettingsState } from './settingsContext'

const storageKey = (uid: string) => `fyoa.settings.${uid}`

function readLocal(uid: string): PlayerSettings | null {
  try {
    const raw = localStorage.getItem(storageKey(uid))
    return raw ? normaliseSettings(JSON.parse(raw)) : null
  } catch {
    return null
  }
}

function writeLocal(uid: string, settings: PlayerSettings): void {
  try {
    localStorage.setItem(storageKey(uid), JSON.stringify(settings))
  } catch {
    // private mode / quota: the server copy still holds them
  }
}

/** Live player settings for `uid` (see settingsContext.ts for the API). */
export function SettingsProvider({ uid, children }: { uid: string; children: ReactNode }) {
  const [settings, setSettings] = useState<PlayerSettings>(() => readLocal(uid) ?? normaliseSettings(undefined))
  const [ready, setReady] = useState(() => readLocal(uid) !== null)
  const [error, setError] = useState<string | null>(null)
  // Last settings confirmed by the server, for rolling back a failed change.
  const confirmed = useRef<PlayerSettings>(settings)
  const current = useRef<PlayerSettings>(settings)
  const inFlight = useRef(0)
  const show = useCallback(
    (next: PlayerSettings) => {
      current.current = next
      setSettings(next)
      writeLocal(uid, next)
    },
    [uid],
  )

  useEffect(
    () =>
      onSnapshot(
        doc(db, COLLECTIONS.users, uid, USER_PRIVATE.collection, USER_PRIVATE.settings),
        (snap) => {
          const next = normaliseSettings(snap.data())
          confirmed.current = next
          // Don't let an older snapshot overwrite a change the player just made.
          if (inFlight.current === 0) show(next)
          setReady(true)
        },
        (err) => {
          console.warn('settings listener failed; using the local copy', err)
          setReady(true)
        },
      ),
    [uid, show],
  )

  const update = useCallback(
    async (patch: SettingsPatch) => {
      setError(null)
      show(applySettingsPatch(current.current, patch))
      inFlight.current++
      try {
        const res = await updateSettings({ patch })
        confirmed.current = normaliseSettings(res.settings)
        if (inFlight.current === 1) show(confirmed.current)
      } catch (err) {
        setError(`Your setting could not be saved: ${toCallError(err).message}`)
        show(confirmed.current)
      } finally {
        inFlight.current--
      }
    },
    [show],
  )

  const value = useMemo<SettingsState>(() => ({ settings, ready, error, update }), [settings, ready, error, update])
  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>
}
