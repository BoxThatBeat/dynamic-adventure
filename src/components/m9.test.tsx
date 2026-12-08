import { DEFAULT_SETTINGS, HOTBAR_SIZE, applySettingsPatch, type ClientPlayerAction, type Item, type PlayerSettings, type SettingsPatch } from '@adventure/shared'
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthContext, type AuthState } from '../auth/authContext'
import { SettingsContext } from '../settings/settingsContext'
import { attackEvent, enemy } from '../test/combatFixtures'
import { adventureDoc, turnRecord } from '../test/fixtures'
import { firestoreMock } from '../test/firestoreMock'
import { testUser } from '../test/renderWithAuth'

vi.mock('firebase/firestore', () => firestoreMock.module)
vi.mock('../firebase', () => ({ db: {}, usingEmulators: false }))
vi.mock('../api', () => ({ createAdventure: vi.fn<() => Promise<unknown>>() }))

const { hrefFor, parseRoute } = await import('../lib/route')
const { StoryLog } = await import('./game/StoryLog')
const { ProgressCue } = await import('./game/ProgressCue')
const { ItemPanel } = await import('./items/ItemPanel')
const { NewGameScreen } = await import('../screens/NewGameScreen')
const { AppHeader } = await import('./AppHeader')
const { DisplayBridge } = await import('../settings/DisplayBridge')
const { AudioBridge } = await import('../settings/AudioBridge')
const { audioEngine } = await import('../lib/audio/engine')
const { prefersReducedMotion } = await import('../lib/motion')
const { themeCandidates, themePriority } = await import('../hooks/useThemeMusic')

const settingsWith = (patch: SettingsPatch): PlayerSettings => applySettingsPatch(DEFAULT_SETTINGS, patch)

function withSettings(ui: ReactNode, settings: PlayerSettings) {
  const auth: AuthState = { user: testUser, loading: false, error: null, signIn: async () => {}, signOut: async () => {} }
  return (
    <AuthContext.Provider value={auth}>
      <SettingsContext.Provider value={{ settings, ready: true, error: null, update: async () => {} }}>{ui}</SettingsContext.Provider>
    </AuthContext.Provider>
  )
}

beforeEach(() => firestoreMock.reset())

describe('settings routes (M9)', () => {
  it('parses and builds #/settings and #/settings/from/<adventure>', () => {
    expect(parseRoute('#/settings')).toEqual({ name: 'settings' })
    expect(parseRoute('#/settings/from/adv_1-x')).toEqual({ name: 'settings', from: 'adv_1-x' })
    expect(parseRoute('#/settings/from/../x')).toEqual({ name: 'saves' })
    expect(hrefFor({ name: 'settings' })).toBe('#/settings')
    expect(hrefFor({ name: 'settings', from: 'adv-1' })).toBe('#/settings/from/adv-1')
  })

  it('the saves and new-game header has a settings gear', () => {
    render(withSettings(<AppHeader />, DEFAULT_SETTINGS))
    expect(screen.getByRole('link', { name: 'Settings' })).toHaveAttribute('href', '#/settings')
  })
})

describe('display and play settings take effect (M9)', () => {
  const fight = turnRecord(1, { input: { kind: 'action', text: 'Attack', ref: null, to: null, item: null }, narration: 'You swing.', events: [attackEvent('hit')] })

  it('show dice rolls: the roll cards in the story log come and go', () => {
    const { rerender } = render(withSettings(<StoryLog turns={[fight]} pending={null} expanded />, DEFAULT_SETTINGS))
    expect(screen.getByTestId('attack-result')).toBeInTheDocument()
    rerender(withSettings(<StoryLog turns={[fight]} pending={null} expanded />, settingsWith({ display: { showDice: false } })))
    expect(screen.queryByTestId('attack-result')).toBeNull()
    expect(screen.getByText('You swing.')).toBeInTheDocument()
  })

  it('auto-scroll: the log follows new entries only when it is on', () => {
    const scroll = vi.fn<() => void>()
    const original = Element.prototype.scrollIntoView
    Element.prototype.scrollIntoView = scroll
    try {
      const off = settingsWith({ play: { autoScroll: false } })
      const { rerender } = render(withSettings(<StoryLog turns={[fight]} pending={null} expanded />, off))
      rerender(withSettings(<StoryLog turns={[fight, turnRecord(2, { narration: 'Next.' })]} pending={null} expanded />, off))
      expect(scroll).not.toHaveBeenCalled()
      rerender(withSettings(<StoryLog turns={[fight, turnRecord(2, { narration: 'Next.' }), turnRecord(3, { narration: 'More.' })]} pending={null} expanded />, DEFAULT_SETTINGS))
      expect(scroll).toHaveBeenCalled()
    } finally {
      Element.prototype.scrollIntoView = original
    }
  })

  it('no tension display (M11): no bars and no tension words, whatever the stored settings say', () => {
    const adv = adventureDoc({ act: 2, turn: 12, actStartedTurn: 8, tension: 62 })
    render(withSettings(<ProgressCue adventure={adv} />, DEFAULT_SETTINGS))
    expect(screen.getByTestId('progress-cue').querySelector('[data-tension]')).toBeNull()
    expect(screen.getByTestId('progress-cue').getAttribute('aria-label')).not.toMatch(/Tension/)
  })

  it('ask before dropping: off drops at once', async () => {
    const hook: Item = {
      id: 'item-2-hook',
      name: 'Rusty Hook',
      description: 'A hook.',
      class: 'tool',
      tags: [],
      attributes: { damage: null, attackBonus: 0, armor: 0, heal: 0, uses: null, value: 0, keyId: null },
      sprite: { prompt: 'hook', assetId: null },
      origin: 'start',
      createdTurn: 0,
      clamped: false,
    }
    const hotbar = Array.from({ length: HOTBAR_SIZE }, (_, i) => (i === 0 ? hook : null))
    const onAction = vi.fn<(a: ClientPlayerAction) => void>()
    render(
      withSettings(
        <ItemPanel hotbar={hotbar} selection={{ mode: 'use', itemId: hook.id }} onSelectionChange={() => {}} onAction={onAction} onCombine={() => {}} inCombat={false} disabled={false} />,
        settingsWith({ play: { confirmDrop: false } }),
      ),
    )
    await userEvent.click(screen.getByRole('button', { name: 'Drop' }))
    expect(onAction).toHaveBeenCalledWith({ kind: 'drop', itemId: hook.id })
    expect(screen.queryByRole('group', { name: 'Confirm drop' })).toBeNull()
  })

  it('default preset: a new game starts with the chosen world selected', () => {
    render(withSettings(<NewGameScreen create={vi.fn<() => Promise<never>>()} />, settingsWith({ play: { defaultPreset: 'horror' } })))
    expect(screen.getByRole('radio', { name: 'Horror-lite' })).toBeChecked()
  })

  it('text size and reduce motion apply to the whole page', () => {
    const { rerender, unmount } = render(withSettings(<DisplayBridge />, settingsWith({ display: { textSize: 'xlarge', motion: 'reduce' } })))
    expect(document.documentElement.style.fontSize).toBe('125%')
    expect(document.documentElement.dataset.motion).toBe('reduce')
    expect(prefersReducedMotion()).toBe(true)
    rerender(withSettings(<DisplayBridge />, DEFAULT_SETTINGS))
    expect(document.documentElement.style.fontSize).toBe('')
    expect(document.documentElement.dataset.motion).toBeUndefined()
    expect(prefersReducedMotion()).toBe(false)
    unmount()
  })
})

