import { PRESET_INFO, type AdventureDoc } from '@adventure/shared'
import { useEffect, useRef, useState } from 'react'
import type { Recap, RecapState } from '../../hooks/useRecap'
import { buildPostcardContent, reportNotes, type AssetSource, type BuildReport } from '../../lib/postcard/build'
import type { PostcardFormat } from '../../lib/postcard/layout'
import { canShareFile, downloadBlob, postcardFilename, renderPostcardPng, sharePostcard } from '../../lib/postcard/share'
import { useFocusTrap } from '../../lib/focusTrap'
import { errorText } from '../../lib/errors'
import { Spinner } from '../Spinner'
import { btn } from '../ui'

/**
 * The postcard (M7): a recap of the key scenes composited on a canvas from pictures that already
 * exist, exported as a PNG in a phone (portrait) or wide (landscape) layout, then shared with the
 * Web Share API (files) where the browser supports it, else downloaded.
 */

export interface PostcardDialogProps {
  adventure: AdventureDoc
  recap: RecapState
  initialFormat: PostcardFormat
  source: AssetSource
  onClose: () => void
  /** Test seam: PNG rendering (canvas). */
  render?: typeof renderPostcardPng
}

type Built = { format: PostcardFormat; blob: Blob; url: string; report: BuildReport }

export function PostcardDialog({ adventure, recap, initialFormat, source, onClose, render = renderPostcardPng }: PostcardDialogProps) {
  const [format, setFormat] = useState<PostcardFormat>(initialFormat)
  const [built, setBuilt] = useState<Built | null>(null)
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [status, setStatus] = useState<string | null>(null)
  const ref = useRef<HTMLDivElement>(null)
  useFocusTrap(ref)
  // Bumped by "Try again" after a failed build.
  const [attempt, setAttempt] = useState(0)
  const recapData: Recap | null = recap.status === 'ready' ? recap.recap : null

  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('[data-autofocus]')?.focus()
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  useEffect(() => {
    if (!recapData) return
    let live = true
    let url: string | null = null
    void (async () => {
      try {
        setError(null)
        setStatus(null)
        setBuilt(null)
        const { content, report } = await buildPostcardContent(
          {
            adventure,
            presetLabel: PRESET_INFO[adventure.preset].label,
            scenes: recapData.scenes,
            stats: recapData.stats,
            epilogue: recapData.epilogue,
            rooms: recapData.rooms,
            characters: recapData.characters,
            format,
          },
          source,
          (done, total) => live && setProgress({ done, total }),
        )
        if (!live) return
        const blob = await render(content)
        if (!live) return
        url = URL.createObjectURL(blob)
        setBuilt({ format, blob, url, report })
      } catch (err) {
        if (live) setError(errorText(err))
      }
    })()
    return () => {
      live = false
      if (url) URL.revokeObjectURL(url)
    }
  }, [recapData, adventure, format, source, render, attempt])

  const ready = built && built.format === format ? built : null
  const filename = postcardFilename(adventure.title, format)
  const shareable = ready ? canShareFile(new File([ready.blob], filename, { type: 'image/png' })) : false

  async function share() {
    if (!ready) return
    const result = await sharePostcard(ready.blob, filename, adventure.title)
    setStatus(result === 'shared' ? 'Shared.' : result === 'downloaded' ? `Saved as ${filename}.` : null)
  }

  return (
    <div className="fixed inset-0 z-[60] overflow-y-auto overscroll-contain bg-black/80" role="presentation" onClick={onClose}>
      <div className="flex min-h-full items-end justify-center sm:items-center sm:p-6">
        <div
          ref={ref}
          role="dialog"
          aria-modal="true"
          aria-labelledby="postcard-title"
          data-testid="postcard-dialog"
          className="flex w-full max-w-3xl flex-col gap-3 rounded-t-3xl border border-slate-700 bg-slate-900 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-2xl sm:rounded-3xl sm:p-5"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-center gap-2">
            <h2 id="postcard-title" className="flex-1 text-lg font-semibold">
              Postcard
            </h2>
            <div role="radiogroup" aria-label="Postcard shape" className="flex rounded-lg border border-slate-700 p-0.5 text-sm">
              {(['portrait', 'landscape'] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  role="radio"
                  aria-checked={format === f}
                  onClick={() => setFormat(f)}
                  className={`min-h-10 rounded-md px-3 ${format === f ? 'bg-amber-400 font-semibold text-slate-950' : 'text-slate-300 hover:bg-slate-800'}`}
                >
                  {f === 'portrait' ? 'Phone' : 'Wide'}
                </button>
              ))}
            </div>
            <button type="button" className={btn.ghost} onClick={onClose} aria-label="Close postcard">
              ✕
            </button>
          </div>

          <div className="flex min-h-48 items-center justify-center rounded-xl bg-slate-950/70 p-2">
            {ready ? (
              <img
                src={ready.url}
                alt={`Postcard of ${adventure.title}: ${recapData?.scenes.map((s) => s.caption).join('; ') ?? ''}`}
                data-testid="postcard-preview"
                className={`h-auto rounded-lg shadow-lg ${format === 'portrait' ? 'max-h-[60dvh] w-auto max-w-full' : 'max-h-[60dvh] w-full object-contain'}`}
              />
            ) : error ? (
              <div role="alert" className="flex flex-col items-center gap-2 p-4 text-center text-sm text-red-300">
                <p>The postcard could not be made: {error}</p>
                <button type="button" className={btn.secondary} onClick={() => setAttempt((a) => a + 1)}>
                  Try again
                </button>
              </div>
            ) : recap.status === 'error' ? (
              <div role="alert" className="flex flex-col items-center gap-2 p-4 text-center text-sm text-red-300">
                <p>The story could not be read: {recap.error}</p>
                {recap.retry && (
                  <button type="button" className={btn.secondary} onClick={recap.retry}>
                    Try again
                  </button>
                )}
              </div>
            ) : (
              <p className="flex items-center gap-2 p-4 text-sm text-slate-300" aria-live="polite">
                <Spinner /> {recap.status === 'ready' ? `Painting your postcard${progress ? ` (${progress.done}/${progress.total})` : ''}…` : 'Reading your story…'}
              </p>
            )}
          </div>

          {ready && reportNotes(ready.report).map((n) => (
            <p key={n} className="text-xs text-slate-400" data-testid="postcard-note">
              {n}
            </p>
          ))}
          {status && (
            <p role="status" className="text-sm text-emerald-300">
              {status}
            </p>
          )}

          <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
            {shareable && (
              <button type="button" className={btn.primary} disabled={!ready} onClick={() => void share()} data-autofocus>
                Share
              </button>
            )}
            <button
              type="button"
              className={shareable ? btn.secondary : btn.primary}
              disabled={!ready}
              data-autofocus={shareable ? undefined : true}
              onClick={() => {
                if (!ready) return
                downloadBlob(ready.blob, filename)
                setStatus(`Saved as ${filename}.`)
              }}
            >
              Download PNG
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
