import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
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
})
