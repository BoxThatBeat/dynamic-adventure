import { format } from 'node:util'
import { DEBT, EMULATOR_PROJECT_ID, TRADER, protectedItems, type Adventure, type GetAccessResponse, type SetGeminiKeyResponse } from '@adventure/shared'
import { getStorage } from 'firebase-admin/storage'
import type { CollectionReference } from 'firebase-admin/firestore'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { setAllowlistLookup } from '../../src/access/allowlist'
import { DAILY_KEY_FAILURES } from '../../src/config/limits'
import { adminApp, db } from '../../src/firebase'
import { installDemoStoryteller } from '../../src/game/demoStoryteller'
import { TAGS } from '../../src/game/pipeline'
import { MockGemini, MockKeyView, setGeminiTransport, type Credential, type GeminiProvider } from '../../src/gemini'
import { defaultJobDeps } from '../../src/images/job'
import { assetBucketName } from '../../src/images/storage'
import * as exported from '../../src/index'
import { runThemeJob } from '../../src/music/job'
import { callableRequest } from '../request'
import { assetsWithStatus, drainAssets } from './media'

/**
 * M18 — bring your own Gemini key (M19: only for people the admin approved), end to end against the Firestore and Storage emulators with the
 * guest list ENFORCED (real Firestore allowlist lookup; these tests run outside the Functions
 * emulator). Every provider is built by a recording transport, so each model call is logged with
 * the exact key it was made with: the harness fails if any call made for a key player used
 * anything but that player's key (the owner key here is the placeholder from
 * vitest.integration.config.ts). The fake keys are recognisable and the mock's simulated errors
 * echo them, so the leak test can grep every document, file name and log line for them.
 */

const host = process.env.FIRESTORE_EMULATOR_HOST
if (!host) throw new Error('FIRESTORE_EMULATOR_HOST is not set: run `npm run test:integration` from the repo root.')

const OWNER_KEY = process.env.GEMINI_API_KEY!
/** Obviously fake keys (39 characters, "AIza…"); the markers steer the mock (gemini/mockKeys.ts). */
const KEYS = {
  dora: 'AIzaFAKE-byok-dora-NOTREAL-SECRET-0abcd',
  replaced: 'AIzaFAKE-byok-dora-NOTREAL-SECRET-1wxyz',
  both: 'AIzaFAKE-byok-both-NOTREAL-SECRET-2both',
  revoked: 'AIzaFAKE-byok-revoked-NOTREAL-SECR-3rev',
  freetier: 'AIzaFAKE-byok-freetier-NOTREAL-SEC-4ftr',
  overquota: 'AIzaFAKE-byok-overquota-NOTREAL-SE-5ovq',
  invalid: 'AIzaFAKE-byok-invalid-NOTREAL-SECR-6inv',
  netfail: 'AIzaFAKE-byok-netfail-NOTREAL-SECR-7net',
} as const
for (const k of Object.values(KEYS)) if (k.length !== 39) throw new Error(`fixture key has ${k.length} characters: ${k}`)

const mock = new MockGemini()

/** One recorded model call: which method, which tag, built for whom, with which key. */
interface Call {
  method: string
  tag: string | undefined
  payer: Credential['payer']
  apiKey: string
}
const calls: Call[] = []
/** A hook run before a call reaches the model (once set; the test clears it): to change things mid-call. */
let beforeCall: ((c: Call) => Promise<void>) | null = null

/** Wraps a provider so every call is recorded with the credential it was built for. */
function recording(inner: GeminiProvider, credential: Credential): GeminiProvider {
  const log = (method: string, tag?: string) => calls.push({ method, tag, payer: credential.payer, apiKey: credential.apiKey })
  const hooked = <T>(method: string, tag: string | undefined, run: () => Promise<T>): Promise<T> => {
    log(method, tag)
    const hook = beforeCall
    return hook ? hook(calls[calls.length - 1]!).then(run) : run()
  }
  return {
    kind: inner.kind,
    generateText: (r) => hooked('text', r.tag, () => inner.generateText(r)),
    generateImage: (r) => (log('image', r.tag), inner.generateImage(r)),
    editImage: (r) => (log('edit', r.tag), inner.editImage(r)),
    textToSpeech: (r) => (log('tts', r.tag), inner.textToSpeech(r)),
    generateMusic: (r) => (log('music', r.tag), inner.generateMusic(r)),
    listModels: (r) => (log('list'), inner.listModels(r)),
  }
}

