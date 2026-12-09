import type { AdminListAccessResponse, AdminPersonRow, AdminRequestRow, Funding } from '@adventure/shared'
import { useCallback, useEffect, useId, useState } from 'react'
import { adminDecideRequest, adminListAccess, adminRevokeAccess, adminSetFunding } from '../api'
import { useAccess } from '../access/accessContext'
import { AppHeader } from '../components/AppHeader'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { Spinner } from '../components/Spinner'
import { btn } from '../components/ui'
import { errorText } from '../lib/errors'

/** What switching someone to the owner's key costs, in plain words (README "Costs", limits.ts caps). */
const COST =
  'Everything they play from then on — story, pictures, voices and themes — is billed to your Gemini key, up to the per-player daily caps: at most about $5 a day, and roughly $3 for one long adventure.'

function when(ms: number): string {
  return new Date(ms).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
}
function day(ms: number): string {
  return new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
}
const who = (row: { name: string | null; email: string }) => row.name || row.email

type Confirm =
  | { kind: 'approve_owner'; row: AdminRequestRow }
  | { kind: 'decline'; row: AdminRequestRow }
  | { kind: 'to_owner'; person: AdminPersonRow }
  | { kind: 'revoke'; person: AdminPersonRow }

export interface AdminApi {
  list: typeof adminListAccess
  decide: typeof adminDecideRequest
  setFunding: typeof adminSetFunding
  revoke: typeof adminRevokeAccess
}
const DEFAULT_API: AdminApi = { list: adminListAccess, decide: adminDecideRequest, setFunding: adminSetFunding, revoke: adminRevokeAccess }

/**
 * M19: the admin page (`#/admin`, rendered only for the admin; every call it makes is re-checked
 * by the server). Mobile-first: pending requests (Approve with their own key — the default —,
 * Approve on my key, Decline) and everyone with access (who pays for them, with a switch; whether
 * they added a key, yes/no only; when they were approved; today's use; Revoke). The admin's own
 * entry and other admins are read-only here (`npm run allowlist` manages them). Names and notes
 * come from strangers: shown as plain text only (React escapes them; nothing is linked).
 */
