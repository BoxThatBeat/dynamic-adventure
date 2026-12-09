import { ART_STYLES, PLAYER_NAMES, PLAYER_NAME_MAX, type CreateAdventureRequest, type CreateAdventureResponse } from '@adventure/shared'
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

  it('M12: sends a trimmed typed name; the dice picks a name from the chosen setting’s list', async () => {
    const create = vi.fn<CreateFn>(async () => ({ adventureId: 'adv-2' }))
    renderWithAuth(<NewGameScreen create={create} />, { user: testUser })
    const name = screen.getByRole('textbox', { name: /Your name/ })
    expect(name).toHaveAttribute('maxLength', String(PLAYER_NAME_MAX))
    await userEvent.click(screen.getByRole('radio', { name: 'Noir' }))
    const dice = screen.getByRole('button', { name: 'Pick a random name' })
    expect(dice).toHaveTextContent('') // icon only, named by its label
    await userEvent.click(dice)
    const first = (name as HTMLInputElement).value
    expect(PLAYER_NAMES.noir).toContain(first)
    await userEvent.click(dice)
    expect((name as HTMLInputElement).value).not.toBe(first) // never the same name twice in a row
    await userEvent.clear(name)
    await userEvent.type(name, '  Vera Lane ')
    await userEvent.click(screen.getByRole('button', { name: 'Begin' }))
    expect(create).toHaveBeenCalledWith({ preset: 'noir', playerName: 'Vera Lane', orientation: expect.stringMatching(/portrait|landscape/) })
  })

  it('M17: an art-style dropdown, "Default" first, which sends nothing; a chosen style is sent by id', async () => {
    const create = vi.fn<CreateFn>(async () => ({ adventureId: 'adv-3' }))
    renderWithAuth(<NewGameScreen create={create} />, { user: testUser })
    const select = screen.getByRole('combobox', { name: 'Art style' })
    const options = screen.getAllByRole('option').map((o) => [(o as HTMLOptionElement).value, o.textContent])
    expect(options[0]).toEqual(['', 'Default (suits the setting)'])
    expect(options.slice(1)).toEqual(ART_STYLES.map((s) => [s.id, s.label]))
    expect(select).toHaveValue('')
    await userEvent.selectOptions(select, 'pixel-art')
    expect(screen.getByText(/Crisp retro pixels/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Begin' }))
    expect(create).toHaveBeenCalledWith({ preset: 'fantasy', artStyle: 'pixel-art', orientation: expect.stringMatching(/portrait|landscape/) })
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
