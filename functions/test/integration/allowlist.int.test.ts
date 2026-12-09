import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { CALLABLES, EMULATOR_PROJECT_ID } from '@adventure/shared'
import type { CollectionReference } from 'firebase-admin/firestore'
import type { CallableRequest } from 'firebase-functions/v2/https'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { ALLOWLIST_CACHE_TTL_MS, clearAllowlistCache, setAllowlistLookup } from '../../src/access/allowlist'
import { db } from '../../src/firebase'
import { demoSetup } from '../../src/game/demoStoryteller'
import { MockGemini, setGeminiProvider } from '../../src/gemini'
import * as exported from '../../src/index'
import { callableRequest } from '../request'

/**
 * The guest list end to end, with enforcement ON (these tests run outside the Functions emulator,
 * so `allowlistMode` is 'enforce', and the real Firestore lookup is used): strangers are refused
 * by every callable without leaving a trace; listed players play; removal blocks; and the
 * `npm run allowlist` script manages the list in the emulator.
 */

const host = process.env.FIRESTORE_EMULATOR_HOST
if (!host) throw new Error('FIRESTORE_EMULATOR_HOST is not set: run `npm run test:integration` from the repo root.')

const mock = new MockGemini()
const PLAYER = 'player@example.com'
const UNGUARDED = new Set<string>([CALLABLES.ping, CALLABLES.getAccess, CALLABLES.setGeminiKey, CALLABLES.removeGeminiKey])

type Callable = { run: (req: CallableRequest) => Promise<unknown>; __endpoint?: { callableTrigger?: unknown } }
const guarded = Object.entries(exported as Record<string, unknown>).filter(
  (e): e is [string, Callable] => typeof e[1] === 'function' && !!(e[1] as unknown as Callable).__endpoint?.callableTrigger && !UNGUARDED.has(e[0]),
)

/** Plausible requests (the guard answers before input validation anyway). */
const VALID_INPUT: Record<string, unknown> = {
  createAdventure: { preset: 'fantasy', orientation: 'portrait' },
  takeTurn: { adventureId: 'adv1', text: 'look around', orientation: 'portrait', expectedTurn: 0 },
  playerAction: { adventureId: 'adv1', action: { kind: 'rest' }, orientation: 'portrait' },
  renameAdventure: { adventureId: 'adv1', title: 'Mine now' },
  deleteAdventure: { adventureId: 'adv1' },
  ensureOrientation: { adventureId: 'adv1', orientation: 'landscape' },
  retryAsset: { assetId: 'aaaaaaaaaaaaaaaaaaaa' },
  craftItems: { adventureId: 'adv1', itemIdA: 'rope', itemIdB: 'hook', orientation: 'portrait' },
  speakLine: { adventureId: 'adv1', n: 0, kind: 'narration' },
  updateSettings: { patch: { voice: { characters: false } } },
  getAllowances: {},
  getStorybook: { adventureId: 'adv1' },
}

const getAccess = exported.getAccess
const asStranger = (data: unknown) => callableRequest(data, 'stranger-uid', { email: 'Stranger@Example.com' })
const asPlayer = (data: unknown) => callableRequest(data, 'player-uid', { email: 'Player@Example.COM' })

async function clearFirestore(): Promise<void> {
  const res = await fetch(`http://${host}/emulator/v1/projects/${EMULATOR_PROJECT_ID}/databases/(default)/documents`, { method: 'DELETE' })
  if (!res.ok) throw new Error(`could not clear the Firestore emulator: ${res.status}`)
}

/** Every document path in the database (collections and nested subcollections). */
async function allPaths(): Promise<string[]> {
  const out: string[] = []
  const walk = async (cols: CollectionReference[]) => {
    for (const col of cols) {
      for (const ref of await col.listDocuments()) {
        if ((await ref.get()).exists) out.push(ref.path)
        await walk(await ref.listCollections())
      }
    }
  }
  await walk(await db().listCollections())
  return out.sort()
}

beforeAll(() => {
  setAllowlistLookup(null) // the real Firestore lookup (setup.ts installs an allow-all one)
  setGeminiProvider(mock)
})
afterAll(() => setGeminiProvider(null))

