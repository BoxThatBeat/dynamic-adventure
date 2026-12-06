import { COLLECTIONS, ThemeDocSchema } from '@adventure/shared'
import { doc, onSnapshot } from 'firebase/firestore'
import { useEffect, useMemo, useState } from 'react'
import { db } from '../firebase'

/**
 * Theme URLs for characters whose theme is being generated (M9): one listener per
 * `themes/{id}`, closed once the theme is ready (ready themes never change) or when the id is no
 * longer asked for. Characters whose stored `themeSongUrl` is already set need no listener.
 * Returns id → URL for the ready ones.
 */
export function useThemeUrls(ids: readonly string[]): Record<string, string> {
  const key = [...new Set(ids)].sort().join(',')
  const [urls, setUrls] = useState<Record<string, string>>({})
  const wanted = useMemo(() => (key ? key.split(',') : []), [key])

  useEffect(() => {
    const unsubs = new Map<string, () => void>()
    for (const id of wanted) {
      if (urls[id]) continue
      const unsub = onSnapshot(
        doc(db, COLLECTIONS.themes, id),
        (snap) => {
          const parsed = ThemeDocSchema.safeParse(snap.data())
          if (parsed.success && parsed.data.status === 'ready' && parsed.data.file) {
            const url = parsed.data.file.url
            setUrls((cur) => (cur[id] === url ? cur : { ...cur, [id]: url }))
            unsubs.get(id)?.()
            unsubs.delete(id)
          }
        },
        (err) => console.warn('theme listener failed', id, err),
      )
      unsubs.set(id, unsub)
    }
    return () => unsubs.forEach((u) => u())
    // `urls` is read only to skip finished ids; re-subscribing on every URL would churn listeners.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted])

  return urls
}
