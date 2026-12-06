import { AdventureDocSchema, COLLECTIONS, OWNER_FIELD, type AdventureDoc } from '@adventure/shared'
import { collection, onSnapshot, query, where } from 'firebase/firestore'
import { useEffect, useState } from 'react'
import { db } from '../firebase'

export interface SaveSummary {
  id: string
  adventure: AdventureDoc
}

export interface SavesState {
  saves: SaveSummary[]
  loading: boolean
  error: string | null
}

/**
 * Live list of the player's saves, most recently played first. At most MAX_SAVES docs, so
 * sorting happens client-side (no composite index needed).
 */
export function useSaves(uid: string): SavesState {
  const [state, setState] = useState<SavesState>({ saves: [], loading: true, error: null })
  useEffect(() => {
    if (!uid) return
    const q = query(collection(db, COLLECTIONS.adventures), where(OWNER_FIELD, '==', uid))
    return onSnapshot(
      q,
      (snap) => {
        const saves: SaveSummary[] = []
        for (const d of snap.docs) {
          const parsed = AdventureDocSchema.safeParse(d.data())
          if (parsed.success) saves.push({ id: d.id, adventure: parsed.data })
          else console.warn('unreadable save', d.id, parsed.error.issues.slice(0, 3))
        }
        saves.sort((a, b) => b.adventure.updatedAtMs - a.adventure.updatedAtMs)
        setState({ saves, loading: false, error: null })
      },
      (err) => setState({ saves: [], loading: false, error: err.message }),
    )
  }, [uid])
  return state
}