const asUser = (uid: string) => (data: unknown) => callableRequest(data, uid)
const LISTED = 'listed-player'
const getAccess = (uid: string) => exported.getAccess.run(asUser(uid)({})) as Promise<GetAccessResponse>
const submit = (uid: string, key: string) => exported.setGeminiKey.run(asUser(uid)({ key })) as Promise<SetGeminiKeyResponse>
const adventure = async (id: string) => (await db().doc(`adventures/${id}`).get()).data()!
/** M19: the admin (an `admin: true` entry, as `npm run allowlist -- admin` writes it). */
const ADMIN = 'boss'
/** M19: the way in for someone new: they ask, the admin approves (own key unless said otherwise). */
async function approve(uid: string, decision: 'approve_own' | 'approve_owner' = 'approve_own'): Promise<void> {
  await exported.requestAccess.run(asUser(uid)({ note: 'please' }))
  await exported.adminDecideRequest.run(asUser(ADMIN)({ uid, decision }))
}
const setFunding = (uid: string, funding: 'own' | 'owner') => exported.adminSetFunding.run(asUser(ADMIN)({ email: `${uid}@example.com`, funding }))

async function clearFirestore(): Promise<void> {
  const res = await fetch(`http://${host}/emulator/v1/projects/${EMULATOR_PROJECT_ID}/databases/(default)/documents`, { method: 'DELETE' })
  if (!res.ok) throw new Error(`could not clear the Firestore emulator: ${res.status}`)
}

/** Every document (path + data) in the database, nested subcollections included. */
async function allDocs(): Promise<{ path: string; json: string }[]> {
  const out: { path: string; json: string }[] = []
  const walk = async (cols: CollectionReference[]) => {
    for (const col of cols) {
      for (const ref of await col.listDocuments()) {
        const snap = await ref.get()
        if (snap.exists) out.push({ path: ref.path, json: JSON.stringify(snap.data()) })
        await walk(await ref.listCollections())
      }
    }
  }
  await walk(await db().listCollections())
  return out
}

async function turn(uid: string, id: string, text: string) {
  return exported.takeTurn.run(asUser(uid)({ adventureId: id, text, orientation: 'portrait', expectedTurn: (await adventure(id)).turn }))
}

/** Pending themes of an adventure, run through the trigger's body with its default (resolving) deps. */
async function drainThemes(): Promise<number> {
  const pending = (await db().collectionGroup('themes').where('status', '==', 'pending').get()).docs.filter((d) => d.ref.parent.parent)
  for (const d of pending) await runThemeJob(d.ref.parent.parent!.id, d.id)
  return pending.length
}

/** Captured console output (every level) and stdout/stderr writes. */
const logs: string[] = []
beforeAll(() => {
  for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      logs.push(format(...args))
    })
  }
  setAllowlistLookup(null) // the real Firestore guest list (setup.ts installs an allow-all one)
  setGeminiTransport((credential) => recording(new MockKeyView(mock, credential.apiKey), credential))
})
afterAll(() => {
  setGeminiTransport(null)
  vi.restoreAllMocks()
})
beforeEach(async () => {
  await clearFirestore()
  installDemoStoryteller(mock.reset())
  calls.length = 0
  beforeCall = null
  await db().doc(`allowlist/${LISTED}@example.com`).set({ note: 'integration test player' })
  await db().doc(`allowlist/${ADMIN}@example.com`).set({ admin: true })
})

