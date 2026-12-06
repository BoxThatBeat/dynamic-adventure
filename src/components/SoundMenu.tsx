import { useEffect, useId, useRef, useState } from 'react'
import { useSettings } from '../settings/settingsContext'
import { btn } from './ui'

/**
 * The in-game sound control (M8): one header button (speaker icon, crossed out when muted) that
 * opens a small panel with switches for character voices, narration and mute. Character voices
 * are on by default; this is the visible, one-tap-away way to turn them off. M9's settings
 * screen will offer the same settings (they live in useSettings()).
 */
export function SoundMenu({ note, onStop, playing }: { note?: string | null; onStop?: () => void; playing?: boolean }) {
  const { settings, update, error } = useSettings()
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const panelId = useId()
  const muted = settings.audio.muted
  const voicesOn = settings.voice.characters || settings.voice.narration

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    const onDown = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setOpen(false)
    window.addEventListener('keydown', onKey)
    window.addEventListener('pointerdown', onDown)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('pointerdown', onDown)
    }
  }, [open])

  const label = muted ? 'Sound: muted' : voicesOn ? 'Sound: voices on' : 'Sound: voices off'
  return (
    <div ref={ref} className="relative">
      <button type="button" className={btn.ghost} aria-label={label} aria-expanded={open} aria-controls={panelId} onClick={() => setOpen((v) => !v)} data-testid="sound-button">
        <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M11 5 6 9H3v6h3l5 4V5z" fill="currentColor" stroke="none" />
          {muted ? (
            <path d="m16 9 5 6m0-6-5 6" />
          ) : voicesOn ? (
            <>
              <path d="M15.5 8.5a5 5 0 0 1 0 7" />
              <path d="M18.5 5.5a9 9 0 0 1 0 13" />
            </>
          ) : (
            <path d="M15.5 8.5a5 5 0 0 1 0 7" opacity="0.4" />
          )}
        </svg>
        {note && !muted && <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-amber-400" aria-hidden="true" />}
      </button>
      {open && (
        <div
          id={panelId}
          role="group"
          aria-label="Sound"
          className="absolute right-0 top-full z-40 mt-1 w-72 max-w-[calc(100vw-1rem)] rounded-xl border border-slate-700 bg-slate-900 p-3 text-sm shadow-xl"
        >
          <Switch label="Character voices" hint="Read what characters say aloud" checked={settings.voice.characters} onChange={(v) => void update({ voice: { characters: v } })} />
          <Switch label="Narration voice" hint="Also read the story text (longer)" checked={settings.voice.narration} onChange={(v) => void update({ voice: { narration: v } })} />
          <Switch label="Mute all sound" checked={muted} onChange={(v) => void update({ audio: { muted: v } })} />
          {playing && onStop && (
            <button type="button" className={`${btn.secondary} mt-2 w-full`} onClick={onStop}>
              Stop reading
            </button>
          )}
          {note && <p className="mt-2 text-xs text-slate-300" role="status">{note}</p>}
          {error && (
            <p className="mt-2 text-xs text-red-300" role="alert">
              {error}
            </p>
          )}
        </div>
      )}
    </div>
  )
}

function Switch({ label, hint, checked, onChange }: { label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-checked={checked} onClick={() => onChange(!checked)} className="flex min-h-11 w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left hover:bg-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-300">
      <span className="flex-1">
        <span className="block text-slate-100">{label}</span>
        {hint && <span className="block text-xs text-slate-400">{hint}</span>}
      </span>
      <span aria-hidden="true" className={`relative h-6 w-10 shrink-0 rounded-full transition-colors ${checked ? 'bg-amber-500' : 'bg-slate-600'}`}>
        <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${checked ? 'translate-x-[1.125rem]' : 'translate-x-0.5'}`} />
      </span>
    </button>
  )
}