beforeEach(async () => {
  await clearFirestore()
  clearAllowlistCache()
  mock.reset()
  await db().doc(`allowlist/${PLAYER}`).set({ note: 'integration test player' })
})
afterEach(() => {
  vi.useRealTimers()
})

describe('guest list, enforced', () => {
  it('has a guarded callable for every name the client knows, except ping and getAccess', () => {
    expect(guarded.map(([n]) => n).sort()).toEqual(Object.keys(VALID_INPUT).sort())
  })

  it('refuses a stranger on every callable and writes nothing anywhere (no user doc, no rate bucket, no quota)', async () => {
    const before = await allPaths()
    expect(before).toEqual([`allowlist/${PLAYER}`])
    for (const [name, fn] of guarded) {
      const err = await fn.run(asStranger(VALID_INPUT[name])).then(() => null, (e: unknown) => e)
      expect({ name, err }).toMatchObject({ name, err: { code: 'permission-denied', details: { reason: 'not_invited' } } })
    }
    await expect(getAccess.run(asStranger({}))).resolves.toEqual({ allowed: false, email: 'stranger@example.com', reason: 'not_invited', via: null, key: null })
    expect(await allPaths()).toEqual(before)
    expect(mock.calls.text).toHaveLength(0)
  })

  it('refuses an unverified address that is listed, also without writes', async () => {
    const unverified = callableRequest({}, 'player-uid', { email: PLAYER, email_verified: false })
    await expect(exported.getAllowances.run(unverified)).rejects.toMatchObject({ code: 'permission-denied', details: { reason: 'not_invited', denial: 'email_unverified' } })
    expect(await allPaths()).toEqual([`allowlist/${PLAYER}`])
  })

  it('lets a listed player in (address case does not matter) and the game works', async () => {
    await expect(getAccess.run(asPlayer({}))).resolves.toEqual({ allowed: true, email: PLAYER, reason: null, via: 'allowlist', key: null })
    mock.queueText(MockGemini.textReply(JSON.stringify(demoSetup('fantasy'))))
    const { adventureId } = await exported.createAdventure.run(asPlayer(VALID_INPUT.createAdventure))
    await expect(exported.renameAdventure.run(asPlayer({ adventureId, title: 'Invited' }))).resolves.toEqual({ ok: true })
    await expect(exported.getAllowances.run(asPlayer({}))).resolves.toMatchObject({ turns: { used: 1 } })
    expect((await db().doc(`adventures/${adventureId}`).get()).get('ownerUid')).toBe('player-uid')
    // getAccess wrote nothing to the list in enforce mode.
    expect((await db().collection('allowlist').get()).docs.map((d) => d.id)).toEqual([PLAYER])
  })

  it('removal blocks the player once the per-instance cache entry expires (and at once on a fresh instance)', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    mock.queueText(MockGemini.textReply(JSON.stringify(demoSetup('fantasy'))))
    const { adventureId } = await exported.createAdventure.run(asPlayer(VALID_INPUT.createAdventure))
    await db().doc(`allowlist/${PLAYER}`).delete()
    // Documented delay: this warm instance still has a cached "yes".
    vi.setSystemTime(Date.now() + ALLOWLIST_CACHE_TTL_MS - 5_000)
    await expect(exported.renameAdventure.run(asPlayer({ adventureId, title: 'Still cached' }))).resolves.toEqual({ ok: true })
    vi.setSystemTime(Date.now() + 10_000)
    await expect(exported.renameAdventure.run(asPlayer({ adventureId, title: 'Gone' }))).rejects.toMatchObject({ code: 'permission-denied', details: { reason: 'not_invited' } })
    await expect(getAccess.run(asPlayer({}))).resolves.toMatchObject({ allowed: false, reason: 'not_invited' })
    vi.useRealTimers()
    // A cold instance (empty cache) refuses at once.
    await db().doc(`allowlist/${PLAYER}`).set({})
    await expect(exported.deleteAdventure.run(asPlayer({ adventureId }))).resolves.toEqual({ ok: true })
    await db().doc(`allowlist/${PLAYER}`).delete()
    clearAllowlistCache()
    await expect(exported.getAllowances.run(asPlayer({}))).rejects.toMatchObject({ details: { reason: 'not_invited' } })
  })

  it('a newly added player gets in on the next call (refusals are not cached)', async () => {
    await expect(exported.getAllowances.run(asStranger({}))).rejects.toMatchObject({ details: { reason: 'not_invited' } })
    await db().doc('allowlist/stranger@example.com').set({})
    await expect(exported.getAllowances.run(asStranger({}))).resolves.toMatchObject({ turns: { used: 0 } })
  })
})

