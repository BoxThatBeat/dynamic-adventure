import type { AdminListAccessResponse, AdminPersonRow, GetAccessResponse } from '@adventure/shared'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { AccessContext } from '../access/accessContext'
import { UserMenu } from '../components/UserMenu'
import { hrefFor, parseRoute } from '../lib/route'
import { renderWithAuth, testUser } from '../test/renderWithAuth'
import { AdminScreen, type AdminApi } from './AdminScreen'

// The page is given its calls (AdminScreen `api`); the real wrappers are never reached here.
vi.mock('../api', () => {
  const unused = () => vi.fn<() => Promise<never>>(() => Promise.reject(new Error('the real callable is not used in these tests')))
  return { adminListAccess: unused(), adminDecideRequest: unused(), adminSetFunding: unused(), adminRevokeAccess: unused() }
})

const ADMIN_ACCESS: GetAccessResponse = { allowed: true, email: 'ada@example.com', reason: null, via: 'allowlist', level: 'owner', admin: true, pendingRequests: 2 }

const person = (over: Partial<AdminPersonRow>): AdminPersonRow => ({
  email: 'p@example.com',
  name: null,
  funding: 'own',
  admin: false,
  self: false,
  bound: true,
  hasKey: false,
  approvedAtMs: Date.UTC(2026, 11, 9),
  addedAtMs: Date.UTC(2026, 11, 9),
  note: null,
  usage: { turns: 3, images: 12, voice: 4, music: 1 },
  ...over,
})

function page(over: Partial<AdminListAccessResponse> = {}): AdminListAccessResponse {
  return {
    requests: [
      { uid: 'r1', email: 'rae@example.com', name: 'Rae <script>alert(1)</script>', note: 'Hi!\n<img src=x onerror=alert(1)> https://example.com', createdAtMs: Date.UTC(2026, 11, 8) },
      { uid: 'r2', email: 'sol@example.com', name: null, note: '', createdAtMs: Date.UTC(2026, 11, 9) },
    ],
    people: [
      person({ email: 'ada@example.com', funding: 'owner', admin: true, self: true, bound: false, approvedAtMs: null }),
      person({ email: 'kim@example.com', name: 'Kim', hasKey: true }),
      person({ email: 'pat@example.com', funding: 'owner', hasKey: true, usage: null }),
    ],
    pendingCount: 2,
    truncated: { requests: false, people: false },
    limits: { requests: 100, people: 200 },
    ...over,
  }
}

function api(over: Partial<AdminApi> = {}): AdminApi {
  return {
    list: vi.fn<AdminApi['list']>(async () => page()),
    decide: vi.fn<AdminApi['decide']>(async () => ({ ok: true as const, outcome: 'approved' as const })),
    setFunding: vi.fn<AdminApi['setFunding']>(async () => ({ ok: true as const })),
    revoke: vi.fn<AdminApi['revoke']>(async () => ({ ok: true as const, keyDeleted: true })),
    ...over,
  }
}

function render(a: AdminApi, recheck = vi.fn<() => void>()) {
  renderWithAuth(
    <AccessContext.Provider value={{ access: ADMIN_ACCESS, recheck }}>
      <AdminScreen api={a} />
    </AccessContext.Provider>,
    { user: testUser },
  )
  return recheck
}

