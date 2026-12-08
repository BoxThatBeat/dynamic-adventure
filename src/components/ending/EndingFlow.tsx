import { endingEntry, type AdventureDoc, type TurnRecord } from '@adventure/shared'
import { useEffect, useState } from 'react'
import { deleteAdventure } from '../../api'
import { useAuth } from '../../auth/authContext'
import { useRecap } from '../../hooks/useRecap'
import { useSaves } from '../../hooks/useSaves'
import { useAsset } from '../../hooks/useAsset'
import { decodeState, requestDecode, useDecodeVersion } from '../../lib/preload'
import { terminalStatus } from '../../lib/sceneGate'
import { Spinner } from '../Spinner'
import { toCallError } from '../../lib/errors'
import { useOrientation } from '../../lib/orientation'
import { firestoreAssetSource } from '../../lib/postcard/source'
import { navigate } from '../../lib/route'
import { EndingScreen } from './EndingScreen'
import { PostcardDialog } from './PostcardDialog'

export type EndView = 'ending' | 'postcard' | null

/**
 * Longest wait for the end screen's numbers and picture before it opens anyway (M14). The story is
 * read once (one query per collection) and the picture is the room's small thumbnail, so this only
 * ends waits for something that never answers.
 */
export const ENDING_REVEAL_TIMEOUT_MS = 20_000

/**
 * The end screen opens complete (M14, never half-loaded): once the whole story has been read for
 * its numbers (or could not be) and the closing picture is decoded (or failed, or there is none).
 */
function useEndingReady(adventure: AdventureDoc, recapSettled: boolean): boolean {
  const view = useAsset(adventure.thumbnailAssetId)
  useDecodeVersion()
  const url = view.status === 'ready' ? (view.doc.thumb ?? view.doc.file)?.url ?? null : null
  useEffect(() => {
    if (url) requestDecode(url)
  }, [url])
  const d = url ? decodeState(url) : undefined
  const pictureSettled = !adventure.thumbnailAssetId || (view.status === 'ready' ? !url || d === 'decoded' || d === 'error' : terminalStatus(view.status))
  const [timedOut, setTimedOut] = useState(false)
  const settled = recapSettled && pictureSettled
  useEffect(() => {
    if (settled) return
    const t = setTimeout(() => setTimedOut(true), ENDING_REVEAL_TIMEOUT_MS)
    return () => clearTimeout(t)
  }, [settled])
  return settled || timedOut
}

/** Over the final scene while the end screen gets ready (also the lazy chunk's fallback). */
export function EndingVeil() {
  return (
    <div data-testid="ending-veil" className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-[2px]">
      <p role="status" className="flex items-center gap-2 rounded-full bg-slate-950/80 px-4 py-2 text-sm text-slate-200 shadow">
        <Spinner className="h-4 w-4" /> The story draws to a close…
      </p>
    </div>
  )
}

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
  const ready = useEndingReady(adventure, recap.status === 'ready' || recap.status === 'error')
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
      {view === 'ending' && !ready && <EndingVeil />}
      {view === 'ending' && ready && (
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
