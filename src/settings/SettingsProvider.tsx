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

/** Merge two patches section by section (the later one wins per field). */
function mergePatches(a: SettingsPatch, b: SettingsPatch): SettingsPatch {
  const out: Record<string, object> = { ...a }
  for (const [k, v] of Object.entries(b)) out[k] = { ...((a as Record<string, object | undefined>)[k] ?? {}), ...v }
  return out as SettingsPatch
}

/**
 * Live player settings for `uid` (see settingsContext.ts for the API).
 *
 * Saves are sent one at a time: changes made while a save is on its way are merged into a single
 * follow-up save. (Several concurrent saves of the same document contend for its transaction lock
 * on the server; a player flicking through switches would otherwise see some of them fail.)
 */
export function SettingsProvider({ uid, children }: { uid: string; children: ReactNode }) {
  const [settings, setSettings] = useState<PlayerSettings>(() => readLocal(uid) ?? normaliseSettings(undefined))
  const [ready, setReady] = useState(() => readLocal(uid) !== null)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  // Last settings confirmed by the server, for rolling back a failed change.
  const confirmed = useRef<PlayerSettings>(settings)
  const current = useRef<PlayerSettings>(settings)
  // Changes not yet sent, whether a save is on its way, and who waits for the next save.
  const queued = useRef<SettingsPatch | null>(null)
  const sending = useRef(false)
  const waiters = useRef<Array<() => void>>([])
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
          if (!sending.current && !queued.current) show(next)
          setReady(true)
        },
        (err) => {
          console.warn('settings listener failed; using the local copy', err)
          setReady(true)
        },
      ),
    [uid, show],
  )

  const flush = useCallback(async () => {
    if (sending.current) return
    sending.current = true
    try {
      while (queued.current) {
        const patch = queued.current
        queued.current = null
        const done = waiters.current
        waiters.current = []
        try {
          const res = await updateSettings({ patch })
          confirmed.current = normaliseSettings(res.settings)
          if (!queued.current) show(confirmed.current)
        } catch (err) {
          setError(`Your setting could not be saved: ${toCallError(err).message}`)
          // Roll this change back; keep anything changed since (it is sent next).
          show(queued.current ? applySettingsPatch(confirmed.current, queued.current) : confirmed.current)
        }
        done.forEach((resolve) => resolve())
      }
    } finally {
      sending.current = false
      setSaving(false)
    }
  }, [show])

  const update = useCallback(
    (patch: SettingsPatch) => {
      setError(null)
      setSaving(true)
      show(applySettingsPatch(current.current, patch))
      queued.current = queued.current ? mergePatches(queued.current, patch) : patch
      const saved = new Promise<void>((resolve) => waiters.current.push(resolve))
      void flush()
      return saved
    },
    [show, flush],
  )

  const value = useMemo<SettingsState>(() => ({ settings, ready, error, saving, update }), [settings, ready, error, saving, update])
  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>
}
