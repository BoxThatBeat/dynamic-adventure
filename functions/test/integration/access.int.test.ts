import { EMULATOR_PROJECT_ID, type AdminListAccessResponse, type GetAccessResponse, type RequestAccessResponse } from '@adventure/shared'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { ALLOWLIST_CACHE_TTL_MS, clearAllowlistCache, setAllowlistLookup } from '../../src/access/allowlist'
import { ACCESS_REQUEST_COOLOFF_MS, DAILY_ACCESS_REQUESTS, MAX_PENDING_ACCESS_REQUESTS } from '../../src/config/limits'
import { db } from '../../src/firebase'
import { MockGemini, MockKeyView, setGeminiTransport, type Credential } from '../../src/gemini'
import { installDemoStoryteller } from '../../src/game/demoStoryteller'
import * as exported from '../../src/index'
import { callableRequest } from '../request'

/**
 * M19 — access requests and the admin page, end to end against the Firestore emulator with
 * access ENFORCED (the real Firestore lookup; these tests run outside the Functions emulator).
 * Request → approve → add a key → play on their own key; decline and the cool-off; the request
 * caps; revoke (locked out, key deleted, adventures kept); the funding switch; the admin's own
 * entry and other admins are out of the page's reach; non-admins are refused by every admin
 * callable. Model calls are recorded with the key they were made with.
 */

const host = process.env.FIRESTORE_EMULATOR_HOST
if (!host) throw new Error('FIRESTORE_EMULATOR_HOST is not set: run `npm run test:integration` from the repo root.')

const OWNER_KEY = process.env.GEMINI_API_KEY!
const KEY = 'AIzaFAKE-access-ada-NOTREAL-SECRET-0ada'
const ADMIN = 'boss'
const mock = new MockGemini()
const built: { payer: Credential['payer']; apiKey: string; method: string }[] = []

const as = (uid: string, token: Record<string, unknown> = {}) => (data: unknown) => callableRequest(data, uid, token)
const getAccess = (uid: string) => exported.getAccess.run(as(uid)({})) as Promise<GetAccessResponse>
const ask = (uid: string, note?: string, token: Record<string, unknown> = {}) =>
  exported.requestAccess.run(as(uid, token)(note === undefined ? {} : { note })) as Promise<RequestAccessResponse>
const list = (uid = ADMIN) => exported.adminListAccess.run(as(uid)({})) as Promise<AdminListAccessResponse>
const decide = (uid: string, decision: 'approve_own' | 'approve_owner' | 'decline', by = ADMIN) => exported.adminDecideRequest.run(as(by)({ uid, decision }))
const setFunding = (email: string, funding: 'own' | 'owner', by = ADMIN) => exported.adminSetFunding.run(as(by)({ email, funding }))
const revoke = (email: string, by = ADMIN) => exported.adminRevokeAccess.run(as(by)({ email }))
const doc = async (path: string) => (await db().doc(path).get()).data()

async function clearFirestore(): Promise<void> {
  const res = await fetch(`http://${host}/emulator/v1/projects/${EMULATOR_PROJECT_ID}/databases/(default)/documents`, { method: 'DELETE' })
  if (!res.ok) throw new Error(`could not clear the Firestore emulator: ${res.status}`)
}

beforeAll(() => {
  setAllowlistLookup(null) // the real Firestore lookup (setup.ts installs an allow-all one)
  setGeminiTransport((credential) => {
    const inner = new MockKeyView(mock, credential.apiKey)
    const rec = (method: string) => built.push({ payer: credential.payer, apiKey: credential.apiKey, method })
    return {
      kind: inner.kind,
      generateText: (r) => (rec('text'), inner.generateText(r)),
      generateImage: (r) => (rec('image'), inner.generateImage(r)),
      editImage: (r) => (rec('edit'), inner.editImage(r)),
      textToSpeech: (r) => (rec('tts'), inner.textToSpeech(r)),
      generateMusic: (r) => (rec('music'), inner.generateMusic(r)),
      listModels: (r) => (rec('list'), inner.listModels(r)),
    }
  })
})
afterAll(() => setGeminiTransport(null))
beforeEach(async () => {
  await clearFirestore()
  clearAllowlistCache()
  installDemoStoryteller(mock.reset())
  built.length = 0
  await db().doc(`allowlist/${ADMIN}@example.com`).set({ admin: true, addedAtMs: 1 })
})
afterEach(() => vi.useRealTimers())

