import { DEFAULT_SETTINGS, applySettingsPatch, type GetAllowancesResponse, type PlayerSettings, type SettingsPatch } from '@adventure/shared'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthContext, type AuthState } from '../auth/authContext'
import { SettingsContext } from '../settings/settingsContext'
import { testUser } from '../test/renderWithAuth'

const getAllowances = vi.fn<() => Promise<GetAllowancesResponse>>()
const removeGeminiKey = vi.fn<() => Promise<{ ok: true; removed: boolean }>>(async () => ({ ok: true as const, removed: true }))
vi.mock('../api', () => ({ getAllowances: () => getAllowances(), removeGeminiKey: () => removeGeminiKey(), setGeminiKey: vi.fn<() => Promise<never>>() }))
const { SettingsScreen } = await import('./SettingsScreen')

const allowances: GetAllowancesResponse = {
  turns: { used: 12, limit: 300 },
  images: { used: 40, limit: 40 },
  voice: { used: 3, limit: 200 },
  music: { used: 2, limit: 10 },
  resetsAtMs: Date.UTC(2026, 11, 7),
}

function setup(start: PlayerSettings = DEFAULT_SETTINGS, from: string | null = null) {
  const patches: SettingsPatch[] = []
  const signOut = vi.fn<() => Promise<void>>(async () => {})
  let current = start
  function Host() {
    const [settings, setSettings] = useState(start)
    current = settings
    const update = async (p: SettingsPatch) => {
      patches.push(p)
      setSettings((s) => applySettingsPatch(s, p))
    }
    const auth: AuthState = { user: testUser, loading: false, error: null, signIn: async () => {}, signOut }
    return (
      <AuthContext.Provider value={auth}>
        <SettingsContext.Provider value={{ settings, update, ready: true, error: null }}>
          <SettingsScreen from={from} />
        </SettingsContext.Provider>
      </AuthContext.Provider>
    )
  }
  render(<Host />)
  return { patches, signOut, settings: () => current }
}

beforeEach(() => {
  getAllowances.mockReset()
  getAllowances.mockResolvedValue(allowances)
})

const sw = (name: RegExp) => screen.getByRole('switch', { name })

