import { useRef, type ReactNode, type RefObject, type TouchEvent } from 'react'
import { SCENE_CUE_TEXT, type SceneCue } from '../../lib/sceneCue'
import { Spinner } from '../Spinner'

/**
 * M16 phone layout pieces. The scene fills the screen with one button at the bottom ("Story")
 * that slides up a full-screen transcript holding everything else; tapping the picture shows what
 * can be tapped (the Look highlights).
 */

/** Pull-down distance (px) on the transcript's top bar that closes it. */
const SWIPE_CLOSE_PX = 60

function ChatIcon({ className = 'h-5 w-5' }: { className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 5.5h16v10H9l-5 4z" />
      <path d="M8 9.5h8M8 12.5h5" />
    </svg>
  )
}

function ChevronDown({ className = 'h-5 w-5' }: { className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
      <path d="m6 9 6 6 6-6" />
    </svg>
  )
}

interface SceneBarProps {
  barRef: RefObject<HTMLDivElement | null>
  open: boolean
  onOpen: () => void
  /** New log entries since the transcript was last open. */
  unread: boolean
  /** A step is being played (the transcript shows it; the button spins meanwhile). */
  pending: boolean
  /** Look highlights are on. */
  looking: boolean
  /** Nothing on this scene can be tapped (no hotspots, nobody to talk to). */
  nothingToTap: boolean
  /** The player has never tapped the picture: say that they can. */
  showHint: boolean
  /** Look is possible at all (not while the scene loads or once the story has ended). */
  canLook: boolean
  onToggleLook: () => void
}

/** The bottom of the phone's scene: a one-line hint and the Story button (M16). */
export function PhoneSceneBar({ barRef, open, onOpen, unread, pending, looking, nothingToTap, showHint, canLook, onToggleLook }: SceneBarProps) {
  const hint = !canLook ? null : looking ? (nothingToTap ? 'Nothing here to tap. Tap the picture to stop looking.' : 'Tap a highlight to act. Tap elsewhere to stop looking.') : showHint ? 'Tap the picture to see what you can do.' : null
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 flex flex-col items-center" inert={open} data-testid="phone-scene-bar">
      {hint && (
        <p className="mb-1 max-w-[calc(100%-2rem)] rounded-full bg-slate-950/75 px-3 py-1 text-center text-xs text-slate-100 shadow backdrop-blur-sm" data-testid="look-hint">
          {hint}
        </p>
      )}
      <div ref={barRef} className="flex w-full items-center justify-center gap-2 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-1">
        {/* Screen readers cannot "tap the picture": the same switch as a button, for them only. */}
        {canLook && (
          <button type="button" className="sr-only" aria-pressed={looking} onClick={onToggleLook} data-testid="look-toggle">
            Show what you can interact with
          </button>
        )}
        <button
          type="button"
          data-testid="story-button"
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-label={unread ? 'Open the story (something new)' : 'Open the story'}
          onClick={onOpen}
          className="pointer-events-auto relative inline-flex min-h-12 min-w-36 items-center justify-center gap-2 rounded-full border border-slate-500/60 bg-slate-950/85 px-6 text-base font-semibold text-slate-50 shadow-[0_6px_20px_rgba(0,0,0,0.5)] backdrop-blur-md hover:bg-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
        >
          {pending ? <Spinner className="h-5 w-5" /> : <ChatIcon />}
          <span>Story</span>
          {unread && <span aria-hidden="true" data-testid="story-unread" className="absolute right-2 top-2 h-2.5 w-2.5 rounded-full bg-amber-400 ring-2 ring-slate-950" />}
        </button>
      </div>
    </div>
  )
}

interface TopBarProps {
  children: ReactNode
  /** Pull-down on the bar closes the transcript. */
  onClose: () => void
}

/**
 * The transcript's top bar (M16): a grab handle (pull down to close) and the header's contents
 * (saves, title, gold / lives / health, sound). M20: the "back to the scene" button moved from here
 * (top right, out of thumb reach) to the bottom of the transcript: SceneReturnButton.
 */
