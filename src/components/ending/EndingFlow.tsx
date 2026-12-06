import { endingEntry, type AdventureDoc, type TurnRecord } from '@adventure/shared'
import { deleteAdventure } from '../../api'
import { useAuth } from '../../auth/authContext'
import { useRecap } from '../../hooks/useRecap'
import { useSaves } from '../../hooks/useSaves'
import { toCallError } from '../../lib/errors'
import { useOrientation } from '../../lib/orientation'
import { firestoreAssetSource } from '../../lib/postcard/source'
import { navigate } from '../../lib/route'
import { EndingScreen } from './EndingScreen'
import { PostcardDialog } from './PostcardDialog'

export type EndView = 'ending' | 'postcard' | null

/**
 * Everything shown once an adventure has ended (M7): the end screen and the postcard, with the
 * whole story read once for stats and key scenes, and the saves list for the slot count.
 * Rendered by GameScreen only for ended adventures.
 */
export function EndingFlow({
  adventureId,
  adventure,
  turns,
  view,
  onView,
}: {
  adventureId: string
  adventure: AdventureDoc
  /** The live log window (its last entry holds the epilogue). */
  turns: readonly TurnRecord[]
  view: EndView
  onView: (view: EndView) => void
}) {
  const { user } = useAuth()
  const { saves, loading } = useSaves(user?.uid ?? '')
  const recap = useRecap(adventureId, adventure, true)
  const orientation = useOrientation()
  const epilogue = endingEntry(turns)?.narration?.trim() || (recap.status === 'ready' ? recap.recap.epilogue : '') || adventure.ending?.summary || ''

  async function remove(thenNew: boolean) {
    try {
      await deleteAdventure({ adventureId })
    } catch (err) {
      throw new Error(toCallError(err).message)
    }
    navigate(thenNew ? { name: 'new' } : { name: 'saves' })
  }

  return (
    <>
      {view === 'ending' && (
        <EndingScreen
          adventure={adventure}
          epilogue={epilogue}
          recap={recap}
          savesUsed={loading ? null : saves.length}
          onClose={() => onView(null)}
          onPostcard={() => onView('postcard')}
          onNewAdventure={() => navigate({ name: 'new' })}
          onDelete={remove}
        />
      )}
      {view === 'postcard' && <PostcardDialog adventure={adventure} recap={recap} initialFormat={orientation} source={firestoreAssetSource} onClose={() => onView('ending')} />}
    </>
  )
}