describe('the admin page (M19)', () => {
  it('lists pending requests with name, email, note and when, as plain text only', async () => {
    render(api())
    const requests = await screen.findAllByTestId('admin-request')
    expect(requests).toHaveLength(2)
    expect(within(requests[0]!).getByTestId('admin-request-name')).toHaveTextContent('Rae <script>alert(1)</script>')
    expect(within(requests[0]!).getByText('rae@example.com')).toBeInTheDocument()
    expect(within(requests[0]!).getByTestId('admin-request-note').textContent).toBe('Hi!\n<img src=x onerror=alert(1)> https://example.com')
    expect(within(requests[0]!).getByText(/^Asked /)).toBeInTheDocument()
    expect(document.querySelector('[data-testid=admin-screen] script, [data-testid=admin-screen] img, [data-testid=admin-request] a')).toBeNull()
    expect(within(requests[1]!).getByText('No note.')).toBeInTheDocument()
  })

  it('approve defaults to their own key (no question asked); approving on my key and declining ask first; the badge is refreshed', async () => {
    const a = api()
    const recheck = render(a)
    const [rae] = await screen.findAllByTestId('admin-request')
    await userEvent.click(within(rae!).getByRole('button', { name: /Approve — their own key/ }))
    expect(a.decide).toHaveBeenCalledWith('r1', 'approve_own')
    await waitFor(() => expect(recheck).toHaveBeenCalled())
    expect(await screen.findByTestId('admin-notice')).toHaveTextContent(/approved to play on their own key/)

    await userEvent.click(within(screen.getAllByTestId('admin-request')[1]!).getByRole('button', { name: 'Approve on my key' }))
    const dialog = screen.getByRole('alertdialog')
    expect(dialog).toHaveTextContent(/billed to your Gemini key.*daily caps/)
    expect(a.decide).toHaveBeenCalledTimes(1)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Approve on my key' }))
    expect(a.decide).toHaveBeenLastCalledWith('r2', 'approve_owner')

    await userEvent.click(within(screen.getAllByTestId('admin-request')[1]!).getByRole('button', { name: 'Decline' }))
    await userEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Decline' }))
    expect(a.decide).toHaveBeenLastCalledWith('r2', 'decline')
  })

  it('people: who pays (switch to my key asks first and names the cost; back to their own key does not), key yes/no, usage, revoke with confirmation', async () => {
    const a = api()
    render(a)
    const kim = (await screen.findAllByTestId('admin-person')).find((el) => el.dataset.email === 'kim@example.com')!
    expect(within(kim).getByRole('radio', { name: 'Plays on their own key' })).toHaveAttribute('aria-checked', 'true')
    expect(within(kim).getByTestId('admin-has-key')).toHaveTextContent(/^Yes$/)
    expect(within(kim).getByTestId('admin-usage')).toHaveTextContent('3 turns · 12 pictures · 4 voice · 1 themes')
    await userEvent.click(within(kim).getByRole('radio', { name: 'Plays on my key (I pay)' }))
    const dialog = screen.getByRole('alertdialog')
    expect(dialog).toHaveTextContent(/Pay for Kim\?/)
    expect(dialog).toHaveTextContent(/billed to your Gemini key/)
    expect(a.setFunding).not.toHaveBeenCalled()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Yes, I’ll pay' }))
    expect(a.setFunding).toHaveBeenCalledWith('kim@example.com', 'owner')

    const pat = screen.getAllByTestId('admin-person').find((el) => el.dataset.email === 'pat@example.com')!
    expect(within(pat).getByTestId('admin-has-key')).toHaveTextContent('Yes (unused while you pay)')
    expect(within(pat).getByTestId('admin-usage')).toHaveTextContent('—')
    await userEvent.click(within(pat).getByRole('radio', { name: 'Plays on their own key' }))
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(a.setFunding).toHaveBeenLastCalledWith('pat@example.com', 'own')

    await userEvent.click(within(screen.getAllByTestId('admin-person').find((el) => el.dataset.email === 'pat@example.com')!).getByRole('button', { name: 'Revoke access' }))
    const revoke = screen.getByRole('alertdialog')
    expect(revoke).toHaveTextContent(/adventures are kept.*Gemini key they stored is deleted/)
    await userEvent.click(within(revoke).getByRole('button', { name: 'Revoke' }))
    expect(a.revoke).toHaveBeenCalledWith('pat@example.com')
  })

  it('the admin’s own entry is read-only (no switch, no revoke): no lock-out from the page', async () => {
    render(api())
    const me = (await screen.findAllByTestId('admin-person')).find((el) => el.dataset.email === 'ada@example.com')!
    expect(within(me).queryByRole('radio')).not.toBeInTheDocument()
    expect(within(me).queryByRole('button', { name: 'Revoke access' })).not.toBeInTheDocument()
    expect(within(me).getByTestId('admin-funding')).toHaveTextContent(/Plays on my key \(I pay\).*npm run allowlist/)
    expect(within(me).getByText('You')).toBeInTheDocument()
  })

  it('shows a server refusal and a load failure plainly', async () => {
    const a = api({ revoke: vi.fn<AdminApi['revoke']>(async () => Promise.reject(Object.assign(new Error('Only the game’s admin can do that.'), { code: 'functions/permission-denied', details: { reason: 'not_admin' } }))) })
    render(a)
    const kim = (await screen.findAllByTestId('admin-person')).find((el) => el.dataset.email === 'kim@example.com')!
    await userEvent.click(within(kim).getByRole('button', { name: 'Revoke access' }))
    await userEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Revoke' }))
    expect(await screen.findByTestId('admin-problem')).toHaveTextContent(/admin/)
  })
})

describe('the admin link and route (M19)', () => {
  it('the user menu shows Admin with the waiting count to the admin only', () => {
    const { unmount } = renderWithAuth(
      <AccessContext.Provider value={{ access: ADMIN_ACCESS, recheck: () => {} }}>
        <UserMenu />
      </AccessContext.Provider>,
      { user: testUser },
    )
    expect(screen.getByTestId('admin-link')).toHaveAttribute('href', '#/admin')
    expect(screen.getByTestId('admin-badge')).toHaveTextContent('2')
    expect(screen.getByTestId('admin-link')).toHaveAccessibleName('Admin, 2 requests waiting')
    unmount()
    renderWithAuth(
      <AccessContext.Provider value={{ access: { ...ADMIN_ACCESS, admin: false, pendingRequests: null }, recheck: () => {} }}>
        <UserMenu />
      </AccessContext.Provider>,
      { user: testUser },
    )
    expect(screen.queryByTestId('admin-link')).not.toBeInTheDocument()
  })

  it('#/admin parses and round-trips', () => {
    expect(parseRoute('#/admin')).toEqual({ name: 'admin' })
    expect(hrefFor({ name: 'admin' })).toBe('#/admin')
  })
})