describe('SettingsScreen (M9)', () => {
  it('shows the M9 defaults: themes and character voices on, narration off', async () => {
    setup()
    expect(sw(/Character themes/)).toHaveAttribute('aria-checked', 'true')
    expect(sw(/Character voices/)).toHaveAttribute('aria-checked', 'true')
    expect(sw(/Narration voice/)).toHaveAttribute('aria-checked', 'false')
    expect(sw(/Mute all sound/)).toHaveAttribute('aria-checked', 'false')
    expect(sw(/Pause sound in the background/)).toHaveAttribute('aria-checked', 'true')
    expect(sw(/Reduce motion/)).toHaveAttribute('aria-checked', 'false')
    for (const name of [/Show dice rolls/, /Ask before dropping/, /Scroll to new story text/, /Wounded looks/, /Room changes/, /Character changes/]) {
      expect(sw(name)).toHaveAttribute('aria-checked', 'true')
    }
    expect(screen.getByRole('radio', { name: 'Medium' })).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByRole('radio', { name: 'Shown by Look' })).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByRole('radio', { name: 'Fantasy' })).toHaveAttribute('aria-checked', 'true')
    await screen.findByTestId('allowances')
  })

  it('every switch and choice saves its own setting and shows the new value at once', async () => {
    const { patches, settings } = setup()
    const flips: Array<[RegExp, SettingsPatch]> = [
      [/Mute all sound/, { audio: { muted: true } }],
      [/Character themes/, { music: { themes: false } }],
      [/Character voices/, { voice: { characters: false } }],
      [/Narration voice/, { voice: { narration: true } }],
      [/Pause sound in the background/, { audio: { pauseInBackground: false } }],
      [/Reduce motion/, { display: { motion: 'reduce' } }],
      [/Show dice rolls/, { display: { showDice: false } }],
      [/Ask before dropping/, { play: { confirmDrop: false } }],
      [/Scroll to new story text/, { play: { autoScroll: false } }],
      [/Wounded looks/, { generation: { woundedSprites: false } }],
      [/Room changes/, { generation: { sceneEdits: false } }],
      [/Character changes/, { generation: { appearanceEdits: false } }],
    ]
    for (const [name, patch] of flips) {
      const before = sw(name).getAttribute('aria-checked')
      await userEvent.click(sw(name))
      expect(patches.at(-1)).toEqual(patch)
      expect(sw(name)).toHaveAttribute('aria-checked', before === 'true' ? 'false' : 'true')
    }
    await userEvent.click(screen.getByRole('radio', { name: 'Extra large' }))
    expect(patches.at(-1)).toEqual({ display: { textSize: 'xlarge' } })
    await userEvent.click(screen.getByRole('radio', { name: 'Always outlined' }))
    expect(patches.at(-1)).toEqual({ display: { hotspots: 'outlined' } })
    await userEvent.click(screen.getByRole('radio', { name: 'Noir' }))
    expect(patches.at(-1)).toEqual({ play: { defaultPreset: 'noir' } })
    expect(settings()).toMatchObject({ display: { textSize: 'xlarge', hotspots: 'outlined' }, play: { defaultPreset: 'noir' } })
  })

  it('sliders follow the thumb and save once the player stops moving them', async () => {
    const { patches } = setup()
    const master = screen.getByTestId('set-master-volume')
    fireEvent.change(master, { target: { value: '0.4' } })
    fireEvent.change(master, { target: { value: '0.3' } })
    expect(master).toHaveValue('0.3')
    expect(patches).toEqual([])
    await waitFor(() => expect(patches).toEqual([{ audio: { masterVolume: 0.3 } }]))
    fireEvent.change(screen.getByTestId('set-theme-volume'), { target: { value: '0.8' } })
    fireEvent.change(screen.getByTestId('set-voice-volume'), { target: { value: '0.6' } })
    fireEvent.change(screen.getByTestId('set-panel-opacity'), { target: { value: '0.7' } })
    await waitFor(() => expect(patches).toHaveLength(4))
    expect(patches.slice(1)).toEqual([{ music: { volume: 0.8 } }, { voice: { volume: 0.6 } }, { display: { panelOpacity: 0.7 } }])
  })

  it('volume sliders are disabled when they would do nothing', () => {
    setup(applySettingsPatch(DEFAULT_SETTINGS, { audio: { muted: true } }))
    expect(screen.getByTestId('set-master-volume')).toBeDisabled()
    expect(screen.getByTestId('set-theme-volume')).toBeDisabled()
  })

  it("shows today's allowances read-only, with a retry when they cannot be loaded", async () => {
    getAllowances.mockRejectedValueOnce(new Error('network down'))
    setup()
    const alert = await screen.findByText(/Could not load: network down/)
    await userEvent.click(within(alert.parentElement!).getByRole('button', { name: 'Try again' }))
    const list = await screen.findByTestId('allowances')
    expect(list).toHaveTextContent('Story turns288 of 300 left')
    expect(list).toHaveTextContent('New pictures0 of 40 left')
    expect(list).toHaveTextContent('New character themes8 of 10 left')
    expect(screen.queryByRole('slider', { name: /allowance/i })).toBeNull()
  })

  it('reset to defaults asks first, then restores every setting', async () => {
    const changed = applySettingsPatch(DEFAULT_SETTINGS, { music: { themes: false }, display: { textSize: 'large', showDice: false }, generation: { sceneEdits: false } })
    const { settings } = setup(changed)
    await userEvent.click(screen.getByTestId('reset-settings'))
    const dialog = screen.getByRole('alertdialog')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(settings().music.themes).toBe(false)
    await userEvent.click(screen.getByTestId('reset-settings'))
    await userEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Reset' }))
    expect(settings()).toEqual(DEFAULT_SETTINGS)
    expect(sw(/Character themes/)).toHaveAttribute('aria-checked', 'true')
  })

  it('account: who is signed in, and sign out', async () => {
    const { signOut } = setup()
    expect(screen.getByTestId('account-name')).toHaveTextContent('Ada Lovelace')
    expect(screen.getByText('ada@example.com')).toBeInTheDocument()
    await userEvent.click(within(screen.getByRole('region', { name: 'Account' })).getByRole('button', { name: 'Sign out' }))
    expect(signOut).toHaveBeenCalled()
  })

  it('Back returns to the game it was opened from, or to the saves', async () => {
    setup(DEFAULT_SETTINGS, 'adv-7')
    expect(screen.getByTestId('settings-back')).toHaveAttribute('href', '#/play/adv-7')
    expect(screen.getByTestId('settings-back')).toHaveTextContent('Back to game')
    expect(screen.queryByTestId('settings-link')).toBeNull()
    await act(async () => {})
  })
})