describe('submitting a key', () => {
  it('a stranger cannot add a key; once approved they are refused everywhere until they add one; the free list call checks it on their key only; then they play', async () => {
    const uid = 'dora'
    await expect(getAccess(uid)).resolves.toMatchObject({ allowed: false, reason: 'not_invited', via: null, key: null, level: 'none' })
    // M19: no approval, no key: refused before Google is asked or anything is written for them.
    await expect(submit(uid, KEYS.dora)).rejects.toMatchObject({ code: 'permission-denied', details: { reason: 'not_invited' } })
    expect(calls).toEqual([])
    expect((await db().doc(`byokAttempts/${uid}`).get()).exists).toBe(false)
    await approve(uid)
    await expect(getAccess(uid)).resolves.toMatchObject({ allowed: false, reason: 'key_needed', via: null, key: null, level: 'approved' })
    await expect(exported.getAllowances.run(asUser(uid)({}))).rejects.toMatchObject({ code: 'permission-denied', details: { reason: 'not_invited', denial: 'key_needed' } })

    const saved = await submit(uid, `  ${KEYS.dora}\n`)
    expect(saved).toMatchObject({ status: 'saved', key: { last4: 'abcd', status: 'valid', problem: null } })
    expect(calls).toEqual([{ method: 'list', tag: undefined, payer: 'player', apiKey: KEYS.dora }])
    expect(JSON.stringify(saved)).not.toContain(KEYS.dora.slice(0, -4))

    await expect(getAccess(uid)).resolves.toMatchObject({ allowed: true, reason: null, via: 'key', key: { last4: 'abcd' } })
    await expect(exported.getAllowances.run(asUser(uid)({}))).resolves.toMatchObject({ turns: { used: 0 } })
    // Stored encrypted, with nothing else secret next to it.
    const record = (await db().doc(`byokKeys/${uid}`).get()).data()!
    expect(Object.keys(record).sort()).toEqual(['addedAtMs', 'alg', 'ct', 'email', 'iv', 'keyId', 'last4', 'lastValidatedAtMs', 'problem', 'problemAtMs', 'status', 'statusAtMs', 'tag', 'v'])
    expect(record.email).toBe('dora@example.com')
    expect(JSON.stringify(record)).not.toContain(KEYS.dora.slice(0, 12))
  })

  it('format, invalid and network trouble are told apart; refused keys are capped per day; network trouble does not count', async () => {
    const uid = 'eve'
    await approve(uid)
    await expect(submit(uid, 'not a key')).resolves.toMatchObject({ status: 'rejected', problem: 'format' })
    await expect(submit(uid, KEYS.invalid)).resolves.toMatchObject({ status: 'rejected', problem: 'invalid', message: expect.stringMatching(/Google didn’t accept/) })
    await expect(submit(uid, KEYS.netfail)).resolves.toMatchObject({ status: 'rejected', problem: 'network' })
    expect((await db().doc(`byokAttempts/${uid}`).get()).get('failures')).toBe(2)
    for (let i = 2; i < DAILY_KEY_FAILURES; i++) await submit(uid, KEYS.invalid)
    const listsBefore = calls.filter((c) => c.method === 'list').length
    // Capped: even a good key is not looked at until tomorrow, and Google is not asked.
    await expect(submit(uid, KEYS.dora)).resolves.toMatchObject({ status: 'rejected', problem: 'attempts', resetsAtMs: expect.any(Number) })
    expect(calls.filter((c) => c.method === 'list').length).toBe(listsBefore)
    expect((await db().doc(`byokKeys/${uid}`).get()).exists).toBe(false)
    // Never a generation call during any of this; never the owner key.
    expect(calls.every((c) => c.method === 'list' && c.payer === 'player')).toBe(true)
    // Someone approved who never got in has no user document; only the attempts counter exists.
    expect((await db().doc(`users/${uid}`).get()).exists).toBe(false)
  })

  it('submissions are rate-limited (3 at once, then one every 20 s)', async () => {
    const saved = process.env.RATE_LIMITS
    delete process.env.RATE_LIMITS
    try {
      await approve('fast')
      for (let i = 0; i < 3; i++) await submit('fast', KEYS.netfail)
      await expect(submit('fast', KEYS.netfail)).rejects.toMatchObject({ code: 'resource-exhausted', details: { reason: 'rate_limited' } })
    } finally {
      process.env.RATE_LIMITS = saved
    }
  })

  it('removal deletes the record and locks the player out on the next call; their adventures stay stored', async () => {
    const uid = 'dora'
    await approve(uid)
    await submit(uid, KEYS.dora)
    const { adventureId } = await exported.createAdventure.run(asUser(uid)({ preset: 'fantasy', orientation: 'portrait' }))
    await expect(exported.removeGeminiKey.run(asUser(uid)({}))).resolves.toEqual({ ok: true, removed: true })
    expect((await db().doc(`byokKeys/${uid}`).get()).exists).toBe(false)
    await expect(getAccess(uid)).resolves.toMatchObject({ allowed: false, reason: 'key_needed', key: null })
    await expect(turn(uid, adventureId, 'look around')).rejects.toMatchObject({ code: 'permission-denied', details: { reason: 'not_invited', denial: 'key_needed' } })
    expect((await db().doc(`adventures/${adventureId}`).get()).exists).toBe(true)
    // A picture still pending for that adventure is not drawn on anyone's key.
    const before = calls.length
    await drainAssets(() => defaultJobDeps())
    expect(calls.slice(before).filter((c) => c.method === 'image' || c.method === 'edit')).toEqual([])
    const failed = await assetsWithStatus('failed')
    expect(failed.length).toBeGreaterThan(0)
    expect((await db().doc(`adventures/${adventureId}/assets/${failed[0]!.id}`).get()).get('problem')).toBe('invalid')
    // Removing again is harmless.
    await expect(exported.removeGeminiKey.run(asUser(uid)({}))).resolves.toEqual({ ok: true, removed: false })
  })
})