describe('requesting access', () => {
  it('a stranger sends one request with a cleaned note; it survives (getAccess reports it); asking again changes nothing', async () => {
    await expect(getAccess('ada')).resolves.toMatchObject({ allowed: false, reason: 'not_invited', level: 'none', request: null })
    const sent = await ask('ada', '  Hi!\u0000 I\u202Em <b>Ada</b>\n\n\n\nfrom book club https://example.com  ', { name: 'Ada\u200B Lovelace' })
    expect(sent).toMatchObject({ admitted: false, request: { status: 'pending', decidedAtMs: null, retryAtMs: null } })
    expect(await doc('accessRequests/ada')).toMatchObject({
      uid: 'ada',
      email: 'ada@example.com',
      name: 'Ada Lovelace',
      note: 'Hi! Im <b>Ada</b>\n\nfrom book club https://example.com',
      status: 'pending',
    })
    await expect(getAccess('ada')).resolves.toMatchObject({ allowed: false, level: 'none', request: { status: 'pending' } })
    const again = await ask('ada', 'second note')
    expect(again.request?.createdAtMs).toBe(sent.request!.createdAtMs)
    expect((await doc('accessRequests/ada'))!.note).toBe('Hi! Im <b>Ada</b>\n\nfrom book club https://example.com')
    expect(await doc('accessMeta/requests')).toMatchObject({ createdToday: 1, pending: 1 })
    // Still nothing else reachable, and no model call at all.
    await expect(exported.getAllowances.run(as('ada')({}))).rejects.toMatchObject({ details: { reason: 'not_invited' } })
    expect(built).toEqual([])
  })

  it('needs a verified Google sign-in; someone already let in is told so and nothing is stored', async () => {
    await expect(ask('eve', '', { email_verified: false })).rejects.toMatchObject({ code: 'permission-denied', details: { denial: 'email_unverified' } })
    await expect(exported.requestAccess.run(callableRequest({}))).rejects.toMatchObject({ code: 'unauthenticated' })
    await db().doc('allowlist/pal@example.com').set({})
    await expect(ask('pal', 'hello')).resolves.toEqual({ admitted: true, request: null })
    expect(await doc('accessRequests/pal')).toBeUndefined()
    expect(await doc('accessRequests/eve')).toBeUndefined()
    await expect(exported.requestAccess.run(as('ada')({ note: 'x'.repeat(2001) }))).rejects.toMatchObject({ code: 'invalid-argument' })
  })

  it('caps: DAILY_ACCESS_REQUESTS new requests a day from everyone; MAX_PENDING_ACCESS_REQUESTS waiting; beyond, "try again later" and nothing stored', async () => {
    for (let i = 0; i < DAILY_ACCESS_REQUESTS; i++) await ask(`u${i}`)
    const err = await ask('late', 'me too').catch((e: unknown) => e)
    expect(err).toMatchObject({ code: 'resource-exhausted', details: { reason: 'requests_full' } })
    expect((err as Error).message).toMatch(/Try again later/)
    expect(await doc('accessRequests/late')).toBeUndefined()
    // A new day: the daily count starts again, but the waiting list is the other cap.
    await db().doc('accessMeta/requests').set({ day: '2000-01-01', createdToday: 99, pending: MAX_PENDING_ACCESS_REQUESTS })
    await expect(ask('late')).rejects.toMatchObject({ details: { reason: 'requests_full' } })
    await db().doc('accessMeta/requests').set({ day: '2000-01-01', createdToday: 99, pending: MAX_PENDING_ACCESS_REQUESTS - 1 })
    await expect(ask('late')).resolves.toMatchObject({ request: { status: 'pending' } })
    expect(await doc('accessMeta/requests')).toMatchObject({ createdToday: 1, pending: MAX_PENDING_ACCESS_REQUESTS })
  })

  it('declined: the sender sees it; a new request only after the cool-off', async () => {
    await ask('dan', 'pretty please')
    await expect(decide('dan', 'decline')).resolves.toEqual({ ok: true, outcome: 'declined' })
    const access = await getAccess('dan')
    expect(access).toMatchObject({ allowed: false, request: { status: 'declined', decidedAtMs: expect.any(Number) } })
    expect(access.request!.retryAtMs).toBe(access.request!.decidedAtMs! + ACCESS_REQUEST_COOLOFF_MS)
    await expect(ask('dan', 'again')).resolves.toMatchObject({ request: { status: 'declined' } })
    expect((await doc('accessRequests/dan'))!.status).toBe('declined')
    expect(await doc('accessMeta/requests')).toMatchObject({ pending: 0 })
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + ACCESS_REQUEST_COOLOFF_MS + 1000)
    await expect(ask('dan', 'it has been a week')).resolves.toMatchObject({ request: { status: 'pending' } })
    expect((await doc('accessRequests/dan'))!.note).toBe('it has been a week')
    await expect(decide('dan', 'decline')).resolves.toMatchObject({ outcome: 'declined' })
    await expect(decide('dan', 'approve_own')).rejects.toMatchObject({ code: 'failed-precondition' })
  })
})

