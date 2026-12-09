import type { StorybookView } from '@adventure/shared'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Storybook, StorybookError, StorybookLoading } from '../components/storybook/Storybook'
import { useAssets, type AssetView } from '../hooks/useAsset'
import { useStorybook } from '../hooks/useStorybook'
import { useOrientation } from '../lib/orientation'
import { decodeState, requestDecode, useDecodeVersion } from '../lib/preload'
import { navigate } from '../lib/route'
import { STORYBOOK_FIRST_PICTURES, STORYBOOK_REVEAL_TIMEOUT_MS, bookReady, choosePicture, pictureCandidates, type PictureChoice } from '../lib/storybook'
import { MediaScope } from '../hooks/mediaScope'

/**
 * A finished adventure's storybook (M15, its own route and lazy chunk). One calm loading state
 * covers both the writing (the first request can take up to a minute) and the pictures: the book
 * opens when its text is there, every place's picture has been chosen, and its first pictures are
 * decoded (or after STORYBOOK_REVEAL_TIMEOUT_MS). Later pictures load as the reader scrolls into
 * frames that already have their size.
 */
export function StorybookScreen({ adventureId, from }: { adventureId: string; from: 'saves' | 'ending' }) {
  const state = useStorybook(adventureId)
  const backLabel = from === 'ending' ? 'Back to the ending' : 'Back to your adventures'
  const onBack = useCallback(() => navigate(from === 'ending' ? { name: 'play', adventureId } : { name: 'saves' }), [from, adventureId])
  if (state.status === 'loading') return <StorybookLoading />
  if (state.status === 'error') return <StorybookError error={state.error} onRetry={state.retry} onBack={onBack} backLabel={backLabel} />
  // M17: the book shows this adventure's own pictures.
  return (
    <MediaScope adventureId={adventureId}>
      <ReadyBook book={state.book} backLabel={backLabel} onBack={onBack} fromEnding={from === 'ending'} />
    </MediaScope>
  )
}

function ReadyBook({ book, backLabel, onBack, fromEnding }: { book: StorybookView; backLabel: string; onBack: () => void; fromEnding: boolean }) {
  const orientation = useOrientation()
  const candidates = useMemo(() => book.passages.map((p) => pictureCandidates(p.pictures, orientation)), [book, orientation])
  const ids = useMemo(() => [...new Set(candidates.flat().map((c) => c.id))], [candidates])
  const views = useAssets(ids)
  const viewMap = useMemo(() => new Map<string, AssetView>(ids.map((id, i) => [id, views[i]!])), [ids, views])
  const computed = useMemo(() => candidates.map((c) => choosePicture(c, viewMap)), [candidates, viewMap])

  // A choice, once made, stays (a picture still being drawn that turns ready later must not swap a
  // frame under the reader). Latched per orientation; adjusted during render, not in an effect.
  const latchKey = `${orientation}:${book.createdAtMs}`
  const [latched, setLatched] = useState<{ key: string; choices: (PictureChoice | null)[] }>({ key: latchKey, choices: [] })
  const base = latched.key === latchKey ? latched.choices : []
  const choices = computed.map((c, i) => base[i] ?? c)
  if (latched.key !== latchKey || computed.some((c, i) => !base[i] && c.status !== 'resolving')) {
    setLatched({ key: latchKey, choices: choices.map((c) => (c.status === 'resolving' ? null : c)) })
  }

  useDecodeVersion()
  const firstUrls = choices.flatMap((c) => (c.status === 'ready' ? [c.url] : [])).slice(0, STORYBOOK_FIRST_PICTURES)
  const firstKey = firstUrls.join('|')
  useEffect(() => {
    for (const url of firstKey.split('|').filter(Boolean)) requestDecode(url)
  }, [firstKey])
  const ready = bookReady(choices, decodeState)
  const [timedOut, setTimedOut] = useState(false)
  useEffect(() => {
    if (ready) return
    const t = setTimeout(() => setTimedOut(true), STORYBOOK_REVEAL_TIMEOUT_MS)
    return () => clearTimeout(t)
  }, [ready])

  if (!ready && !timedOut) return <StorybookLoading />
  return <Storybook book={book} choices={choices} backLabel={backLabel} onBack={onBack} fromEnding={fromEnding} />
}
