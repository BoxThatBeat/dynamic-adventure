import { MAX_PREMISE_CHARS, PRESETS, PRESET_INFO, type Preset } from '@adventure/shared'
import { useState, type FormEvent } from 'react'
import { createAdventure } from '../api'
import { AppHeader } from '../components/AppHeader'
import { LoadingScreen } from '../components/LoadingScreen'
import { NEW_GAME_WRITTEN, rememberNewAdventure } from '../lib/newGame'
import { Spinner } from '../components/Spinner'
import { btn, input } from '../components/ui'
import { toCallError, type CallError } from '../lib/errors'
import { currentOrientation } from '../lib/orientation'
import { navigate } from '../lib/route'
import { useSettings } from '../settings/settingsContext'

interface Props {
  /** Injected in tests. */
  create?: typeof createAdventure
}

export function NewGameScreen({ create = createAdventure }: Props) {
  // Pre-selected from the player's settings (M9 "default preset").
  const defaultPreset = useSettings().settings.play.defaultPreset
  const [picked, setPreset] = useState<Preset | null>(null)
  const preset = picked ?? defaultPreset
  const [premise, setPremise] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<CallError | null>(null)

  async function submit(e?: FormEvent) {
    e?.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const trimmed = premise.trim()
      const { adventureId } = await create({ preset, orientation: currentOrientation(), ...(trimmed ? { premise: trimmed } : {}) })
      rememberNewAdventure(adventureId)
      navigate({ name: 'play', adventureId })
    } catch (err) {
      setError(toCallError(err))
      setBusy(false)
    }
  }

  // One loading screen from Begin until the game screen is complete (M10): this part covers the
  // writing; GameScreen carries the same screen on while the first scene is drawn.
  if (busy) return <LoadingScreen preset={preset} stage="Writing your story…" progress={NEW_GAME_WRITTEN} />

  return (
    <div className="flex min-h-dvh flex-col">
      <AppHeader
        left={
          <a href="#/" className={btn.ghost} aria-label="Back to your adventures">
            ← Saves
          </a>
        }
      />
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:px-6">
        <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-5">
          <h1 className="text-2xl font-bold">New adventure</h1>
          <fieldset className="flex flex-col gap-2" disabled={busy}>
            <legend className="mb-2 text-sm font-medium text-slate-300">Choose a setting</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {PRESETS.map((p) => (
                <label
                  key={p}
                  className={`flex min-h-16 cursor-pointer flex-col gap-1 rounded-xl border p-3 ${
                    preset === p ? 'border-amber-400 bg-amber-500/10' : 'border-slate-700 bg-slate-900 hover:border-slate-500'
                  }`}
                >
                  <span className="flex items-center gap-2 font-semibold">
                    <input
                      type="radio"
                      name="preset"
                      value={p}
                      checked={preset === p}
                      onChange={() => setPreset(p)}
                      aria-label={PRESET_INFO[p].label}
                      aria-describedby={`preset-${p}-blurb`}
                      className="h-4 w-4 accent-amber-400"
                    />
                    {PRESET_INFO[p].label}
                  </span>
                  <span id={`preset-${p}-blurb`} className="text-sm text-slate-400">
                    {PRESET_INFO[p].blurb}
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          <div className="flex flex-col gap-2">
            <label htmlFor="premise" className="text-sm font-medium text-slate-300">
              Premise <span className="font-normal text-slate-500">(optional)</span>
            </label>
            <textarea
              id="premise"
              className={`${input} min-h-28`}
              placeholder="e.g. A lighthouse keeper finds a door at the bottom of the sea."
              value={premise}
              maxLength={MAX_PREMISE_CHARS}
              onChange={(e) => setPremise(e.target.value)}
              disabled={busy}
            />
            <span className="self-end text-xs text-slate-500">
              {premise.length}/{MAX_PREMISE_CHARS}
            </span>
          </div>
          {error && (
            <div role="alert" className="flex flex-col gap-2 rounded-lg border border-red-500/40 bg-red-500/10 p-3 text-sm text-red-200">
              <p>{error.message}</p>
              {error.reason === 'saves_full' && (
                <a href="#/" className="underline">
                  Go to your saves
                </a>
              )}
            </div>
          )}
          <button type="submit" className={`${btn.primary} sm:self-start`} disabled={busy}>
            {busy ? (
              <>
                <Spinner /> Writing your adventure…
              </>
            ) : error?.retryable ? (
              'Try again'
            ) : (
              'Begin'
            )}
          </button>
        </form>
      </main>
    </div>
  )
}