describe('approve → add a key → play on their own key; revoke', () => {
  it('approved for their own key: the key screen, then play with every model call on their key; revoke locks them out, deletes the key, keeps the adventure', async () => {
    await ask('ada', 'hello')
    await expect(decide('ada', 'approve_own')).resolves.toEqual({ ok: true, outcome: 'approved' })
    expect(await doc('allowlist/ada@example.com')).toMatchObject({ funding: 'own', uid: 'ada', approvedBy: `${ADMIN}@example.com`, approvedAtMs: expect.any(Number) })
    expect(await doc('accessRequests/ada')).toMatchObject({ status: 'approved', decidedBy: `${ADMIN}@example.com` })
    await expect(getAccess('ada')).resolves.toMatchObject({ allowed: false, reason: 'key_needed', level: 'approved', request: null })

    await expect(exported.setGeminiKey.run(as('ada')({ key: KEY }))).resolves.toMatchObject({ status: 'saved', key: { last4: '0ada' } })
    await expect(getAccess('ada')).resolves.toMatchObject({ allowed: true, via: 'key', level: 'approved' })
    built.length = 0
    const { adventureId } = (await exported.createAdventure.run(as('ada')({ preset: 'fantasy', orientation: 'portrait' }))) as { adventureId: string }
    expect(built.length).toBeGreaterThan(0)
    expect(built.filter((b) => b.apiKey !== KEY || b.payer !== 'player')).toEqual([])

    // The admin page: yes/no for the key, today's usage, own key; nothing of the key itself.
    const page = await list()
    const ada = page.people.find((p) => p.email === 'ada@example.com')!
    expect(ada).toEqual({
      email: 'ada@example.com',
      name: null,
      funding: 'own',
      admin: false,
      self: false,
      bound: true,
      hasKey: true,
      approvedAtMs: expect.any(Number),
      addedAtMs: expect.any(Number),
      note: null,
      usage: { turns: 1, images: expect.any(Number), voice: 0, music: 0 },
    })
    expect(JSON.stringify(page)).not.toMatch(/0ada|AIza|"ct"|"iv"/)
    expect(page.people.find((p) => p.email === `${ADMIN}@example.com`)).toMatchObject({ admin: true, self: true, bound: false, hasKey: false, funding: 'owner' })

    // Revoke: one transaction. Locked out at once on this instance (and its cache), key gone, adventure kept.
    await expect(revoke('ada@example.com')).resolves.toEqual({ ok: true, keyDeleted: true })
    expect(await doc('allowlist/ada@example.com')).toBeUndefined()
    expect(await doc('byokKeys/ada')).toBeUndefined()
    expect(await doc(`adventures/${adventureId}`)).toBeTruthy()
    const after = await getAccess('ada')
    expect(after).toMatchObject({ allowed: false, reason: 'not_invited', level: 'none', key: null, request: { status: 'revoked' } })
    expect(after.request!.retryAtMs).toBeGreaterThan(Date.now())
    await expect(exported.renameAdventure.run(as('ada')({ adventureId, title: 'Mine' }))).rejects.toMatchObject({ details: { reason: 'not_invited' } })
    await expect(exported.setGeminiKey.run(as('ada')({ key: KEY }))).rejects.toMatchObject({ details: { reason: 'not_invited' } })
    // Asking again waits out the cool-off like a decline.
    await expect(ask('ada')).resolves.toMatchObject({ request: { status: 'revoked' } })
  })

  it('a revoke on another warm instance takes effect for callables within the access cache window, and for model calls at once', async () => {
    await db().doc('allowlist/cal@example.com').set({})
    vi.useFakeTimers({ toFake: ['Date'] })
    const { adventureId } = (await exported.createAdventure.run(as('cal')({ preset: 'fantasy', orientation: 'portrait' }))) as { adventureId: string }
    // Deleted behind this instance's back (as another instance's revoke would): its cache still says yes…
    await db().doc('allowlist/cal@example.com').delete()
    await expect(exported.renameAdventure.run(as('cal')({ adventureId, title: 'Still cached' }))).resolves.toEqual({ ok: true })
    // …but who pays is read fresh: no model call is made for them any more.
    built.length = 0
    await expect(
      exported.takeTurn.run(as('cal')({ adventureId, text: 'look', orientation: 'portrait', expectedTurn: (await doc(`adventures/${adventureId}`))!.turn })),
    ).rejects.toMatchObject({ code: 'permission-denied', details: { reason: 'not_invited' } })
    expect(built).toEqual([])
    vi.setSystemTime(Date.now() + ALLOWLIST_CACHE_TTL_MS + 1)
    await expect(exported.renameAdventure.run(as('cal')({ adventureId, title: 'Gone' }))).rejects.toMatchObject({ details: { reason: 'not_invited' } })
  })

  it('approved on the owner’s key: plays on it at once, no key needed', async () => {
    await ask('olly')
    await decide('olly', 'approve_owner')
    expect(await doc('allowlist/olly@example.com')).toMatchObject({ funding: 'owner', uid: 'olly' })
    await expect(getAccess('olly')).resolves.toMatchObject({ allowed: true, via: 'allowlist', level: 'owner' })
    built.length = 0
    await exported.createAdventure.run(as('olly')({ preset: 'fantasy', orientation: 'portrait' }))
    expect(built.length).toBeGreaterThan(0)
    expect(built.every((b) => b.apiKey === OWNER_KEY && b.payer === 'owner')).toBe(true)
  })

  it('an approval is tied to the account that asked: an address that changed hands gets nothing, and approving it twice is refused', async () => {
    await ask('first')
    await decide('first', 'approve_own')
    // Another account now signs in with first@example.com (the address was given to someone else).
    const intruder = as('intruder', { email: 'first@example.com' })
    await expect(exported.getAccess.run(intruder({}))).resolves.toMatchObject({ allowed: false, level: 'none', reason: 'not_invited' })
    await expect(exported.setGeminiKey.run(intruder({ key: KEY }))).rejects.toMatchObject({ details: { reason: 'not_invited' } })
    await exported.requestAccess.run(intruder({ note: 'me' }))
    await expect(decide('intruder', 'approve_owner')).rejects.toMatchObject({ code: 'failed-precondition', message: expect.stringMatching(/Revoke that access first/) })
    expect(await doc('allowlist/first@example.com')).toMatchObject({ funding: 'own', uid: 'first' })
  })

  it('a request from an address that already has an entry leaves the entry as it is', async () => {
    await ask('sam')
    await db().doc('allowlist/sam@example.com').set({ note: 'added with the script' })
    await expect(decide('sam', 'approve_own')).resolves.toMatchObject({ outcome: 'already_member' })
    expect(await doc('allowlist/sam@example.com')).toEqual({ note: 'added with the script' })
  })
})

