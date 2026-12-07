import type { Preset } from '@adventure/shared'
import { SCENE_TINTS } from './scene/tints'

interface Props {
  /** Tints the screen like the adventure's scenes (none yet: a neutral night sky). */
  preset?: Preset | null
  /** The adventure's title, once known. */
  title?: string | null
  /** One short line on what is happening ("Painting the first scene…"). */
  stage: string
  /** 0–1. A calm bar that only moves forward; no per-picture list. */
  progress: number
}

/**
 * The one full-screen loading screen of a new adventure (M10): shown while the story is written
 * (NewGameScreen) and then while the first room, its characters and the starting items are drawn
 * and decoded (GameScreen's scene gate), so the game screen appears complete. Also used when a
 * save is opened. The bar eases forward (instant with reduced motion: the global CSS rule).
 */
export function LoadingScreen({ preset = null, title = null, stage, progress }: Props) {
  const pct = Math.round(Math.max(0, Math.min(1, progress)) * 100)
  return (
    <main
      data-testid="loading-screen"
      aria-busy="true"
      className={`flex min-h-dvh flex-col items-center justify-center gap-6 bg-gradient-to-br px-6 pb-[max(2rem,env(safe-area-inset-bottom))] pt-[max(2rem,env(safe-area-inset-top))] text-center ${preset ? SCENE_TINTS[preset] : 'from-slate-900 via-slate-950 to-slate-900'}`}
    >
      {title && <h1 className="max-w-md text-balance text-2xl font-bold text-amber-50 drop-shadow sm:text-3xl">{title}</h1>}
      <div className="flex w-full max-w-xs flex-col items-center gap-3">
        <p role="status" className="text-sm text-slate-200 sm:text-base">
          {stage}
        </p>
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
      </div>
    </main>
  )
}