describe('only the player’s own key is ever used for their play', () => {
  it('a whole mock adventure — setup, turns, the owed-trader cast call, crafting, voice, pictures, a theme, the storybook — calls with their key only', async () => {
    const uid = 'dora'
    await approve(uid)
    await submit(uid, KEYS.dora)
    calls.length = 0
    const { adventureId: id } = await exported.createAdventure.run(asUser(uid)({ preset: 'fantasy', orientation: 'portrait' }))
    // Craft two hotbar items no quest needs (quest items are refused before any model call), before
    // any fight can start (no crafting in combat). A refusal by the model is still a model call.
    const start = await adventure(id)
    const guarded = protectedItems(start as Pick<Adventure, 'objectives'>)
    const free = (start.player.hotbar as ({ id: string } | null)[]).filter((it): it is { id: string } => !!it && !guarded.has(it.id))
    expect(free.length).toBeGreaterThanOrEqual(2)
    await exported.craftItems.run(asUser(uid)({ adventureId: id, itemIdA: free[0]!.id, itemIdB: free[1]!.id, orientation: 'portrait' }))
    await turn(uid, id, 'hello, is anyone there?')
    // Make the trader overdue so the next turn starts with the dedicated cast call (M17).
    await db().doc(`adventures/${id}`).update({ turn: TRADER.dueTurns[1]! + DEBT.graceTurns - 1 })
    await turn(uid, id, 'look around')
    // Talk to the merchant the cast call wrote: a merchant who is talked to gets a theme (M9).
    const merchant = (await db().collection(`adventures/${id}/characters`).where('role', '==', 'merchant').get()).docs[0]
    expect(merchant).toBeTruthy()
    await exported.takeTurn.run(
      asUser(uid)({ adventureId: id, text: 'What do you sell?', orientation: 'portrait', expectedTurn: (await adventure(id)).turn, via: { kind: 'reply', characterId: merchant!.id } }),
    )
    for (const text of ['onward', 'onward']) await turn(uid, id, text)
    await exported.updateSettings.run(asUser(uid)({ patch: { voice: { narration: true } } }))
    await exported.speakLine.run(asUser(uid)({ adventureId: id, n: 0, kind: 'narration' }))
    await drainAssets(() => defaultJobDeps())
    await drainThemes()
    await db().doc(`adventures/${id}`).update({ status: 'ended', ending: { outcome: 'victory', summary: 'Done.', turn: (await adventure(id)).turn } })
    await exported.getStorybook.run(asUser(uid)({ adventureId: id }))

    const tags = new Set(calls.filter((c) => c.method === 'text').map((c) => c.tag))
    for (const tag of [TAGS.setup, TAGS.orchestrate, TAGS.narrate, TAGS.castTrader, TAGS.craft, TAGS.storybook]) expect({ tag, seen: tags.has(tag) }).toEqual({ tag, seen: true })
    const methods = new Set(calls.map((c) => c.method))
    for (const m of ['text', 'image', 'tts', 'music']) expect({ m, seen: methods.has(m) }).toEqual({ m, seen: true })
    // THE assertion: every single call on Dora's key, none on the owner's.
    const strays = calls.filter((c) => c.apiKey !== KEYS.dora || c.payer !== 'player')
    expect(strays).toEqual([])
    expect(calls.length).toBeGreaterThan(10)
  })

  it('the harness does see the owner key: a guest-list player’s play is all on it', async () => {
    const { adventureId: id } = await exported.createAdventure.run(asUser(LISTED)({ preset: 'fantasy', orientation: 'portrait' }))
    await turn(LISTED, id, 'look around')
    await drainAssets(() => defaultJobDeps())
    expect(calls.length).toBeGreaterThan(2)
    expect(calls.filter((c) => c.apiKey !== OWNER_KEY || c.payer !== 'owner')).toEqual([])
  })

  it('someone on the guest list who also stored a key plays on the owner key; their key is not used', async () => {
    await submit(LISTED, KEYS.both)
    calls.length = 0
    await expect(getAccess(LISTED)).resolves.toMatchObject({ via: 'allowlist', key: { last4: 'both' } })
    const { adventureId: id } = await exported.createAdventure.run(asUser(LISTED)({ preset: 'fantasy', orientation: 'portrait' }))
    await drainAssets(() => defaultJobDeps())
    expect(calls.some((c) => c.apiKey === KEYS.both)).toBe(false)
    expect(calls.every((c) => c.apiKey === OWNER_KEY)).toBe(true)
    expect(id).toBeTruthy()
  })

  it('a replaced key is used from the next call on; nothing goes back to the old one', async () => {
    await approve('dora')
    await submit('dora', KEYS.dora)
    const { adventureId: id } = await exported.createAdventure.run(asUser('dora')({ preset: 'fantasy', orientation: 'portrait' }))
    await submit('dora', KEYS.replaced)
    calls.length = 0
    await turn('dora', id, 'look around')
    await drainAssets(() => defaultJobDeps())
    expect(calls.length).toBeGreaterThan(0)
    expect(calls.every((c) => c.apiKey === KEYS.replaced)).toBe(true)
  })
})

