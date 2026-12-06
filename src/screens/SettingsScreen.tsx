import { PRESET_INFO, PRESETS, resetPatch, type GetAllowancesResponse, type Preset } from '@adventure/shared'
import { useEffect, useState } from 'react'
import { getAllowances } from '../api'
import { useAuth } from '../auth/authContext'
import { AppHeader } from '../components/AppHeader'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { Segmented, SettingsGroup, Slider, Switch } from '../components/settings/controls'
import { Spinner } from '../components/Spinner'
import { btn } from '../components/ui'
import { errorText } from '../lib/errors'
import { hrefFor } from '../lib/route'
import { useSettings } from '../settings/settingsContext'

/**
 * Settings (M9): one scrolling page of grouped controls, mobile-first. Every change is applied at
 * once (optimistically) and saved per player through `updateSettings`, so it follows them to
 * other devices. Reached from the gear on the saves screen and from "All settings" in the in-game
 * sound panel (`from` = the adventure to go back to).
 */
export function SettingsScreen({ from }: { from: string | null }) {
  const { settings, update, error, ready, saving } = useSettings()
  const [confirmReset, setConfirmReset] = useState(false)
  const s = settings
  const save = (patch: Parameters<typeof update>[0]) => void update(patch)
  const back = from ? hrefFor({ name: 'play', adventureId: from }) : hrefFor({ name: 'saves' })

  return (
    <div className="flex min-h-dvh flex-col">
      <AppHeader
        settingsLink={false}
        left={
          <a href={back} className="inline-flex min-h-11 items-center gap-1 font-semibold text-amber-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-300" data-testid="settings-back">
            <span aria-hidden="true">←</span> {from ? 'Back to game' : 'Saves'}
          </a>
        }
      />
      <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-4 px-3 py-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:px-6">
        <div className="flex items-baseline justify-between gap-3 px-1">
          <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>
          {!ready ? (
            <span className="flex items-center gap-2 text-sm text-slate-400" aria-busy="true">
              <Spinner /> Loading…
            </span>
          ) : (
            <span className="text-sm text-slate-400" role="status" data-testid="settings-saving" data-saving={saving ? 'true' : 'false'}>
              {saving ? 'Saving…' : ''}
            </span>
          )}
        </div>
        <p className="-mt-2 px-1 text-sm text-slate-400">Changes apply at once and are saved to your account.</p>
        {error && (
          <p role="alert" className="rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-200">
            {error}
          </p>
        )}

        <SettingsGroup title="Sound" id="sound">
          <Switch label="Mute all sound" checked={s.audio.muted} onChange={(v) => save({ audio: { muted: v } })} testId="set-muted" />
          <Slider label="Master volume" value={s.audio.masterVolume} disabled={s.audio.muted} onChange={(v) => save({ audio: { masterVolume: v } })} testId="set-master-volume" />
          <Switch
            label="Character themes"
            hint="A short tune when you meet a named character. Made once per character and shared, then cached."
            checked={s.music.themes}
            onChange={(v) => save({ music: { themes: v } })}
            testId="set-themes"
          />
          <Slider label="Theme volume" value={s.music.volume} disabled={s.audio.muted || !s.music.themes} onChange={(v) => save({ music: { volume: v } })} testId="set-theme-volume" />
          <Switch label="Character voices" hint="Read what characters say aloud." checked={s.voice.characters} onChange={(v) => save({ voice: { characters: v } })} testId="set-voices" />
          <Switch label="Narration voice" hint="Also read the story text (longer, uses more of today's voice allowance)." checked={s.voice.narration} onChange={(v) => save({ voice: { narration: v } })} testId="set-narration" />
          <Slider
            label="Voice volume"
            value={s.voice.volume}
            disabled={s.audio.muted || (!s.voice.characters && !s.voice.narration)}
            onChange={(v) => save({ voice: { volume: v } })}
            testId="set-voice-volume"
          />
          <Switch
            label="Pause sound in the background"
            hint="Stop music and voices while you are in another app or tab."
            checked={s.audio.pauseInBackground}
            onChange={(v) => save({ audio: { pauseInBackground: v } })}
            testId="set-background"
          />
        </SettingsGroup>

        <SettingsGroup title="Display" id="display">
          <Segmented
            label="Text size"
            value={s.display.textSize}
            onChange={(v) => save({ display: { textSize: v } })}
            options={[
              { value: 'small', label: 'A', aria: 'Small' },
              { value: 'medium', label: 'A+', aria: 'Medium' },
              { value: 'large', label: 'A++', aria: 'Large' },
              { value: 'xlarge', label: 'A+++', aria: 'Extra large' },
            ]}
            testId="set-text-size"
          />
          <Switch
            label="Reduce motion"
            hint="Fewer animations and no camera drift. Off follows your device setting."
            checked={s.display.motion === 'reduce'}
            onChange={(v) => save({ display: { motion: v ? 'reduce' : 'system' } })}
            testId="set-motion"
          />
          <Slider
            label="Story panel opacity"
            hint="How solid the story panel is where it covers the picture (phones and narrow windows)."
            value={s.display.panelOpacity}
            min={0.6}
            max={1}
            onChange={(v) => save({ display: { panelOpacity: v } })}
            testId="set-panel-opacity"
          />
          <Switch label="Show dice rolls" hint="The roll and bonuses after a risky action." checked={s.display.showDice} onChange={(v) => save({ display: { showDice: v } })} testId="set-dice" />
          <Switch label="Show tension" hint="The bars that show how close the story is to its climax." checked={s.display.showTension} onChange={(v) => save({ display: { showTension: v } })} testId="set-tension" />
          <Segmented
            label="Things to examine in the picture"
            value={s.display.hotspots}
            onChange={(v) => save({ display: { hotspots: v } })}
            options={[
              { value: 'tap', label: 'Shown by Look' },
              { value: 'outlined', label: 'Always outlined' },
            ]}
            testId="set-hotspots"
          />
        </SettingsGroup>

        <SettingsGroup title="Play" id="play">
          <Switch label="Ask before dropping items" checked={s.play.confirmDrop} onChange={(v) => save({ play: { confirmDrop: v } })} testId="set-confirm-drop" />
          <Switch label="Scroll to new story text" checked={s.play.autoScroll} onChange={(v) => save({ play: { autoScroll: v } })} testId="set-autoscroll" />
          <Segmented<Preset>
            label="Default world for new games"
            value={s.play.defaultPreset}
            onChange={(v) => save({ play: { defaultPreset: v } })}
            options={PRESETS.map((p) => ({ value: p, label: PRESET_INFO[p].label }))}
            testId="set-default-preset"
            twoRowsOnPhones
          />
        </SettingsGroup>

        <SettingsGroup
          title="Optional pictures"
          id="generation"
          description="Extra pictures made during play. When one is off the change still happens in the story, as text, and no new picture is made. Character themes and voices are switched in Sound above."
        >
          <Switch
            label="Wounded looks"
            hint="A new picture of a character when they are badly hurt."
            checked={s.generation.woundedSprites}
            onChange={(v) => save({ generation: { woundedSprites: v } })}
            testId="set-wounded"
          />
          <Switch
            label="Room changes"
            hint="Redraw a room when something in it changes for good (a door broken, a fire)."
            checked={s.generation.sceneEdits}
            onChange={(v) => save({ generation: { sceneEdits: v } })}
            testId="set-scenes"
          />
          <Switch
            label="Character changes"
            hint="Redraw a character whose look changes (a new cloak, a disguise)."
            checked={s.generation.appearanceEdits}
            onChange={(v) => save({ generation: { appearanceEdits: v } })}
            testId="set-appearance"
          />
        </SettingsGroup>

        <Allowances />

        <AccountGroup />

        <section className="flex flex-col items-stretch gap-2 px-1 sm:items-start">
          <button type="button" className={btn.secondary} onClick={() => setConfirmReset(true)} data-testid="reset-settings">
            Reset to defaults
          </button>
        </section>
      </main>
      {confirmReset && (
        <ConfirmDialog
          title="Reset all settings?"
          confirmLabel="Reset"
          onCancel={() => setConfirmReset(false)}
          onConfirm={() => {
            setConfirmReset(false)
            save(resetPatch())
          }}
        >
          Sound, display, play and picture settings go back to how they started. Your adventures are not affected.
        </ConfirmDialog>
      )}
    </div>
  )
}

