import type { GetAccessResponse, KeySummary, RequestAccessResponse, SetGeminiKeyResponse } from '@adventure/shared'
import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { renderWithAuth, testUser } from '../test/renderWithAuth'
import { AccessGate } from './AccessGate'
import { reportIfNotInvited } from './notInvited'
import { KeyGroup } from '../settings/KeyGroup'

const setGeminiKey = vi.fn<(key: string) => Promise<SetGeminiKeyResponse>>()
const removeGeminiKey = vi.fn<() => Promise<{ ok: true; removed: boolean }>>(async () => ({ ok: true as const, removed: true }))
const requestAccess = vi.fn<(note: string) => Promise<RequestAccessResponse>>()
vi.mock('../api', () => ({
  getAccess: vi.fn<() => Promise<never>>(() => Promise.reject(new Error('the real callable is not used in these tests'))),
  setGeminiKey: (key: string) => setGeminiKey(key),
  removeGeminiKey: () => removeGeminiKey(),
  requestAccess: (note: string) => requestAccess(note),
}))

const ALLOWED: GetAccessResponse = { allowed: true, email: 'ada@example.com', reason: null }
const DENIED: GetAccessResponse = { allowed: false, email: 'ada@example.com', reason: 'not_invited', level: 'none', request: null }
/** M19: approved by the admin to play on their own key, none stored yet. */
const NEEDS_KEY: GetAccessResponse = { allowed: false, email: 'ada@example.com', reason: 'key_needed', level: 'approved', via: null, key: null }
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

  it('shows the request screen (and never the game, nor the key field) to a stranger, with the account and the ways out', async () => {
    const { state } = gate(async () => DENIED)
    expect(await screen.findByRole('heading', { name: 'Ask to play' })).toBeInTheDocument()
    expect(screen.getByTestId('not-invited-email')).toHaveTextContent('ada@example.com')
    expect(screen.getByText(/invite-only/)).toBeInTheDocument()
    expect(screen.queryByLabelText('Your Gemini API key')).not.toBeInTheDocument()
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
    expect(await screen.findByText(/Still not let in/)).toBeInTheDocument()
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

  it('a not_invited refusal from any callable mid-session (revoked) swaps the game for the request screen, then asks for the details', async () => {
    const check = vi.fn<() => Promise<GetAccessResponse>>(async () => ALLOWED)
    gate(check)
    expect(await screen.findByText('the game')).toBeInTheDocument()
    const revoked = { status: 'revoked' as const, createdAtMs: Date.UTC(2026, 11, 1), decidedAtMs: Date.UTC(2026, 11, 9), retryAtMs: Date.now() + 86_400_000 * 6 }
    check.mockResolvedValue({ ...DENIED, request: revoked })
    expect(reportIfNotInvited(new Error('other'))).toBe(false)
    expect(reportIfNotInvited(Object.assign(new Error('x'), { details: { reason: 'rate_limited' } }))).toBe(false)
    act(() => {
      expect(reportIfNotInvited(notInvitedError())).toBe(true)
    })
    expect(screen.queryByText('the game')).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Ask to play' })).toBeInTheDocument()
    expect(screen.getByTestId('not-invited-email')).toHaveTextContent(testUser.email!)
    expect(await screen.findByTestId('request-status')).toHaveTextContent(/removed your access.*adventures are kept.*ask again after/)
    expect(check).toHaveBeenCalledTimes(2)
  })

  it('a key_needed refusal mid-session (key removed elsewhere) goes to the key screen', async () => {
    const check = vi.fn<() => Promise<GetAccessResponse>>(async () => ALLOWED)
    gate(check)
    expect(await screen.findByText('the game')).toBeInTheDocument()
    check.mockResolvedValue(NEEDS_KEY)
    act(() => {
      expect(reportIfNotInvited(notInvitedError('key_needed'))).toBe(true)
    })
    expect(screen.getByRole('heading', { name: 'Play with your own Gemini key' })).toBeInTheDocument()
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
    await screen.findByRole('heading', { name: 'Ask to play' })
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

const FAKE_KEY = 'AIzaFAKE-client-test-NOTREAL-KEY-000wxyz'
const SUMMARY: KeySummary = { last4: 'wxyz', addedAtMs: Date.UTC(2026, 11, 8), lastValidatedAtMs: Date.UTC(2026, 11, 8), status: 'valid', problem: null }

describe('the key screen (M18; M19: approved people only)', () => {
  it('a password-style field (no autocomplete, spellcheck or storage) and the guide, collapsed, titled exactly "How to create a key"', async () => {
    gate(async () => NEEDS_KEY)
    expect(await screen.findByRole('heading', { name: 'Play with your own Gemini key' })).toBeInTheDocument()
    expect(screen.getByText(/approved to play with your own Gemini key/)).toBeInTheDocument()
    const field = await screen.findByLabelText('Your Gemini API key')
    expect(field).toHaveAttribute('type', 'password')
    expect(field).toHaveAttribute('autocomplete', 'off')
    expect(field).toHaveAttribute('spellcheck', 'false')
    expect(field).toHaveAttribute('autocapitalize', 'none')
    expect(screen.getByTestId('key-explainer')).toHaveTextContent(/billed to your own Google account: roughly \$2\.75–\$3\.60/)
    const guide = screen.getByTestId('key-guide')
    expect(guide.tagName).toBe('DETAILS')
    expect(guide).not.toHaveAttribute('open')
    expect(guide.querySelector('summary')).toHaveTextContent(/^How to create a key/)
    expect(guide.querySelector('summary')!.textContent!.replace('▾', '').trim()).toBe('How to create a key')
    // The guide covers what the brief asks for.
    for (const topic of [/aistudio\.google\.com\/api-keys/, /Create API key/, /Google Cloud project/, /Set up billing/, /Budgets & alerts/, /\$2\.75/, /18 or older/, /Credentials page/]) {
      expect(guide.textContent).toMatch(topic)
    }
  })

  it('submitting empties the field at once, keeps nothing in storage, and a saved key lets the player in', async () => {
    const check = vi.fn<() => Promise<GetAccessResponse>>(async () => NEEDS_KEY)
    gate(check)
    const field = (await screen.findByLabelText('Your Gemini API key')) as HTMLInputElement
    let release!: (r: SetGeminiKeyResponse) => void
    setGeminiKey.mockImplementationOnce(() => new Promise((r) => (release = r)))
    await userEvent.type(field, FAKE_KEY)
    await userEvent.click(screen.getByRole('button', { name: 'Use my key' }))
    expect(field.value).toBe('')
    expect(setGeminiKey).toHaveBeenCalledWith(FAKE_KEY)
    expect(await screen.findByText('Checking your key with Google…')).toBeInTheDocument()
    check.mockResolvedValueOnce({ ...ALLOWED, via: 'key', key: SUMMARY })
    await act(async () => release({ status: 'saved', key: SUMMARY }))
    expect(await screen.findByText('the game')).toBeInTheDocument()
    const stored = JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage })
    expect(stored).not.toContain('FAKE-client')
  })

  it('shows the server’s reason when the key is refused, and checks the format before asking', async () => {
    gate(async () => NEEDS_KEY)
    const field = (await screen.findByLabelText('Your Gemini API key')) as HTMLInputElement
    setGeminiKey.mockClear()
    await userEvent.type(field, 'short')
    await userEvent.click(screen.getByRole('button', { name: 'Use my key' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/Paste it again/)
    expect(setGeminiKey).not.toHaveBeenCalled()
    setGeminiKey.mockResolvedValueOnce({ status: 'rejected', problem: 'invalid', message: 'Google didn’t accept that key.', resetsAtMs: null })
    await userEvent.type(field, FAKE_KEY)
    await userEvent.click(screen.getByRole('button', { name: 'Use my key' }))
    expect(await screen.findByText('Google didn’t accept that key.')).toBeInTheDocument()
    expect(field.value).toBe('')
  })

  it('a key Google stopped accepting is named (by its last four) on the key screen', async () => {
    gate(async () => ({ allowed: false, email: 'ada@example.com', reason: 'key_invalid', via: null, key: { ...SUMMARY, status: 'invalid' } }))
    expect(await screen.findByTestId('key-invalid')).toHaveTextContent('••••wxyz')
  })
})

describe('Settings, your Gemini key (M18)', () => {
  it('shows ••••last4 and the date for a key player; Remove asks first, then deletes and asks the gate again (back to the key screen)', async () => {
    const check = vi.fn<() => Promise<GetAccessResponse>>(async () => ({ ...ALLOWED, via: 'key', key: SUMMARY }))
    renderWithAuth(
      <AccessGate check={check}>
        <KeyGroup />
      </AccessGate>,
      { user: testUser },
    )
    expect(await screen.findByTestId('key-summary')).toHaveTextContent(/^Your key ••••wxyz, added .*2026/)
    expect(screen.getByRole('button', { name: 'Replace' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Remove' }))
    expect(removeGeminiKey).not.toHaveBeenCalled()
    check.mockResolvedValue(NEEDS_KEY)
    await userEvent.click(screen.getByRole('button', { name: 'Remove key' }))
    expect(removeGeminiKey).toHaveBeenCalledOnce()
    expect(await screen.findByRole('heading', { name: 'Play with your own Gemini key' })).toBeInTheDocument()
  })

  it('is hidden for a guest-list player without a key, and says the game’s key is used for one who has one', async () => {
    const check = vi.fn<() => Promise<GetAccessResponse>>(async () => ({ ...ALLOWED, via: 'allowlist', key: null }))
    const { unmount } = renderWithAuth(
      <AccessGate check={check}>
        <p>settings</p>
        <KeyGroup />
      </AccessGate>,
      { user: testUser },
    )
    await screen.findByText('settings')
    expect(screen.queryByTestId('key-settings')).not.toBeInTheDocument()
    unmount()
    check.mockResolvedValue({ ...ALLOWED, via: 'allowlist', key: SUMMARY })
    renderWithAuth(
      <AccessGate check={check}>
        <KeyGroup />
      </AccessGate>,
      { user: testUser },
    )
    expect(await screen.findByText(/the game’s own key is used and this one is not/)).toBeInTheDocument()
  })
})

describe('the request screen (M19)', () => {
  it('sends an optional note (length-capped) and then shows a lasting "Request sent"', async () => {
    const check = vi.fn<() => Promise<GetAccessResponse>>(async () => DENIED)
    gate(check)
    const note = (await screen.findByLabelText(/A note for the owner/)) as HTMLTextAreaElement
    expect(note).toHaveAttribute('maxlength', '300')
    const sent = { status: 'pending' as const, createdAtMs: Date.UTC(2026, 11, 9), decidedAtMs: null, retryAtMs: null }
    requestAccess.mockResolvedValueOnce({ admitted: false, request: sent })
    await userEvent.type(note, 'Ada from book club')
    await userEvent.click(screen.getByRole('button', { name: 'Request access' }))
    expect(requestAccess).toHaveBeenCalledWith('Ada from book club')
    expect(await screen.findByRole('heading', { name: 'Request sent' })).toBeInTheDocument()
    expect(screen.getByTestId('request-status')).toHaveTextContent(/Request sent — you’ll get in once it’s approved/)
    expect(screen.queryByRole('button', { name: 'Request access' })).not.toBeInTheDocument()
    // A reload asks the server, which still has it.
    check.mockResolvedValue({ ...DENIED, request: sent })
    await userEvent.click(screen.getByRole('button', { name: 'Check again' }))
    expect(await screen.findByText(/Not approved yet/)).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Request sent' })).toBeInTheDocument()
  })

  it('declined: says so, and offers a new request only after the cool-off', async () => {
    const declined = { status: 'declined' as const, createdAtMs: Date.UTC(2026, 11, 1), decidedAtMs: Date.UTC(2026, 11, 2), retryAtMs: Date.now() + 86_400_000 }
    gate(async () => ({ ...DENIED, request: declined }))
    expect(await screen.findByTestId('request-status')).toHaveTextContent(/Your request was declined\. You can ask again after/)
    expect(screen.queryByRole('button', { name: 'Request access' })).not.toBeInTheDocument()
  })

  it('declined long enough ago: may ask again; a full list says try again later', async () => {
    const declined = { status: 'declined' as const, createdAtMs: 1, decidedAtMs: 2, retryAtMs: Date.now() - 1000 }
    gate(async () => ({ ...DENIED, request: declined }))
    expect(await screen.findByText(/You can ask again\./)).toBeInTheDocument()
    requestAccess.mockRejectedValueOnce(Object.assign(new Error('Lots of people are asking to play right now. Try again later.'), { code: 'functions/resource-exhausted', details: { reason: 'requests_full' } }))
    await userEvent.click(screen.getByRole('button', { name: 'Request access' }))
    expect(await screen.findByTestId('request-problem')).toHaveTextContent(/Try again later/)
  })

  it('shows a note with markup as plain text, never as HTML', async () => {
    requestAccess.mockResolvedValueOnce({ admitted: false, request: { status: 'pending', createdAtMs: 1, decidedAtMs: null, retryAtMs: null } })
    gate(async () => DENIED)
    const note = await screen.findByLabelText(/A note for the owner/)
    await userEvent.type(note, '<b>bold</b>')
    expect(document.querySelector('form b')).toBeNull()
  })
})