describe('M19: switching who pays (admin page) never puts an own-key player’s call on the owner key', () => {
  it('own key → owner key → own key: each call is paid by whoever funds them when it is made; a call on its way keeps its key; their stored key is kept', async () => {
    const uid = 'dora'
    await approve(uid)
    await submit(uid, KEYS.dora)
    const { adventureId: id } = await exported.createAdventure.run(asUser(uid)({ preset: 'fantasy', orientation: 'portrait' }))
    await drainAssets(() => defaultJobDeps())
    expect(calls.filter((c) => c.apiKey !== KEYS.dora)).toEqual([])

    // A turn on her key; the admin switches her to the owner's key while its first model call is
    // on its way. Every call of that turn (it got its provider before the switch) stays on her key.
    calls.length = 0
    beforeCall = async (c) => {
      if (c.tag !== TAGS.orchestrate) return
      beforeCall = null
      await setFunding(uid, 'owner')
    }
    await turn(uid, id, 'look around')
    expect(beforeCall).toBeNull()
    expect(calls.filter((c) => c.method === 'text').length).toBeGreaterThan(1)
    expect(calls.filter((c) => c.apiKey !== KEYS.dora || c.payer !== 'player')).toEqual([])
    await expect(getAccess(uid)).resolves.toMatchObject({ allowed: true, via: 'allowlist', level: 'owner', key: { last4: 'abcd' } })

    // Now on the owner's key: the next turn and the pictures drawn from now on (her key untouched).
    calls.length = 0
    await turn(uid, id, 'onward')
    await drainAssets(() => defaultJobDeps())
    expect(calls.length).toBeGreaterThan(0)
    expect(calls.filter((c) => c.apiKey !== OWNER_KEY || c.payer !== 'owner')).toEqual([])
    expect((await db().doc(`byokKeys/${uid}`).get()).get('status')).toBe('valid')

    // And back: her own key from the very next call, on this instance and its warm cache alike.
    await setFunding(uid, 'own')
    calls.length = 0
    await turn(uid, id, 'onward')
    await drainAssets(() => defaultJobDeps())
    await exported.speakLine.run(asUser(uid)({ adventureId: id, n: 0, kind: 'narration' })).catch(() => null)
    expect(calls.length).toBeGreaterThan(0)
    expect(calls.filter((c) => c.apiKey !== KEYS.dora || c.payer !== 'player')).toEqual([])
    await expect(getAccess(uid)).resolves.toMatchObject({ via: 'key', level: 'approved' })
  })

  it('an approved player switched to their own key without having one is asked for a key, and nothing is made on the owner key', async () => {
    const uid = 'nina'
    await approve(uid, 'approve_owner')
    const { adventureId: id } = await exported.createAdventure.run(asUser(uid)({ preset: 'fantasy', orientation: 'portrait' }))
    expect(calls.every((c) => c.apiKey === OWNER_KEY)).toBe(true)
    await setFunding(uid, 'own')
    calls.length = 0
    await expect(turn(uid, id, 'look around')).rejects.toMatchObject({ details: { reason: 'not_invited', denial: 'key_needed' } })
    await drainAssets(() => defaultJobDeps())
    expect(calls.filter((c) => c.method !== 'list')).toEqual([])
    await expect(getAccess(uid)).resolves.toMatchObject({ allowed: false, reason: 'key_needed', level: 'approved' })
  })
})

