import { DEFAULT_SETTINGS, applySettingsPatch, type SettingsPatch } from '@adventure/shared'
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { toCallError } from '../lib/errors'
import { SettingsContext } from '../settings/settingsContext'
import { ErrorBoundary } from './ErrorBoundary'
import { OfflineBanner } from './OfflineBanner'
import { SoundMenu } from './SoundMenu'

function Boom(): never {
  throw new Error('kaboom')
}

describe('ErrorBoundary', () => {
  it('shows a recovery card instead of a blank page, and recovers', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    let crash = true
    function Maybe() {
      return crash ? <Boom /> : <p>All good</p>
    }
    render(
      <ErrorBoundary>
        <Maybe />
      </ErrorBoundary>,
    )
    expect(screen.getByRole('alert')).toHaveTextContent('Something went wrong')
    expect(screen.getByText('kaboom')).toBeInTheDocument()
    crash = false
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(screen.getByText('All good')).toBeInTheDocument()
    spy.mockRestore()
  })
})

describe('OfflineBanner', () => {
  it('appears offline and says when the connection is back', () => {
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
    render(<OfflineBanner />)
    expect(screen.queryByTestId('offline-banner')).toBeNull()
    online.mockReturnValue(false)
    act(() => void window.dispatchEvent(new Event('offline')))
    expect(screen.getByTestId('offline-banner')).toHaveTextContent("You're offline")
    online.mockReturnValue(true)
    act(() => void window.dispatchEvent(new Event('online')))
    expect(screen.getByTestId('offline-banner')).toHaveTextContent('Back online')
    online.mockRestore()
  })
})

describe('SoundMenu', () => {
  it('toggles voices, narration and mute through the settings', async () => {
    const update = vi.fn<(p: SettingsPatch) => Promise<void>>(async () => {})
    const settings = applySettingsPatch(DEFAULT_SETTINGS, {})
    render(
      <SettingsContext.Provider value={{ settings, ready: true, error: null, update }}>
        <SoundMenu note="Voices are resting for today." settingsHref="#/settings/from/adv-1" />
      </SettingsContext.Provider>,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Sound: on' }))
    expect(screen.getByRole('switch', { name: /Character themes/ })).toHaveAttribute('aria-checked', 'true')
    await userEvent.click(screen.getByRole('switch', { name: /Character themes/ }))
    expect(update).toHaveBeenLastCalledWith({ music: { themes: false } })
    expect(screen.getByTestId('all-settings')).toHaveAttribute('href', '#/settings/from/adv-1')
    expect(screen.getByRole('switch', { name: /Character voices/ })).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByRole('switch', { name: /Narration voice/ })).toHaveAttribute('aria-checked', 'false')
    await userEvent.click(screen.getByRole('switch', { name: /Character voices/ }))
    expect(update).toHaveBeenLastCalledWith({ voice: { characters: false } })
    await userEvent.click(screen.getByRole('switch', { name: /Mute all sound/ }))
    expect(update).toHaveBeenLastCalledWith({ audio: { muted: true } })
    expect(screen.getByRole('status')).toHaveTextContent('resting for today')
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('switch')).toBeNull()
  })
})

describe('friendly limit errors', () => {
  it('rate limits are retryable; daily quota says when it comes back; offline is explained', () => {
    const rate = toCallError({ code: 'functions/resource-exhausted', message: "You're going a little fast. Try again in 3 seconds.", details: { reason: 'rate_limited', retryAfterMs: 2500 } })
    expect(rate).toMatchObject({ retryable: true, retryAfterMs: 2500, reason: 'rate_limited' })
    const daily = toCallError({ code: 'functions/resource-exhausted', message: 'You have used all 300 story turns for today.', details: { reason: 'daily_quota', resetsAtMs: Date.UTC(2026, 11, 7) } })
    expect(daily.retryable).toBe(false)
    expect(daily.message).toMatch(/your time\.\)$/)
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    expect(toCallError({ code: 'functions/internal', message: 'internal' }).message).toMatch(/offline/)
    online.mockRestore()
  })
})
