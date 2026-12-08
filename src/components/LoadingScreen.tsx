import type { Preset } from '@adventure/shared'
import { useEffect, useRef } from 'react'
import { SCENE_TINTS } from './scene/tints'
import { btn } from './ui'

interface Props {
  /** Tints the screen like the adventure's scenes (none yet: a neutral night sky). */
  preset?: Preset | null
  /** The adventure's title, once known. */
  title?: string | null
  /**
   * The story's opening (M14), written by the setup before any picture exists: shown to read
   * while the first scene is drawn. It stays the first entry of the story log afterwards.
   */
  intro?: string | null
  /** One short line on what is happening ("Painting the first scene…"). */
  stage: string
  /** 0–1. A calm bar that only moves forward; no per-picture list. */
  progress: number
  /**
   * The first scene is complete and waits for the player (M14, only with an intro): the bar gives
   * way to a "Start playing" button, so the game never replaces the text mid-sentence.
   */
  onStart?: () => void
}

/**
 * The one full-screen loading screen of a new adventure (M10): shown while the story is written
 * (NewGameScreen) and then while the first room, its characters and the starting items are drawn
 * and decoded (GameScreen's scene gate), so the game screen appears complete. Also used when a
 * save is opened. The bar eases forward (instant with reduced motion: the global CSS rule).
 * M14: a new adventure's title and opening are shown here to read while the pictures are made.
 */
export function LoadingScreen({ preset = null, title = null, intro = null, stage, progress, onStart }: Props) {
  const pct = Math.round(Math.max(0, Math.min(1, progress)) * 100)
  const startRef = useRef<HTMLButtonElement>(null)
  const canStart = !!onStart
  useEffect(() => {
    if (canStart) startRef.current?.focus({ preventScroll: true })
  }, [canStart])
  return (
    <main
      data-testid="loading-screen"
      aria-busy={!onStart}
      className={`flex min-h-dvh flex-col items-center justify-center gap-6 bg-gradient-to-br px-6 pb-[max(2rem,env(safe-area-inset-bottom))] pt-[max(2rem,env(safe-area-inset-top))] text-center ${preset ? SCENE_TINTS[preset] : 'from-slate-900 via-slate-950 to-slate-900'}`}
    >
      {title && <h1 className="max-w-md text-balance text-2xl font-bold text-amber-50 drop-shadow sm:text-3xl">{title}</h1>}
      {intro && (
        <section
          aria-label="The story begins"
          data-testid="loading-intro"
          className="max-h-[52dvh] w-full max-w-xl overflow-y-auto overscroll-contain rounded-2xl bg-slate-950/55 px-5 py-4 text-left shadow-lg ring-1 ring-white/10 backdrop-blur-sm"
        >
          {intro.split(/\n+/).map((para, i) => (
            <p key={i} className={`font-serif text-[1.05rem] leading-relaxed text-slate-100 sm:text-lg ${i ? 'mt-3' : ''}`}>
              {para}
            </p>
          ))}
        </section>
      )}
      <div className="flex w-full max-w-xs flex-col items-center gap-3">
        <p role="status" className="text-sm text-slate-200 sm:text-base">
          {stage}
        </p>
        {onStart ? (
          <button ref={startRef} type="button" className={`${btn.primary} w-full`} onClick={onStart} data-testid="start-playing">
            Start playing
          </button>
        ) : (
          <div
            role="progressbar"
            aria-label="Loading"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={pct}
            className="h-1.5 w-full overflow-hidden rounded-full bg-white/10"
          >
            <div className="h-full rounded-full bg-amber-300/80 transition-[width] duration-700 ease-out" style={{ width: `${Math.max(4, pct)}%` }} />
          </div>
        )}
      </div>
    </main>
  )
}