describe('when the player’s key fails during play', () => {
  it('a key deleted after it was added: the turn is refused as key_invalid, the key marked invalid, nothing retried on the owner key', async () => {
    const uid = 'rex'
    await approve(uid)
    await submit(uid, KEYS.revoked)
    await expect(exported.createAdventure.run(asUser(uid)({ preset: 'fantasy', orientation: 'portrait' }))).rejects.toMatchObject({
      code: 'permission-denied',
      details: { reason: 'not_invited', denial: 'key_invalid' },
    })
    expect(calls.filter((c) => c.method !== 'list').length).toBeGreaterThan(0)
    expect(calls.every((c) => c.apiKey === KEYS.revoked)).toBe(true)
    expect((await db().doc(`byokKeys/${uid}`).get()).get('status')).toBe('invalid')
    await expect(getAccess(uid)).resolves.toMatchObject({ allowed: false, reason: 'key_invalid', key: { status: 'invalid' } })
    // The daily action was given back.
    expect((await db().doc(`users/${uid}`).get()).get('quota.turns') ?? 0).toBe(0)
    // A new key lets them in again.
    await submit(uid, KEYS.dora)
    await expect(getAccess(uid)).resolves.toMatchObject({ allowed: true, via: 'key' })
  })

  it('a stored key that no longer decrypts (the encryption secret was changed) is marked invalid: the player is asked for a key again', async () => {
    const uid = 'tess'
    await approve(uid)
    await submit(uid, KEYS.dora)
    // Swap the ciphertext for another user's: the uid is the associated data, so it cannot be opened here.
    await approve('other')
    await submit('other', KEYS.replaced)
    const other = (await db().doc('byokKeys/other').get()).data()!
    await db().doc(`byokKeys/${uid}`).update({ iv: other.iv, ct: other.ct, tag: other.tag })
    calls.length = 0
    await expect(exported.createAdventure.run(asUser(uid)({ preset: 'fantasy', orientation: 'portrait' }))).rejects.toMatchObject({
      code: 'permission-denied',
      details: { reason: 'not_invited', denial: 'key_invalid' },
    })
    expect(calls).toEqual([])
    await expect(getAccess(uid)).resolves.toMatchObject({ allowed: false, reason: 'key_invalid' })
  })

  it('a free-tier key: the story plays; pictures fail with a free_tier problem (once asked, then skipped without calling Google)', async () => {
    const uid = 'fran'
    await approve(uid)
    await submit(uid, KEYS.freetier)
    const { adventureId: id } = await exported.createAdventure.run(asUser(uid)({ preset: 'fantasy', orientation: 'portrait' }))
    await turn(uid, id, 'look around')
    await drainAssets(() => defaultJobDeps())
    const failed = await assetsWithStatus('failed')
    expect(failed.length).toBeGreaterThan(1)
    for (const a of failed) expect((await db().doc(`adventures/${a.adventureId}/assets/${a.id}`).get()).get('problem')).toBe('free_tier')
    expect((await db().doc(`byokKeys/${uid}`).get()).data()).toMatchObject({ status: 'valid', problem: 'free_tier' })
    // Only the first picture asked Google; the rest were skipped (FREE_TIER_RECHECK_MS).
    expect(calls.filter((c) => c.method === 'image').length).toBe(1)
    await expect(getAccess(uid)).resolves.toMatchObject({ allowed: true, key: { problem: 'free_tier' } })
    expect(calls.every((c) => c.apiKey === KEYS.freetier)).toBe(true)
  })

  it('a spent quota: a friendly gemini_key / quota error, the turn refunded, the lock released', async () => {
    const uid = 'olga'
    await approve(uid)
    await submit(uid, KEYS.dora)
    const { adventureId: id } = await exported.createAdventure.run(asUser(uid)({ preset: 'fantasy', orientation: 'portrait' }))
    // Swap in an over-quota key without the check (as if the quota ran out later).
    await submit(uid, KEYS.overquota)
    const err = await turn(uid, id, 'look around').catch((e: unknown) => e)
    expect(err).toMatchObject({ code: 'resource-exhausted', details: { reason: 'gemini_key', problem: 'quota' } })
    expect(String((err as Error).message)).toMatch(/usage limit/)
    const adv = await adventure(id)
    expect(adv.lock).toBeNull()
    expect(JSON.stringify(adv.lastError)).not.toContain('AIza')
  })
})

