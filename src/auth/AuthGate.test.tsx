import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { UserMenu } from '../components/UserMenu'
import { renderWithAuth, testUser } from '../test/renderWithAuth'
import { AuthGate } from './AuthGate'

describe('AuthGate', () => {
  it('shows a loading state until auth resolves', () => {
    renderWithAuth(<AuthGate>secret</AuthGate>, { loading: true })
    expect(screen.getByText('Loading…')).toBeInTheDocument()
    expect(screen.queryByText('secret')).not.toBeInTheDocument()
  })

  it('shows the Google sign-in screen when signed out', async () => {
    const { state } = renderWithAuth(<AuthGate>secret</AuthGate>)
    expect(screen.queryByText('secret')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /sign in with google/i }))
    expect(state.signIn).toHaveBeenCalledOnce()
  })

  it('shows sign-in errors', () => {
    renderWithAuth(<AuthGate>secret</AuthGate>, { error: 'popup blocked' })
    expect(screen.getByRole('alert')).toHaveTextContent('popup blocked')
  })

  it('renders children, the user and a sign-out button when signed in', async () => {
    const { state } = renderWithAuth(
      <AuthGate>
        <UserMenu />
        secret
      </AuthGate>,
      { user: testUser },
    )
    expect(screen.getByText('secret')).toBeInTheDocument()
    expect(screen.getByTestId('user-name')).toHaveTextContent('Ada Lovelace')
    await userEvent.click(screen.getByRole('button', { name: /sign out/i }))
    expect(state.signOut).toHaveBeenCalledOnce()
  })
})