describe('the admin page’s limits', () => {
  it('every admin callable refuses non-admins (owner-funded, approved, strangers) and writes nothing', async () => {
    await db().doc('allowlist/pal@example.com').set({})
    await db().doc('allowlist/appr@example.com').set({ funding: 'own', uid: 'appr' })
    await ask('ada')
    const before = JSON.stringify([await doc('allowlist/pal@example.com'), await doc('accessRequests/ada'), await doc('accessMeta/requests')])
    for (const who of ['pal', 'appr', 'stranger']) {
      await expect(list(who)).rejects.toMatchObject({ code: 'permission-denied', details: { reason: 'not_admin' } })
      await expect(decide('ada', 'approve_owner', who)).rejects.toMatchObject({ details: { reason: 'not_admin' } })
      await expect(setFunding('pal@example.com', 'own', who)).rejects.toMatchObject({ details: { reason: 'not_admin' } })
      await expect(revoke('pal@example.com', who)).rejects.toMatchObject({ details: { reason: 'not_admin' } })
    }
    expect(JSON.stringify([await doc('allowlist/pal@example.com'), await doc('accessRequests/ada'), await doc('accessMeta/requests')])).toBe(before)
    // getAccess tells nobody but the admin how many are waiting.
    await expect(getAccess('pal')).resolves.toMatchObject({ admin: false, pendingRequests: null })
    await expect(getAccess(ADMIN)).resolves.toMatchObject({ admin: true, pendingRequests: 1, level: 'owner' })
  })

  it('un-admin (by the script) takes effect on the next admin call: the flag is read every time', async () => {
    await expect(list()).resolves.toMatchObject({ pendingCount: 0 })
    await db().doc(`allowlist/${ADMIN}@example.com`).update({ admin: false })
    await expect(list()).rejects.toMatchObject({ details: { reason: 'not_admin' } })
  })

  it('the admin cannot change or revoke their own entry, nor another admin’s; nothing can set the admin flag', async () => {
    await db().doc('allowlist/other-admin@example.com').set({ admin: true })
    await expect(revoke(`${ADMIN}@example.com`)).rejects.toMatchObject({ code: 'failed-precondition' })
    await expect(revoke('Boss@Example.com')).rejects.toMatchObject({ code: 'failed-precondition' })
    await expect(setFunding(`${ADMIN}@example.com`, 'own')).rejects.toMatchObject({ code: 'failed-precondition' })
    await expect(revoke('other-admin@example.com')).rejects.toMatchObject({ code: 'failed-precondition', message: expect.stringMatching(/npm run allowlist/) })
    await expect(setFunding('other-admin@example.com', 'own')).rejects.toMatchObject({ code: 'failed-precondition' })
    await expect(exported.adminSetFunding.run(as(ADMIN)({ email: 'pal@example.com', funding: 'owner', admin: true }))).rejects.toMatchObject({ code: 'invalid-argument' })
    await expect(exported.adminDecideRequest.run(as(ADMIN)({ uid: 'x', decision: 'approve_own', admin: true }))).rejects.toMatchObject({ code: 'invalid-argument' })
    await ask('ada')
    await decide('ada', 'approve_owner')
    await setFunding('ada@example.com', 'own')
    await setFunding('ada@example.com', 'owner')
    expect((await doc('allowlist/ada@example.com'))!.admin).toBeUndefined()
    expect(await doc(`allowlist/${ADMIN}@example.com`)).toEqual({ admin: true, addedAtMs: 1 })
  })

  it('the funding switch is one field of one document; switching an unknown address is refused', async () => {
    await db().doc('allowlist/friend@example.com').set({ note: 'from the script', addedAtMs: 5 })
    await setFunding('Friend@Example.com', 'own')
    expect(await doc('allowlist/friend@example.com')).toEqual({
      note: 'from the script',
      addedAtMs: 5,
      funding: 'own',
      fundingChangedAtMs: expect.any(Number),
      fundingChangedBy: `${ADMIN}@example.com`,
    })
    await expect(getAccess('friend')).resolves.toMatchObject({ allowed: false, reason: 'key_needed', level: 'approved' })
    await setFunding('friend@example.com', 'owner')
    await expect(getAccess('friend')).resolves.toMatchObject({ allowed: true, via: 'allowlist', level: 'owner' })
    await expect(setFunding('nobody@example.com', 'owner')).rejects.toMatchObject({ code: 'not-found' })
    await expect(revoke('nobody@example.com')).rejects.toMatchObject({ code: 'not-found' })
  })

  it('a friend added with the script (no uid) and moved to their own key: their key is found and deleted on revoke', async () => {
    await db().doc('allowlist/friend@example.com').set({})
    await setFunding('friend@example.com', 'own')
    await exported.setGeminiKey.run(as('friend')({ key: KEY }))
    expect(await doc('allowlist/friend@example.com')).not.toHaveProperty('uid')
    const page = await list()
    expect(page.people.find((p) => p.email === 'friend@example.com')).toMatchObject({ bound: false, hasKey: true, funding: 'own', usage: { turns: 0 } })
    await expect(revoke('friend@example.com')).resolves.toEqual({ ok: true, keyDeleted: true })
    expect(await doc('byokKeys/friend')).toBeUndefined()
  })

  it('lists pending requests oldest first and heals a drifted waiting count', async () => {
    await ask('a1', 'first')
    await ask('a2', 'second')
    await db().doc('accessMeta/requests').set({ pending: 9 }, { merge: true })
    const page = await list()
    expect(page.requests.map((r) => [r.uid, r.note])).toEqual([
      ['a1', 'first'],
      ['a2', 'second'],
    ])
    expect(page.pendingCount).toBe(2)
    expect(page.truncated).toEqual({ requests: false, people: false })
    expect(await doc('accessMeta/requests')).toMatchObject({ pending: 2 })
  })
})