describe('getAccess inside the Functions emulator', () => {
  const saved = { emu: process.env.FUNCTIONS_EMULATOR, enforce: process.env.EMULATOR_ENFORCE_ALLOWLIST }
  afterEach(() => {
    for (const [key, value] of [['FUNCTIONS_EMULATOR', saved.emu], ['EMULATOR_ENFORCE_ALLOWLIST', saved.enforce]] as const) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })

  it('bypass (default): lets anyone in and adds them to the list, so the gated rules let them read (zero-setup local play)', async () => {
    process.env.FUNCTIONS_EMULATOR = 'true'
    delete process.env.EMULATOR_ENFORCE_ALLOWLIST
    await expect(getAccess.run(asStranger({}))).resolves.toEqual({ allowed: true, email: 'stranger@example.com', reason: null, via: 'bypass', key: null })
    expect((await db().doc('allowlist/stranger@example.com').get()).get('note')).toMatch(/Functions emulator/)
    await expect(exported.getAllowances.run(asStranger({}))).resolves.toMatchObject({ turns: { used: 0 } })
  })

  it('EMULATOR_ENFORCE_ALLOWLIST=true: enforced like production, nothing added', async () => {
    process.env.FUNCTIONS_EMULATOR = 'true'
    process.env.EMULATOR_ENFORCE_ALLOWLIST = 'true'
    await expect(getAccess.run(asStranger({}))).resolves.toMatchObject({ allowed: false, reason: 'not_invited' })
    await expect(exported.getAllowances.run(asStranger({}))).rejects.toMatchObject({ details: { reason: 'not_invited' } })
    expect(await allPaths()).toEqual([`allowlist/${PLAYER}`])
  })
})

describe('npm run allowlist (scripts/allowlist.mjs) against the emulator', () => {
  const script = fileURLToPath(new URL('../../../scripts/allowlist.mjs', import.meta.url))
  const run = (...args: string[]) =>
    spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', env: { ...process.env, FIRESTORE_EMULATOR_HOST: host }, timeout: 30_000 })

  it('adds (lower-cased, with a note), lists and removes addresses', async () => {
    const added = run('add', 'Friend@Example.com', 'second@example.com', '--note', 'from the script', '--project', EMULATOR_PROJECT_ID)
    expect({ status: added.status, stderr: added.stderr }).toMatchObject({ status: 0 })
    expect(added.stdout).toContain('added: friend@example.com')
    const doc = await db().doc('allowlist/friend@example.com').get()
    expect(doc.data()).toMatchObject({ note: 'from the script', addedAtMs: expect.any(Number) })
    expect(run('add', 'friend@example.com', `--project=${EMULATOR_PROJECT_ID}`).stdout).toContain('already listed: friend@example.com')

    const listed = run('list', '--project', EMULATOR_PROJECT_ID)
    expect(listed.status).toBe(0)
    expect(listed.stdout.trim().split('\n').map((l) => l.split('  ')[0])).toEqual(['friend@example.com', PLAYER, 'second@example.com'])

    const removed = run('remove', 'FRIEND@example.com', '--project', EMULATOR_PROJECT_ID)
    expect(removed.status).toBe(0)
    expect(removed.stdout).toContain('removed: friend@example.com')
    expect((await db().doc('allowlist/friend@example.com').get()).exists).toBe(false)
  })

  it('refuses to run without --project, or with a bad address, and changes nothing', async () => {
    const noProject = run('add', 'someone@example.com')
    expect(noProject.status).toBe(2)
    expect(noProject.stderr).toMatch(/--project is required/)
    const bad = run('add', 'not-an-address', '--project', EMULATOR_PROJECT_ID)
    expect(bad.status).toBe(2)
    expect((await db().collection('allowlist').get()).docs.map((d) => d.id)).toEqual([PLAYER])
  })
})