describe('the key never leaks', () => {
  it('after play, failures and errors that echo the key: no document, file name, log line or response holds any of the keys', async () => {
    const responses: unknown[] = []
    const keep = async <T>(p: Promise<T>) => {
      const r = await p.catch((e: unknown) => ({ error: { message: (e as Error).message, details: (e as { details?: unknown }).details } }))
      responses.push(r)
      return r
    }
    // A normal key player, a free-tier one, a revoked one, an invalid and a network-failing submission.
    for (const uid of ['dora', 'fran', 'rex', 'eve', 'olga']) await approve(uid)
    await keep(submit('dora', KEYS.dora))
    const created = (await keep(exported.createAdventure.run(asUser('dora')({ preset: 'fantasy', orientation: 'portrait' })))) as { adventureId: string }
    await keep(turn('dora', created.adventureId, 'hello, is anyone there?'))
    await keep(submit('fran', KEYS.freetier))
    const fran = (await keep(exported.createAdventure.run(asUser('fran')({ preset: 'fantasy', orientation: 'portrait' })))) as { adventureId: string }
    await keep(turn('fran', fran.adventureId, 'look around'))
    await keep(submit('rex', KEYS.revoked))
    await keep(exported.createAdventure.run(asUser('rex')({ preset: 'fantasy', orientation: 'portrait' })))
    await keep(submit('eve', KEYS.invalid))
    await keep(submit('eve', KEYS.netfail))
    await keep(submit('olga', KEYS.overquota))
    await keep(getAccess('dora'))
    await keep(getAccess('rex'))
    await drainAssets(() => defaultJobDeps())
    await drainThemes()
    expect(logs.length).toBeGreaterThan(0)

    // Fragments: the whole key, the key without its last 4, and every 12-character window.
    const needles = Object.values(KEYS).flatMap((k) => [k, k.slice(0, -4), ...Array.from({ length: k.length - 11 }, (_, i) => k.slice(i, i + 12))])
    const docs = await allDocs()
    const [files] = await getStorage(adminApp()).bucket(assetBucketName()).getFiles({ prefix: 'media/' }).catch(() => [[] as { name: string; metadata: unknown }[]])
    const haystacks = [
      ...docs.map((d) => ({ where: d.path, text: `${d.path} ${d.json}` })),
      ...files.map((f) => ({ where: `storage:${f.name}`, text: `${f.name} ${JSON.stringify(f.metadata)}` })),
      ...logs.map((l, i) => ({ where: `log ${i}`, text: l })),
      ...responses.map((r, i) => ({ where: `response ${i}`, text: JSON.stringify(r) })),
    ]
    const hits = haystacks.flatMap((h) => needles.filter((n) => h.text.includes(n)).map((n) => `${h.where}: …${n.slice(-8)}`))
    expect(hits).toEqual([])
    // Sanity: the search would have found them (the mock's raw errors do contain the keys).
    await expect(new MockKeyView(new MockGemini(), KEYS.revoked).generateText({ messages: [] })).rejects.toThrow(KEYS.revoked)
    expect(docs.some((d) => d.path.startsWith('byokKeys/'))).toBe(true)
    expect(haystacks.length).toBeGreaterThan(20)
  })
})