const ALLOWANCE_ROWS: ReadonlyArray<{ key: 'turns' | 'images' | 'voice' | 'music'; label: string }> = [
  { key: 'turns', label: 'Story turns' },
  { key: 'images', label: 'New pictures' },
  { key: 'voice', label: 'Voice lines' },
  { key: 'music', label: 'New character themes' },
]

function Allowances() {
  const [data, setData] = useState<GetAllowancesResponse | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const loading = !data && !error
  useEffect(() => {
    let live = true
    getAllowances()
      .then((d) => live && setData(d))
      .catch((err: unknown) => live && setError(errorText(err)))
    return () => {
      live = false
    }
  }, [attempt])
  const retry = () => {
    setError(null)
    setAttempt((n) => n + 1)
  }

  return (
    <SettingsGroup title="Today's allowances" id="allowances" description="What is left of today's free use. Pictures, voices and themes already made are free to see and hear again.">
      {loading ? (
        <p className="flex items-center gap-2 px-2 py-3 text-sm text-slate-400" aria-busy="true">
          <Spinner /> Loading…
        </p>
      ) : error ? (
        <div role="alert" className="flex flex-wrap items-center gap-3 px-2 py-2 text-sm text-red-200">
          <span className="flex-1">Could not load: {error}</span>
          <button type="button" className={btn.secondary} onClick={retry}>
            Try again
          </button>
        </div>
      ) : data ? (
        <>
          <dl className="flex flex-col divide-y divide-slate-800/70" data-testid="allowances">
            {ALLOWANCE_ROWS.map(({ key, label }) => {
              const { used, limit } = data[key]
              const left = Math.max(0, limit - used)
              return (
                <div key={key} className="flex min-h-11 items-center justify-between gap-3 px-2 py-1.5">
                  <dt className="text-slate-200">{label}</dt>
                  <dd className="tabular-nums text-slate-300">
                    <span className={left === 0 ? 'text-amber-300' : 'text-slate-100'}>{left}</span> of {limit} left
                  </dd>
                </div>
              )
            })}
          </dl>
          <p className="px-2 pb-1 pt-2 text-xs text-slate-400">
            Resets {new Date(data.resetsAtMs).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })}.
          </p>
        </>
      ) : null}
    </SettingsGroup>
  )
}

function AccountGroup() {
  const { user, signOut } = useAuth()
  if (!user) return null
  const name = user.displayName || user.email || 'Adventurer'
  return (
    <SettingsGroup title="Account" id="account">
      <div className="flex flex-wrap items-center gap-3 px-2 py-2">
        {user.photoURL && <img src={user.photoURL} alt="" className="h-10 w-10 rounded-full" referrerPolicy="no-referrer" />}
        <div className="min-w-0 flex-1">
          <p className="truncate text-slate-100" data-testid="account-name">
            {name}
          </p>
          {user.email && user.email !== name && <p className="truncate text-sm text-slate-400">{user.email}</p>}
        </div>
        <button type="button" className={btn.secondary} onClick={() => void signOut()}>
          Sign out
        </button>
      </div>
    </SettingsGroup>
  )
}