export function AdminScreen({ api = DEFAULT_API }: { api?: AdminApi }) {
  const info = useAccess()
  const [data, setData] = useState<AdminListAccessResponse | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<Confirm | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const recheck = info?.recheck

  // Bumped to load the lists again (after every action, and on "Try again").
  const [version, setVersion] = useState(0)
  const load = useCallback(() => setVersion((v) => v + 1), [])
  useEffect(() => {
    let live = true
    api
      .list()
      .then((d) => {
        if (!live) return
        setData(d)
        setLoadError(null)
      })
      .catch((err: unknown) => live && setLoadError(errorText(err)))
    return () => {
      live = false
    }
  }, [api, version])

  async function act(id: string, run: () => Promise<unknown>, done: string) {
    setConfirm(null)
    setBusy(id)
    setProblem(null)
    setNotice(null)
    try {
      await run()
      setNotice(done)
    } catch (err) {
      setProblem(errorText(err))
    } finally {
      setBusy(null)
      load()
      // The user-menu badge counts waiting requests.
      recheck?.()
    }
  }

  const approve = (row: AdminRequestRow, funding: Funding) =>
    act(`req:${row.uid}`, () => api.decide(row.uid, funding === 'own' ? 'approve_own' : 'approve_owner'), `${who(row)} is approved${funding === 'own' ? ' to play on their own key' : ' on your key'}.`)
  const switchTo = (person: AdminPersonRow, funding: Funding) =>
    act(`fund:${person.email}`, () => api.setFunding(person.email, funding), `${who(person)} now plays on ${funding === 'own' ? 'their own key' : 'your key'}.`)

  return (
    <div className="flex min-h-dvh flex-col">
      <AppHeader
        left={
          <a href="#/" className="inline-flex min-h-11 items-center gap-1 font-semibold text-amber-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-300" data-testid="admin-back">
            <span aria-hidden="true">←</span> Saves
          </a>
        }
      />
      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 px-3 py-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:px-6" data-testid="admin-screen">
        <h1 className="px-1 text-2xl font-semibold tracking-tight">Who can play</h1>
        <p role="status" className="min-h-0 px-1 text-sm text-emerald-300 empty:hidden" data-testid="admin-notice">
          {notice ?? ''}
        </p>
        {problem && (
          <p role="alert" className="rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-200" data-testid="admin-problem">
            {problem}
          </p>
        )}
        {loadError && (
          <div role="alert" className="flex flex-col gap-3 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-3 text-red-200">
            <p>{loadError}</p>
            <button type="button" className={btn.secondary} onClick={load}>
              Try again
            </button>
          </div>
        )}
        {!data && !loadError && (
          <p className="flex items-center gap-2 px-1 text-slate-400" aria-busy="true">
            <Spinner /> Loading…
          </p>
        )}
        {data && (
          <>
            <section aria-labelledby="admin-requests" className="flex flex-col gap-3">
              <h2 id="admin-requests" className="px-1 text-lg font-semibold">
                Requests <span className="text-slate-400">({data.pendingCount})</span>
              </h2>
              {data.requests.length === 0 && <p className="px-1 text-slate-400">No one is waiting.</p>}
              <ul className="flex flex-col gap-3">
                {data.requests.map((row) => (
                  <li key={row.uid} className="flex flex-col gap-3 rounded-xl border border-slate-700 bg-slate-900 p-4" data-testid="admin-request">
                    <div className="flex flex-col gap-0.5">
                      <p className="break-words font-semibold text-slate-100" data-testid="admin-request-name">
                        {row.name ?? row.email}
                      </p>
                      {row.name && <p className="break-all text-sm text-slate-300">{row.email}</p>}
                      <p className="text-xs text-slate-500">Asked {when(row.createdAtMs)}</p>
                    </div>
                    {row.note ? (
                      <p className="whitespace-pre-wrap break-words rounded-lg bg-slate-800/60 px-3 py-2 text-slate-200" data-testid="admin-request-note">
                        {row.note}
                      </p>
                    ) : (
                      <p className="text-sm text-slate-500">No note.</p>
                    )}
                    <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
                      <button type="button" className={btn.primary} disabled={!!busy} onClick={() => void approve(row, 'own')}>
                        {busy === `req:${row.uid}` ? <Spinner /> : null}Approve — their own key
                      </button>
                      <button type="button" className={btn.secondary} disabled={!!busy} onClick={() => setConfirm({ kind: 'approve_owner', row })}>
                        Approve on my key
                      </button>
                      <button type="button" className={btn.ghost} disabled={!!busy} onClick={() => setConfirm({ kind: 'decline', row })}>
                        Decline
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
              {data.truncated.requests && <p className="px-1 text-sm text-amber-300">Showing the oldest {data.limits.requests}; answer some to see the rest.</p>}
            </section>

            <section aria-labelledby="admin-people" className="flex flex-col gap-3">
              <h2 id="admin-people" className="px-1 text-lg font-semibold">
                People with access <span className="text-slate-400">({data.people.length})</span>
              </h2>
              <p className="px-1 text-sm text-slate-400">
                <strong className="text-amber-300">{data.people.filter((p) => p.funding === 'owner').length}</strong> play on your key (you pay);{' '}
                {data.people.filter((p) => p.funding === 'own').length} on their own.
              </p>
              <ul className="flex flex-col gap-3">
                {data.people.map((person) => (
                  <Person
                    key={person.email}
                    person={person}
                    busy={busy}
                    onFunding={(funding) => (funding === 'owner' ? setConfirm({ kind: 'to_owner', person }) : void switchTo(person, 'own'))}
                    onRevoke={() => setConfirm({ kind: 'revoke', person })}
                  />
                ))}
              </ul>
              {data.truncated.people && <p className="px-1 text-sm text-amber-300">Showing the first {data.limits.people}. Use `npm run allowlist -- list` for everyone.</p>}
            </section>
          </>
        )}
      </main>

      {confirm?.kind === 'approve_owner' && (
        <ConfirmDialog
          title={`Let ${who(confirm.row)} play on your key?`}
          confirmLabel="Approve on my key"
          onCancel={() => setConfirm(null)}
          onConfirm={() => void approve(confirm.row, 'owner')}
        >
          <p>{COST}</p>
          <p className="mt-2 text-sm text-slate-400">You can switch them to their own key at any time.</p>
        </ConfirmDialog>
      )}
      {confirm?.kind === 'decline' && (
        <ConfirmDialog
          title={`Decline ${who(confirm.row)}?`}
          confirmLabel="Decline"
          onCancel={() => setConfirm(null)}
          onConfirm={() => void act(`req:${confirm.row.uid}`, () => api.decide(confirm.row.uid, 'decline'), `${who(confirm.row)} was declined.`)}
        >
          <p>They see that their request was declined and can ask again in a week.</p>
        </ConfirmDialog>
      )}
      {confirm?.kind === 'to_owner' && (
        <ConfirmDialog
          title={`Pay for ${who(confirm.person)}?`}
          confirmLabel="Yes, I’ll pay"
          onCancel={() => setConfirm(null)}
          onConfirm={() => void switchTo(confirm.person, 'owner')}
        >
          <p>{COST}</p>
          <p className="mt-2 text-sm text-slate-400">Their own key stays stored but unused; switch back at any time.</p>
        </ConfirmDialog>
      )}
      {confirm?.kind === 'revoke' && (
        <ConfirmDialog
          title={`Revoke ${who(confirm.person)}’s access?`}
          confirmLabel="Revoke"
          onCancel={() => setConfirm(null)}
          onConfirm={() =>
            void act(`revoke:${confirm.person.email}`, () => api.revoke(confirm.person.email), `${who(confirm.person)} can no longer play.`)
          }
        >
          <p>
            They can no longer play or open their adventures (the adventures are kept), and any Gemini key they stored is deleted. They see that their access was
            removed and can ask again in a week.
          </p>
        </ConfirmDialog>
      )}
    </div>
  )
}

function Person({
  person,
  busy,
  onFunding,
  onRevoke,
}: {
  person: AdminPersonRow
  busy: string | null
  onFunding: (funding: Funding) => void
  onRevoke: () => void
}) {
  const groupId = useId()
  const readOnly = person.self || person.admin
  const usage = person.usage
  return (
    <li className="flex flex-col gap-3 rounded-xl border border-slate-700 bg-slate-900 p-4" data-testid="admin-person" data-email={person.email}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-0.5">
          <p className="break-words font-semibold text-slate-100">{person.name ?? person.email}</p>
          {person.name && <p className="break-all text-sm text-slate-300">{person.email}</p>}
        </div>
        <div className="flex gap-1">
          {person.self && <span className="rounded-full bg-slate-700 px-2 py-0.5 text-xs text-slate-200">You</span>}
          {person.admin && <span className="rounded-full bg-slate-700 px-2 py-0.5 text-xs text-slate-200">Admin</span>}
        </div>
      </div>

      {readOnly ? (
        <p className="text-sm text-slate-300" data-testid="admin-funding">
          {person.funding === 'owner' ? 'Plays on my key (I pay)' : 'Plays on their own key'} · managed with <code>npm run allowlist</code>
        </p>
      ) : (
        <div role="radiogroup" aria-labelledby={groupId} className="flex flex-col gap-1.5">
          <span id={groupId} className="text-xs text-slate-400">
            Who pays for {person.name ?? person.email}
          </span>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {(['own', 'owner'] as const).map((funding) => {
              const on = person.funding === funding
              return (
                <button
                  key={funding}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  disabled={!!busy}
                  onClick={() => !on && onFunding(funding)}
                  className={`min-h-11 rounded-lg border px-3 py-2 text-left text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-300 disabled:opacity-60 ${
                    on ? (funding === 'owner' ? 'border-amber-400 bg-amber-500/15 text-amber-100' : 'border-emerald-400 bg-emerald-500/15 text-emerald-100') : 'border-slate-600 text-slate-300 hover:bg-slate-800'
                  }`}
                >
                  {busy === `fund:${person.email}` && !on ? <Spinner /> : null}
                  {funding === 'own' ? 'Plays on their own key' : 'Plays on my key (I pay)'}
                </button>
              )
            })}
          </div>
        </div>
      )}

      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
        <dt className="text-slate-400">Own key</dt>
        <dd className="text-slate-200" data-testid="admin-has-key">
          {person.hasKey ? 'Yes' : 'No'}
          {person.hasKey && person.funding === 'owner' ? ' (unused while you pay)' : ''}
          {!person.hasKey && person.funding === 'own' ? ' (they can’t play until they add one)' : ''}
        </dd>
        <dt className="text-slate-400">{person.approvedAtMs ? 'Approved' : 'Added'}</dt>
        <dd className="text-slate-200">{person.approvedAtMs ? day(person.approvedAtMs) : person.addedAtMs ? day(person.addedAtMs) : '—'}</dd>
        <dt className="text-slate-400">Today</dt>
        <dd className="text-slate-200" data-testid="admin-usage">
          {usage ? `${usage.turns} turns · ${usage.images} pictures · ${usage.voice} voice · ${usage.music} themes` : '—'}
        </dd>
        {person.note && (
          <>
            <dt className="text-slate-400">Note</dt>
            <dd className="whitespace-pre-wrap break-words text-slate-200">{person.note}</dd>
          </>
        )}
      </dl>

      {!readOnly && (
        <div>
          <button type="button" className={btn.secondary} disabled={!!busy} onClick={onRevoke}>
            Revoke access
          </button>
        </div>
      )}
    </li>
  )
}
