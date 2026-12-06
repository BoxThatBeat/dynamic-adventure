import { DEFAULT_SETTINGS, applySettingsPatch, type SettingsPatch } from '@adventure/shared'
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useEffect } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { firestoreMock } from '../test/firestoreMock'
import { SettingsProvider } from './SettingsProvider'
import { useSettings } from './settingsContext'

vi.mock('firebase/firestore', () => firestoreMock.module)
vi.mock('../firebase', () => ({ db: {} }))
const updateSettings = vi.fn<(req: unknown) => Promise<unknown>>()
vi.mock('../api', () => ({ updateSettings: (req: unknown) => updateSettings(req) }))

function Probe() {
  const { settings, update, error } = useSettings()
  return (
    <div>
      <p data-testid="voices">{String(settings.voice.characters)}</p>
      <p data-testid="error">{error ?? ''}</p>
      <button type="button" onClick={() => void update({ voice: { characters: !settings.voice.characters } })}>
        toggle
      </button>
    </div>
  )
}

beforeEach(() => {
  firestoreMock.reset()
  localStorage.clear()
  updateSettings.mockReset()
})

describe('SettingsProvider (M8)', () => {
  it('starts from defaults, follows the stored doc and caches it locally', () => {
    render(
      <SettingsProvider uid="u1">
        <Probe />
      </SettingsProvider>,
    )
    expect(screen.getByTestId('voices')).toHaveTextContent('true')
    expect(firestoreMock.open('users/u1/private/settings')).toBe(1)
    act(() => firestoreMock.emit('users/u1/private/settings', { voice: { characters: false }, updatedAtMs: 1 }))
    expect(screen.getByTestId('voices')).toHaveTextContent('false')
    expect(JSON.parse(localStorage.getItem('fyoa.settings.u1')!).voice.characters).toBe(false)
  })

  it('changes apply at once and roll back with a message when saving fails', async () => {
    updateSettings.mockRejectedValueOnce({ code: 'functions/unavailable', message: 'unavailable' })
    render(
      <SettingsProvider uid="u2">
        <Probe />
      </SettingsProvider>,
    )
    act(() => firestoreMock.emit('users/u2/private/settings', null))
    await userEvent.click(screen.getByRole('button', { name: 'toggle' }))
    expect(screen.getByTestId('voices')).toHaveTextContent('true')
    expect(screen.getByTestId('error')).toHaveTextContent('could not be saved')
    updateSettings.mockResolvedValueOnce({ settings: { voice: { characters: false, narration: false, volume: 1 }, audio: { muted: false, masterVolume: 1 }, updatedAtMs: 2 } })
    await userEvent.click(screen.getByRole('button', { name: 'toggle' }))
    expect(updateSettings).toHaveBeenLastCalledWith({ patch: { voice: { characters: false } } })
    expect(screen.getByTestId('voices')).toHaveTextContent('false')
  })

  it('sends one save at a time; changes made meanwhile go in one merged follow-up save (M9)', async () => {
    const releases: Array<() => void> = []
    updateSettings.mockImplementation(
      (req) =>
        new Promise((resolve) => {
          const patch = (req as { patch: SettingsPatch }).patch
          releases.push(() => resolve({ settings: applySettingsPatch(DEFAULT_SETTINGS, patch) }))
        }),
    )
    const grabbed: { current: ReturnType<typeof useSettings> | null } = { current: null }
    function Grab() {
      const state = useSettings()
      useEffect(() => {
        grabbed.current = state
      })
      return null
    }
    const api = () => grabbed.current!
    render(
      <SettingsProvider uid="u3">
        <Grab />
      </SettingsProvider>,
    )
    act(() => firestoreMock.emit('users/u3/private/settings', null))
    let first!: Promise<void>
    let second!: Promise<void>
    act(() => {
      first = api().update({ music: { themes: false } })
      void api().update({ display: { textSize: 'large' } })
      second = api().update({ display: { showDice: false }, music: { volume: 0.2 } })
    })
    expect(api().settings).toMatchObject({ music: { themes: false, volume: 0.2 }, display: { textSize: 'large', showDice: false } })
    expect(updateSettings).toHaveBeenCalledTimes(1)
    expect(updateSettings).toHaveBeenLastCalledWith({ patch: { music: { themes: false } } })
    await act(async () => releases[0]!())
    await first
    expect(updateSettings).toHaveBeenCalledTimes(2)
    expect(updateSettings).toHaveBeenLastCalledWith({ patch: { display: { textSize: 'large', showDice: false }, music: { volume: 0.2 } } })
    await act(async () => releases[1]!())
    await second
  })
})
