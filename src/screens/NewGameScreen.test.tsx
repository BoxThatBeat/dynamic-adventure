import type { CreateAdventureRequest, CreateAdventureResponse } from '@adventure/shared'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { renderWithAuth, testUser } from '../test/renderWithAuth'

vi.mock('../api', () => ({ createAdventure: vi.fn<() => Promise<unknown>>() }))
const { NewGameScreen } = await import('./NewGameScreen')
type CreateFn = (req: CreateAdventureRequest) => Promise<CreateAdventureResponse>

describe('NewGameScreen', () => {
  it('offers the four presets and sends preset + trimmed premise + orientation', async () => {
    const create = vi.fn<CreateFn>(async () => ({ adventureId: 'adv-1' }))
    renderWithAuth(<NewGameScreen create={create} />, { user: testUser })
    for (const label of ['Fantasy', 'Sci-fi', 'Noir', 'Horror-lite']) expect(screen.getByRole('radio', { name: label })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('radio', { name: 'Noir' }))
    await userEvent.type(screen.getByLabelText(/Premise/), '  a missing singer  ')
    await userEvent.click(screen.getByRole('button', { name: 'Begin' }))
    expect(create).toHaveBeenCalledWith({ preset: 'noir', premise: 'a missing singer', orientation: expect.stringMatching(/portrait|landscape/) })
    expect(window.location.hash).toBe('#/play/adv-1')
  })

  it('shows the server error and offers a retry for transient failures', async () => {
    const create = vi.fn<CreateFn>().mockRejectedValueOnce({ code: 'functions/unavailable', message: 'The storyteller is unavailable right now.' })
    renderWithAuth(<NewGameScreen create={create} />, { user: testUser })
    await userEvent.click(screen.getByRole('button', { name: 'Begin' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/storyteller is unavailable/)
    expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled()
  })

  it('links back to the saves when all slots are full', async () => {
    const create = vi.fn<CreateFn>().mockRejectedValueOnce({ code: 'functions/failed-precondition', message: 'You already have 5 saved adventures.', details: { reason: 'saves_full' } })
    renderWithAuth(<NewGameScreen create={create} />, { user: testUser })
    await userEvent.click(screen.getByRole('button', { name: 'Begin' }))
    expect(await screen.findByRole('link', { name: 'Go to your saves' })).toBeInTheDocument()
  })
})