describe('pause sound in the background (M9)', () => {
  let state: DocumentVisibilityState = 'visible'
  beforeEach(() => {
    state = 'visible'
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => state)
  })
  afterEach(() => vi.restoreAllMocks())

  it('suspends the audio engine while the page is hidden, only when the setting is on', () => {
    const suspend = vi.spyOn(audioEngine, 'setSuspended')
    const { rerender, unmount } = render(withSettings(<AudioBridge />, DEFAULT_SETTINGS))
    state = 'hidden'
    act(() => void document.dispatchEvent(new Event('visibilitychange')))
    expect(suspend).toHaveBeenLastCalledWith(true)
    state = 'visible'
    act(() => void document.dispatchEvent(new Event('visibilitychange')))
    expect(suspend).toHaveBeenLastCalledWith(false)
    rerender(withSettings(<AudioBridge />, settingsWith({ audio: { pauseInBackground: false } })))
    suspend.mockClear()
    state = 'hidden'
    act(() => void document.dispatchEvent(new Event('visibilitychange')))
    expect(suspend).not.toHaveBeenCalledWith(true)
    unmount()
  })
})

describe('theme candidates (M9)', () => {
  const merchant = enemy('char-1', 'Pedlar Quill', { role: 'merchant', hostile: false, themeId: 'th-1', themeVersion: 2, themeSongUrl: null, createdTurn: 2 } as never)
  const boss = enemy('char-2', 'The Hollow King', { role: 'boss', themeId: 'th-2', themeVersion: 2, themeSongUrl: 'https://x/boss.mp3', createdTurn: 5 } as never)
  const oldLoop = enemy('char-4', 'Old Mara', { role: 'npc', hostile: false, themeId: 'th-old', themeSongUrl: 'https://x/old-30s.mp3', createdTurn: 0 } as never)
  const guard = enemy('char-3', 'Guard', { createdTurn: 1 } as never)

  it('priority: boss above the one who just spoke, above merchant / ally / npc, above an enemy', () => {
    expect(themePriority(boss, false)).toBeGreaterThan(themePriority(merchant, true))
    expect(themePriority(merchant, true)).toBeGreaterThan(themePriority(merchant, false))
    expect(themePriority(merchant, false)).toBeGreaterThan(themePriority(guard, false))
  })

  it('only themed characters; the URL comes from the character or the resolved theme doc; fights filter', () => {
    // M14: oldLoop's theme is a 30 s loop from before the stings (no themeVersion): never played.
    const none = themeCandidates([merchant, boss, guard, oldLoop], {}, { fighting: null, spoke: new Set() })
    expect(none.map((c) => [c.characterId, c.url])).toEqual([
      ['char-1', null],
      ['char-2', 'https://x/boss.mp3'],
    ])
    const resolved = themeCandidates([merchant, boss], { 'th-1': 'https://x/quill.mp3' }, { fighting: null, spoke: new Set(['char-1']) })
    expect(resolved[0]).toMatchObject({ characterId: 'char-1', url: 'https://x/quill.mp3', order: 2 })
    const inFight = themeCandidates([merchant, boss], {}, { fighting: new Set(['char-2']), spoke: new Set() })
    expect(inFight.map((c) => c.characterId)).toEqual(['char-2'])
  })
})
