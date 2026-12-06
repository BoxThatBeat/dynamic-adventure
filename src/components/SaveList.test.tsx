import { AdventureDocSchema, MAX_SAVES } from '@adventure/shared'
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { assetDoc } from '../test/assetFixtures'
import { firestoreMock } from '../test/firestoreMock'
import { adventureDoc } from '../test/fixtures'

vi.mock('firebase/firestore', () => firestoreMock.module)
vi.mock('../firebase', () => ({ db: {} }))

const { SaveList } = await import('./SaveList')

const saves = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `a${i}`, adventure: adventureDoc({ title: `Story ${i}`, turn: i }) }))

function setup(n: number) {
  const props = {
    saves: saves(n),
    onResume: vi.fn<(id: string) => void>(),
    onNew: vi.fn<() => void>(),
    onRename: vi.fn<(id: string, title: string) => Promise<void>>(async () => {}),
    onDelete: vi.fn<(id: string) => Promise<void>>(async () => {}),
  }
  render(<SaveList {...props} />)
  return props
}

describe('SaveList', () => {
  it('fixture is a valid adventure doc', () => {
    expect(AdventureDocSchema.parse(adventureDoc())).toBeTruthy()
  })

  it('shows each save with preset, act, turn and last played; resume opens it', async () => {
    const p = setup(2)
    const card = screen.getByRole('article', { name: 'Story 1' })
    expect(within(card).getByText(/Fantasy · Act 1 · Turn 1/)).toBeInTheDocument()
    expect(within(card).getByText(/Last played 5 min ago/)).toBeInTheDocument()
    await userEvent.click(within(card).getByRole('button', { name: 'Resume' }))
    expect(p.onResume).toHaveBeenCalledWith('a1')
    expect(screen.getByTestId('save-count')).toHaveTextContent(`2 / ${MAX_SAVES}`)
    await userEvent.click(screen.getByRole('button', { name: 'New adventure' }))
    expect(p.onNew).toHaveBeenCalledOnce()
  })

  it(`disables "New adventure" at ${MAX_SAVES} saves with a hint`, () => {
    setup(MAX_SAVES)
    expect(screen.getByRole('button', { name: 'New adventure' })).toBeDisabled()
    expect(screen.getByRole('note')).toHaveTextContent(/Delete an adventure to start a new one/)
  })

  it('deletes only after confirmation', async () => {
    const p = setup(2)
    await userEvent.click(screen.getByRole('button', { name: 'Delete Story 0' }))
    const dialog = screen.getByRole('alertdialog')
    expect(dialog).toHaveTextContent(/Story 0/)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(p.onDelete).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: 'Delete Story 0' }))
    await userEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete' }))
    expect(p.onDelete).toHaveBeenCalledWith('a0')
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })

  it('renames inline and rejects empty titles', async () => {
    const p = setup(1)
    await userEvent.click(screen.getByRole('button', { name: 'Rename Story 0' }))
    const field = screen.getByLabelText('New title')
    await userEvent.clear(field)
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(screen.getByRole('alert')).toHaveTextContent(/cannot be empty/)
    await userEvent.type(field, '  Bells  ')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(p.onRename).toHaveBeenCalledWith('a0', 'Bells')
  })

  it('shows a thumbnail of the current room (the small server-made preview)', () => {
    const { container } = render(
      <SaveList saves={[{ id: 'a1', adventure: adventureDoc({ thumbnailAssetId: 'thumb-1' }) }]} onResume={vi.fn<(id: string) => void>()} onNew={vi.fn<() => void>()} onRename={vi.fn<(id: string, t: string) => Promise<void>>()} onDelete={vi.fn<(id: string) => Promise<void>>()} />,
    )
    expect(container.querySelector('img')).toBeNull()
    act(() => firestoreMock.emit('assets/thumb-1', assetDoc('thumb-1')))
    expect(container.querySelector('img')).toHaveAttribute('src', 'https://img.test/thumb-1-thumb.webp')
  })
})
