import type { GetAccessResponse } from '@adventure/shared'
import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { renderWithAuth, testUser } from '../test/renderWithAuth'
import { AccessGate } from './AccessGate'
import { reportIfNotInvited } from './notInvited'

vi.mock('../api', () => ({ getAccess: vi.fn<() => Promise<never>>(() => Promise.reject(new Error('the real callable is not used in these tests'))) }))

const ALLOWED: GetAccessResponse = { allowed: true, email: 'ada@example.com', reason: null }
const DENIED: GetAccessResponse = { allowed: false, email: 'ada@example.com', reason: 'not_invited' }
const notInvitedError = (denial = 'not_invited') => Object.assign(new Error('This game is invite-only.'), { code: 'functions/permission-denied', details: { reason: 'not_invited', denial } })

function gate(check: () => Promise<GetAccessResponse>, overrides = {}) {
  return renderWithAuth(
    <AccessGate check={check}>
      <p>the game</p>
    </AccessGate>,
    { user: testUser, ...overrides },
  )
}

describe('AccessGate (guest list)', () => {
  it('shows a checking state, then the game for an invited account', async () => {
    const check = vi.fn<() => Promise<GetAccessResponse>>(async () => ALLOWED)
    gate(check)
    expect(screen.getByText('Checking your invitation…')).toBeInTheDocument()
    expect(screen.queryByText('the game')).not.toBeInTheDocument()
    expect(await screen.findByText('the game')).toBeInTheDocument()
    expect(check).toHaveBeenCalledOnce()
  })

  it('shows the not-invited screen (and never the game) to a stranger, with the account and the ways out', async () => {
    const { state } = gate(async () => DENIED)
    expect(await screen.findByRole('heading', { name: 'You’re not on the guest list' })).toBeInTheDocument()
    expect(screen.getByTestId('not-invited-email')).toHaveTextContent('ada@example.com')
    expect(screen.getByText(/invite-only/)).toBeInTheDocument()
    expect(screen.queryByText('the game')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Sign in with a different account' }))
    expect(state.signIn).toHaveBeenCalledOnce()
    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }))
    expect(state.signOut).toHaveBeenCalledOnce()
  })

  it('"Check again" asks once more: still no says so, and yes lets the player in', async () => {
    const check = vi.fn<() => Promise<GetAccessResponse>>(async () => DENIED)
    gate(check)
    await userEvent.click(await screen.findByRole('button', { name: 'Check again' }))
    expect(await screen.findByText(/Still not on the list/)).toBeInTheDocument()
    expect(check).toHaveBeenCalledTimes(2)
    check.mockResolvedValueOnce(ALLOWED)
    await userEvent.click(screen.getByRole('button', { name: 'Check again' }))
    expect(await screen.findByText('the game')).toBeInTheDocument()
    expect(check).toHaveBeenCalledTimes(3)
  })

  it('explains an unverified address', async () => {
    gate(async () => ({ allowed: false, email: 'ada@example.com', reason: 'email_unverified' }))
    expect(await screen.findByText(/hasn’t verified/)).toBeInTheDocument()
  })

  it('a not_invited refusal from any callable mid-session swaps the game for the screen', async () => {
    gate(async () => ALLOWED)
    expect(await screen.findByText('the game')).toBeInTheDocument()
    expect(reportIfNotInvited(new Error('other'))).toBe(false)
    expect(reportIfNotInvited(Object.assign(new Error('x'), { details: { reason: 'rate_limited' } }))).toBe(false)
    act(() => {
      expect(reportIfNotInvited(notInvitedError())).toBe(true)
    })
    expect(screen.queryByText('the game')).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'You’re not on the guest list' })).toBeInTheDocument()
    expect(screen.getByTestId('not-invited-email')).toHaveTextContent(testUser.email!)
  })

  it('a failed check offers a retry and a sign-out, not the game', async () => {
    const check = vi.fn<() => Promise<GetAccessResponse>>(async () => {
      throw Object.assign(new Error('unavailable'), { code: 'functions/unavailable' })
    })
    gate(check)
    expect(await screen.findByRole('heading', { name: 'Couldn’t check your invitation' })).toBeInTheDocument()
    expect(screen.queryByText('the game')).not.toBeInTheDocument()
    check.mockResolvedValueOnce(ALLOWED)
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('the game')).toBeInTheDocument()
  })

  it('checks a different account afresh', async () => {
    const check = vi.fn<() => Promise<GetAccessResponse>>(async () => DENIED)
    const { rerender, state } = gate(check)
    await screen.findByRole('heading', { name: 'You’re not on the guest list' })
    check.mockResolvedValue(ALLOWED)
    const { AuthContext } = await import('../auth/authContext')
    rerender(
      <AuthContext.Provider value={{ ...state, user: { ...testUser, uid: 'user-2', email: 'invited@example.com' } }}>
        <AccessGate check={check}>
          <p>the game</p>
        </AccessGate>
      </AuthContext.Provider>,
    )
    await waitFor(() => expect(screen.getByText('the game')).toBeInTheDocument())
    expect(check).toHaveBeenCalledTimes(2)
  })
})
