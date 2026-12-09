import { doc, onSnapshot, type DocumentSnapshot } from 'firebase/firestore'
import { db } from '../firebase'

/**
 * M17: listen to one media doc of an adventure (`adventures/{adv}/{kind}/{id}`). Saves from
 * before M17 point at the old global docs (`{kind}/{id}`), read-only: when the adventure has no
 * doc of its own the global one is shown instead. The adventure's own doc is still listened to
 * meanwhile, as one may be created later (retrying an old picture that never finished copies it
 * into the adventure), and then wins. `onDoc` gets the doc to show (or a missing snapshot);
 * returns the unsubscribe.
 */
export function listenMediaDoc(
  kind: 'assets' | 'themes',
  adventureId: string,
  id: string,
  onDoc: (snap: DocumentSnapshot) => void,
  onError: (err: unknown) => void,
): () => void {
  let own: DocumentSnapshot | null = null
  let legacy: DocumentSnapshot | null = null
  let legacyUnsub: (() => void) | null = null
  let closed = false
  const emit = () => {
    if (closed) return
    if (own?.exists()) return onDoc(own)
    if (legacy) return onDoc(legacy)
  }
  const ownUnsub = onSnapshot(
    doc(db, 'adventures', adventureId, kind, id),
    (snap) => {
      own = snap
      if (snap.exists()) {
        legacyUnsub?.()
        legacyUnsub = null
        return emit()
      }
      if (!legacyUnsub) {
        legacyUnsub = onSnapshot(
          doc(db, kind, id),
          (g) => {
            legacy = g
            emit()
          },
          onError,
        )
      } else emit()
    },
    onError,
  )
  return () => {
    closed = true
    ownUnsub()
    legacyUnsub?.()
  }
}