export function TranscriptTopBar({ children, onClose }: TopBarProps) {
  const start = useRef<{ x: number; y: number } | null>(null)
  const onTouchStart = (e: TouchEvent) => {
    const t = e.touches[0]
    start.current = e.touches.length === 1 && t ? { x: t.clientX, y: t.clientY } : null
  }
  const onTouchEnd = (e: TouchEvent) => {
    const s = start.current
    start.current = null
    const t = e.changedTouches[0]
    if (!s || !t) return
    const dy = t.clientY - s.y
    if (dy > SWIPE_CLOSE_PX && Math.abs(t.clientX - s.x) < dy) onClose()
  }
  return (
    <header
      className="shrink-0 touch-none border-b border-slate-800 bg-slate-950 pt-[max(0.25rem,env(safe-area-inset-top))] landscape:col-span-2"
      onTouchStart={onTouchStart}
      onTouchEnd={onTouchEnd}
      onTouchCancel={() => (start.current = null)}
      data-testid="transcript-bar"
    >
      <div aria-hidden="true" className="mx-auto h-1 w-10 rounded-full bg-slate-600/80" />
      <div className="flex items-center gap-2 px-2 pb-1.5 pt-1">{children}</div>
    </header>
  )
}

function PictureIcon({ className = 'h-5 w-5' }: { className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="4.5" width="18" height="15" rx="2.5" />
      <path d="m3.5 17 5-5.5 4 4 2.5-2.5 5.5 5" />
      <circle cx="16" cy="9" r="1.6" />
    </svg>
  )
}

/**
 * M20: back to the scene from the bottom of the transcript, beside the input (in thumb reach),
 * carrying the cue when the scene changed while the player was reading (M16).
 */
export function SceneReturnButton({ cue, onClose }: { cue: SceneCue | null; onClose: () => void }) {
  return (
    <button
      type="button"
      data-testid="scene-button"
      data-cue={cue ?? ''}
      onClick={onClose}
      aria-label={cue ? `Back to the scene: ${SCENE_CUE_TEXT[cue].toLowerCase()}` : 'Back to the scene'}
      title="Back to the scene"
      className={`relative inline-flex min-h-11 min-w-12 shrink-0 flex-col items-center justify-center gap-0.5 rounded-xl border px-2 text-[11px] font-semibold leading-none focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-300 ${
        cue ? 'border-amber-300 bg-amber-400 text-slate-950 hover:bg-amber-300' : 'border-slate-600 bg-slate-900 text-slate-100 hover:bg-slate-800'
      }`}
    >
      <PictureIcon />
      <span aria-hidden="true">Scene</span>
      {cue && (
        <span aria-hidden="true" className="absolute -right-1 -top-1 flex h-3 w-3">
          <span className="absolute inline-flex h-full w-full rounded-full bg-amber-300 opacity-75 motion-safe:animate-ping" />
          <span className="relative inline-flex h-3 w-3 rounded-full bg-amber-500 ring-2 ring-slate-950" />
        </span>
      )}
    </button>
  )
}

/** Under the top bar while the scene has changed out of sight: what changed, and a way to look (M16). */
export function SceneCueStrip({ cue, onLook }: { cue: SceneCue; onLook: () => void }) {
  return (
    <button
      type="button"
      onClick={onLook}
      data-testid="scene-cue"
      data-cue={cue}
      className="flex min-h-10 shrink-0 items-center justify-center gap-2 border-b border-amber-500/30 bg-amber-500/15 px-3 text-sm font-semibold text-amber-100 hover:bg-amber-500/25 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-amber-300 landscape:col-span-2"
    >
      <span aria-hidden="true" className="h-2 w-2 rounded-full bg-amber-400" />
      {SCENE_CUE_TEXT[cue]}
      <span className="font-normal text-amber-200/90">· see the scene</span>
      <ChevronDown className="h-4 w-4" />
    </button>
  )
}
