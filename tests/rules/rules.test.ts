import { EMULATOR_PORTS, EMULATOR_PROJECT_ID } from '@adventure/shared'
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing'
import { collection, deleteDoc, doc, getDoc, getDocs, limit, orderBy, query, setDoc, where } from 'firebase/firestore'
import { getBytes, ref, uploadString } from 'firebase/storage'
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

let env: RulesTestEnvironment

type Claims = { email?: string; email_verified?: boolean; firebase?: { sign_in_provider: string } }

/**
 * A signed-in context with the claims of a Google sign-in for `<uid>@example.com` (verified),
 * which is how every player signs in. `claims` overrides them. alice and bob are on the guest list.
 */
function as(uid: string, claims: Claims = {}) {
  return env.authenticatedContext(uid, { email: `${uid}@example.com`, email_verified: true, firebase: { sign_in_provider: 'google.com' }, ...claims } as never)
}

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: EMULATOR_PROJECT_ID,
    firestore: { host: '127.0.0.1', port: EMULATOR_PORTS.firestore, rules: readFileSync('firestore.rules', 'utf8') },
    storage: { host: '127.0.0.1', port: EMULATOR_PORTS.storage, rules: readFileSync('storage.rules', 'utf8') },
  })
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore()
    await setDoc(doc(db, 'adventures/a1'), { ownerUid: 'alice' })
    await setDoc(doc(db, 'adventures/a1/rooms/r1'), { name: 'Hall' })
    await setDoc(doc(db, 'adventures/a1/turns/1'), { n: 1, input: 'look' })
    await setDoc(doc(db, 'adventures/a1/characters/c1'), { roomId: 'r1', name: 'Guard' })
    await setDoc(doc(db, 'adventures/a1/storybook/book'), { status: 'ready', passages: [] })
    await setDoc(doc(db, 'adventures/b1'), { ownerUid: 'bob' })
    await setDoc(doc(db, 'assets/h1'), { status: 'ready' })
    await setDoc(doc(db, 'recipes/a+b'), { result: 'c' })
    await setDoc(doc(db, 'users/alice'), { quota: 1 })
    await setDoc(doc(db, 'users/alice/private/settings'), { voice: { characters: true } })
    await setDoc(doc(db, 'users/alice/other/x'), { secret: true })
    await setDoc(doc(db, 'ttsClips/t1'), { status: 'ready', url: 'u' })
    await setDoc(doc(db, 'themes/th1'), { status: 'ready' })
    await setDoc(doc(db, 'somethingNew/x'), { a: 1 })
    await setDoc(doc(db, 'allowlist/alice@example.com'), {})
    await setDoc(doc(db, 'allowlist/bob@example.com'), { note: 'a friend', addedAtMs: 1 })
    await setDoc(doc(db, 'allowlist/mixed@example.com'), {})
    await setDoc(doc(db, 'adventures/m1'), { ownerUid: 'mixed' })
    await setDoc(doc(db, 'adventures/s1'), { ownerUid: 'stranger' })
    await setDoc(doc(db, 'adventures/s1/turns/1'), { n: 1 })
    await setDoc(doc(db, 'users/stranger/private/settings'), { voice: { characters: true } })
    await uploadString(ref(ctx.storage(), 'assets/h1.png'), 'png')
    await uploadString(ref(ctx.storage(), 'assets/tts/t1.mp3'), 'mp3')
    await uploadString(ref(ctx.storage(), 'assets/themes/th1.mp3'), 'mp3')
    await uploadString(ref(ctx.storage(), 'asset-sources/h1'), 'raw model output')
    // M17: media under the adventure, and its files under media/{ownerUid}/{adventureId}/.
    await setDoc(doc(db, 'adventures/a1/assets/h9'), { status: 'ready', file: { url: 'u' } })
    await setDoc(doc(db, 'adventures/a1/themes/th9'), { status: 'ready' })
    await setDoc(doc(db, 'adventures/a1/ttsClips/t9'), { status: 'ready', url: 'u' })
    await setDoc(doc(db, 'adventures/a1/recipes/a+b'), { result: 'c' })
    for (const path of ['images/h9.webp', 'images/h9-thumb.webp', 'voice/t9.mp3', 'themes/th9.mp3', 'sources/h9']) {
      await uploadString(ref(ctx.storage(), `media/alice/a1/${path}`), 'x')
    }
  })
})

describe('per-adventure media (M17)', () => {
  const MEDIA_DOCS = ['adventures/a1/assets/h9', 'adventures/a1/themes/th9', 'adventures/a1/ttsClips/t9', 'adventures/a1/recipes/a+b']
  const FILES = ['images/h9.webp', 'images/h9-thumb.webp', 'voice/t9.mp3', 'themes/th9.mp3']

  it('the owner reads the adventure\'s media docs and can list them; nobody writes them', async () => {
    const alice = as('alice').firestore()
    for (const path of MEDIA_DOCS) await assertSucceeds(getDoc(doc(alice, path)))
    await assertSucceeds(getDocs(query(collection(alice, 'adventures/a1/assets'), where('status', '==', 'ready'))))
    for (const path of MEDIA_DOCS) await assertFails(setDoc(doc(alice, path), { status: 'pending' }))
    await assertFails(setDoc(doc(alice, 'adventures/a1/assets/new'), { status: 'pending' }))
    await assertFails(deleteDoc(doc(alice, 'adventures/a1/assets/h9')))
  })

  it('another signed-in, invited player cannot read them, one by one or as a list', async () => {
    const bob = as('bob').firestore()
    for (const path of MEDIA_DOCS) await assertFails(getDoc(doc(bob, path)))
    await assertFails(getDocs(collection(bob, 'adventures/a1/assets')))
    await assertFails(setDoc(doc(bob, 'adventures/a1/assets/h9'), { status: 'pending' }))
  })

  it('signed-out callers cannot read them', async () => {
    const anon = env.unauthenticatedContext().firestore()
    for (const path of MEDIA_DOCS) await assertFails(getDoc(doc(anon, path)))
  })

  it('Storage: the owner reads their adventure\'s files (not the edit sources); others and signed-out callers read nothing', async () => {
    const alice = as('alice').storage()
    for (const path of FILES) await assertSucceeds(getBytes(ref(alice, `media/alice/a1/${path}`)))
    await assertFails(getBytes(ref(alice, 'media/alice/a1/sources/h9')))
    const bob = as('bob').storage()
    for (const path of [...FILES, 'sources/h9']) await assertFails(getBytes(ref(bob, `media/alice/a1/${path}`)))
    const anon = env.unauthenticatedContext().storage()
    for (const path of [...FILES, 'sources/h9']) await assertFails(getBytes(ref(anon, `media/alice/a1/${path}`)))
  })

  it('Storage: nobody writes under media/, not even into their own prefix', async () => {
    await assertFails(uploadString(ref(as('alice').storage(), 'media/alice/a1/images/evil.webp'), 'x'))
    await assertFails(uploadString(ref(as('bob').storage(), 'media/bob/b1/images/mine.webp'), 'x'))
    await assertFails(uploadString(ref(env.unauthenticatedContext().storage(), 'media/x/y/images/z.webp'), 'x'))
  })
})

afterAll(async () => {
  await env?.cleanup()
})

describe('firestore rules', () => {
  it('owner reads their adventure and its subcollections', async () => {
    const db = as('alice').firestore()
    await assertSucceeds(getDoc(doc(db, 'adventures/a1')))
    await assertSucceeds(getDoc(doc(db, 'adventures/a1/rooms/r1')))
    await assertSucceeds(getDoc(doc(db, 'adventures/a1/turns/1')))
  })

  it('other users and anonymous callers cannot read it', async () => {
    const bob = as('bob').firestore()
    await assertFails(getDoc(doc(bob, 'adventures/a1')))
    await assertFails(getDoc(doc(bob, 'adventures/a1/rooms/r1')))
    const anon = env.unauthenticatedContext().firestore()
    await assertFails(getDoc(doc(anon, 'adventures/a1')))
  })

  it('the client queries used by the saves list and game screen are allowed for the owner (M2)', async () => {
    const db = as('alice').firestore()
    const saves = await assertSucceeds(getDocs(query(collection(db, 'adventures'), where('ownerUid', '==', 'alice'))))
    expect(saves.docs.map((d) => d.id)).toEqual(['a1'])
    await assertSucceeds(getDocs(query(collection(db, 'adventures/a1/turns'), orderBy('n', 'desc'), limit(60))))
    await assertSucceeds(getDocs(query(collection(db, 'adventures/a1/characters'), where('roomId', '==', 'r1'))))
  })

  it('nobody can list other players\' adventures or their logs', async () => {
    const bob = as('bob').firestore()
    await assertFails(getDocs(collection(bob, 'adventures')))
    await assertFails(getDocs(query(collection(bob, 'adventures'), where('ownerUid', '==', 'alice'))))
    await assertFails(getDocs(query(collection(bob, 'adventures/a1/turns'), orderBy('n', 'desc'), limit(60))))
    await assertFails(getDocs(collection(bob, 'adventures/a1/characters')))
  })

  it('signed-in users read the legacy global assets and recipes (read-only since M17)', async () => {
    const db = as('bob').firestore()
    await assertSucceeds(getDoc(doc(db, 'assets/h1')))
    await assertSucceeds(getDoc(doc(db, 'recipes/a+b')))
  })

  it('nobody writes anything from the client', async () => {
    const db = as('alice').firestore()
    await assertFails(setDoc(doc(db, 'adventures/a1'), { ownerUid: 'alice', hp: 999 }))
    await assertFails(setDoc(doc(db, 'adventures/a1/rooms/r2'), {}))
    await assertFails(setDoc(doc(db, 'assets/h2'), {}))
    await assertFails(setDoc(doc(db, 'recipes/x'), {}))
    await assertFails(setDoc(doc(db, 'users/alice'), { quota: 999 }))
    await assertFails(getDoc(doc(db, 'users/alice')))
  })
})

describe('firestore rules, final layout (M8)', () => {
  it('a player reads only their own settings, and never writes them from the client', async () => {
    const alice = as('alice').firestore()
    await assertSucceeds(getDoc(doc(alice, 'users/alice/private/settings')))
    await assertFails(setDoc(doc(alice, 'users/alice/private/settings'), { voice: { characters: false } }))
    await assertFails(getDoc(doc(alice, 'users/alice/other/x')))
    const bob = as('bob').firestore()
    await assertFails(getDoc(doc(bob, 'users/alice/private/settings')))
    await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), 'users/alice/private/settings')))
  })

  it('the voice-clip cache and unknown collections are server-only', async () => {
    const alice = as('alice').firestore()
    await assertFails(getDoc(doc(alice, 'ttsClips/t1')))
    await assertFails(setDoc(doc(alice, 'ttsClips/t2'), { status: 'ready' }))
    await assertFails(getDoc(doc(alice, 'somethingNew/x')))
    await assertFails(setDoc(doc(alice, 'somethingNew/y'), {}))
  })

  it('signed-in players read the theme cache; nobody writes it; anonymous callers cannot read it (M9)', async () => {
    const alice = as('alice').firestore()
    await assertSucceeds(getDoc(doc(alice, 'themes/th1')))
    await assertFails(setDoc(doc(alice, 'themes/th2'), { status: 'ready' }))
    await assertFails(setDoc(doc(alice, 'themes/th1'), { status: 'pending' }, { merge: true }))
    await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), 'themes/th1')))
    // the allowance counters stay server-only (read through the getAllowances callable)
    await assertFails(getDoc(doc(alice, 'users/alice')))
  })

  it('theme files under assets/themes/ are public-read and not client-writable (M9)', async () => {
    await assertSucceeds(getBytes(ref(env.unauthenticatedContext().storage(), 'assets/themes/th1.mp3')))
    await assertFails(uploadString(ref(as('alice').storage(), 'assets/themes/evil.mp3'), 'x'))
  })

  it('the storybook (M15): the owner may read it; nobody else; nobody writes or claims it from the client', async () => {
    const alice = as('alice').firestore()
    await assertSucceeds(getDoc(doc(alice, 'adventures/a1/storybook/book')))
    await assertFails(getDoc(doc(as('bob').firestore(), 'adventures/a1/storybook/book')))
    await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), 'adventures/a1/storybook/book')))
    await assertFails(getDoc(doc(as('stranger').firestore(), 'adventures/a1/storybook/book')))
    // Not even the owner may write, overwrite, claim or delete it: only the getStorybook callable does.
    await assertFails(setDoc(doc(alice, 'adventures/a1/storybook/book'), { status: 'ready', passages: [{ text: 'forged' }] }))
    await assertFails(setDoc(doc(alice, 'adventures/a1/storybook/book'), { status: 'generating', claim: { token: 't', atMs: 1 } }, { merge: true }))
    await assertFails(deleteDoc(doc(alice, 'adventures/a1/storybook/book')))
    await assertFails(setDoc(doc(alice, 'adventures/b1/storybook/book'), { status: 'ready' }))
  })

  it('anonymous callers read nothing at all', async () => {
    const anon = env.unauthenticatedContext().firestore()
    await assertFails(getDoc(doc(anon, 'assets/h1')))
    await assertFails(getDoc(doc(anon, 'recipes/a+b')))
    await assertFails(getDocs(query(collection(anon, 'adventures'), where('ownerUid', '==', 'alice'))))
  })

  it('an adventure cannot be claimed by writing ownerUid, nor its subcollections written', async () => {
    const bob = as('bob').firestore()
    await assertFails(setDoc(doc(bob, 'adventures/a1'), { ownerUid: 'bob' }))
    await assertFails(setDoc(doc(bob, 'adventures/a1/turns/2'), { n: 2 }))
    await assertFails(setDoc(doc(bob, 'adventures/new'), { ownerUid: 'bob' }))
  })
})

describe('firestore rules, guest list (allowlist)', () => {
  it('a player may get only their own entry; nobody lists or writes the list', async () => {
    const alice = as('alice').firestore()
    await assertSucceeds(getDoc(doc(alice, 'allowlist/alice@example.com')))
    await assertFails(getDoc(doc(alice, 'allowlist/bob@example.com')))
    await assertFails(getDocs(collection(alice, 'allowlist')))
    await assertFails(setDoc(doc(alice, 'allowlist/alice@example.com'), { note: 'me' }))
    await assertFails(setDoc(doc(alice, 'allowlist/friend@example.com'), {}))
    // A stranger can look up their own (missing) entry, which is how they learn they are not listed...
    const stranger = as('stranger').firestore()
    const own = await assertSucceeds(getDoc(doc(stranger, 'allowlist/stranger@example.com')))
    expect(own.exists()).toBe(false)
    // ...but cannot add themselves.
    await assertFails(setDoc(doc(stranger, 'allowlist/stranger@example.com'), {}))
    await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), 'allowlist/alice@example.com')))
  })

  it('the entry is matched case-insensitively against the token email', async () => {
    const mixed = as('mixed', { email: 'Mixed@Example.COM' }).firestore()
    await assertSucceeds(getDoc(doc(mixed, 'allowlist/mixed@example.com')))
    await assertSucceeds(getDoc(doc(mixed, 'adventures/m1')))
  })

  it('an unverified or non-Google sign-in gets nothing, even for a listed address', async () => {
    for (const claims of [{ email_verified: false }, { firebase: { sign_in_provider: 'password' } }, { email: undefined }]) {
      const alice = as('alice', claims).firestore()
      await assertFails(getDoc(doc(alice, 'allowlist/alice@example.com')))
      await assertFails(getDoc(doc(alice, 'adventures/a1')))
      await assertFails(getDoc(doc(alice, 'assets/h1')))
    }
  })

  it('a signed-in stranger reads nothing, not even their own leftover data', async () => {
    const stranger = as('stranger').firestore()
    await assertFails(getDoc(doc(stranger, 'adventures/s1')))
    await assertFails(getDocs(query(collection(stranger, 'adventures'), where('ownerUid', '==', 'stranger'))))
    await assertFails(getDoc(doc(stranger, 'adventures/s1/turns/1')))
    await assertFails(getDoc(doc(stranger, 'users/stranger/private/settings')))
    await assertFails(getDoc(doc(stranger, 'assets/h1')))
    await assertFails(getDoc(doc(stranger, 'recipes/a+b')))
    await assertFails(getDoc(doc(stranger, 'themes/th1')))
  })

  it('removing a player from the list takes their read access away at once', async () => {
    const carol = as('carol').firestore()
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'allowlist/carol@example.com'), {})
      await setDoc(doc(ctx.firestore(), 'adventures/c1'), { ownerUid: 'carol' })
    })
    await assertSucceeds(getDoc(doc(carol, 'adventures/c1')))
    await assertSucceeds(getDoc(doc(carol, 'assets/h1')))
    await env.withSecurityRulesDisabled((ctx) => deleteDoc(doc(ctx.firestore(), 'allowlist/carol@example.com')))
    await assertFails(getDoc(doc(carol, 'adventures/c1')))
    await assertFails(getDoc(doc(carol, 'assets/h1')))
  })
})

describe('firestore rules, own Gemini key (M18)', () => {
  /** A key record as the server writes it (encrypted parts are opaque strings to the rules). */
  const record = (status: 'valid' | 'invalid') => ({ v: 1, alg: 'aes-256-gcm', iv: 'aXY=', ct: 'Y3Q=', tag: 'dGFn', keyId: 'k1', last4: 'abcd', addedAtMs: 1, lastValidatedAtMs: 1, status, statusAtMs: 1, problem: null, problemAtMs: null })

  it('nobody reads or writes key records or attempt counters from a client: not the owner, not another player, not signed out', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'byokKeys/dora'), record('valid'))
      await setDoc(doc(ctx.firestore(), 'byokAttempts/dora'), { day: '2026-12-08', failures: 1 })
      await setDoc(doc(ctx.firestore(), 'byokKeys/alice'), record('valid'))
    })
    const contexts = { owner: as('dora').firestore(), listedOwner: as('alice').firestore(), other: as('alice').firestore(), signedOut: env.unauthenticatedContext().firestore() }
    for (const db of Object.values(contexts)) {
      for (const path of ['byokKeys/dora', 'byokAttempts/dora', 'byokKeys/alice']) {
        await assertFails(getDoc(doc(db, path)))
        await assertFails(setDoc(doc(db, path), { status: 'valid' }))
        await assertFails(deleteDoc(doc(db, path)))
      }
      await assertFails(getDocs(collection(db, 'byokKeys')))
      await assertFails(getDocs(collection(db, 'byokAttempts')))
    }
    // Not even by creating one's own record (which would otherwise make the rules let them in).
    const eve = as('eve').firestore()
    await assertFails(setDoc(doc(eve, 'byokKeys/eve'), record('valid')))
  })

  it('an approved player (M19) with a valid key of their own reads their own games and settings, nothing of anyone else', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'allowlist/dora@example.com'), { funding: 'own', uid: 'dora' })
      await setDoc(doc(ctx.firestore(), 'byokKeys/dora'), record('valid'))
      await setDoc(doc(ctx.firestore(), 'adventures/d1'), { ownerUid: 'dora' })
      await setDoc(doc(ctx.firestore(), 'adventures/d1/turns/1'), { n: 1 })
      await setDoc(doc(ctx.firestore(), 'adventures/d1/assets/x'), { status: 'ready' })
      await setDoc(doc(ctx.firestore(), 'users/dora/private/settings'), { voice: {} })
    })
    const dora = as('dora').firestore()
    await assertSucceeds(getDoc(doc(dora, 'adventures/d1')))
    await assertSucceeds(getDocs(query(collection(dora, 'adventures'), where('ownerUid', '==', 'dora'))))
    await assertSucceeds(getDoc(doc(dora, 'adventures/d1/turns/1')))
    await assertSucceeds(getDoc(doc(dora, 'adventures/d1/assets/x')))
    await assertSucceeds(getDoc(doc(dora, 'users/dora/private/settings')))
    await assertFails(getDoc(doc(dora, 'adventures/a1')))
    await assertFails(getDoc(doc(dora, 'adventures/a1/turns/1')))
    await assertFails(getDoc(doc(dora, 'users/alice/private/settings')))
    // The key does not stand in for a verified Google sign-in.
    await assertFails(getDoc(doc(as('dora', { email_verified: false }).firestore(), 'adventures/d1')))
  })

  it('a key Google refused (status invalid), or a removed key, takes read access away at once', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'allowlist/finn@example.com'), { funding: 'own', uid: 'finn' })
      await setDoc(doc(ctx.firestore(), 'byokKeys/finn'), record('valid'))
      await setDoc(doc(ctx.firestore(), 'adventures/f1'), { ownerUid: 'finn' })
    })
    const finn = as('finn').firestore()
    await assertSucceeds(getDoc(doc(finn, 'adventures/f1')))
    await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), 'byokKeys/finn'), record('invalid')))
    await assertFails(getDoc(doc(finn, 'adventures/f1')))
    await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), 'byokKeys/finn'), record('valid')))
    await assertSucceeds(getDoc(doc(finn, 'adventures/f1')))
    await env.withSecurityRulesDisabled((ctx) => deleteDoc(doc(ctx.firestore(), 'byokKeys/finn')))
    await assertFails(getDoc(doc(finn, 'adventures/f1')))
  })
})

describe('firestore rules, access requests and approvals (M19)', () => {
  const record = (status: 'valid' | 'invalid') => ({ v: 1, alg: 'aes-256-gcm', iv: 'aXY=', ct: 'Y3Q=', tag: 'dGFn', keyId: 'k1', last4: 'abcd', addedAtMs: 1, lastValidatedAtMs: 1, status, statusAtMs: 1, problem: null, problemAtMs: null })
  const seed = (fn: (db: ReturnType<ReturnType<RulesTestEnvironment['unauthenticatedContext']>['firestore']>) => Promise<unknown>) =>
    env.withSecurityRulesDisabled((ctx) => fn(ctx.firestore()) as Promise<void>)

  it('a valid key alone no longer lets anyone read (M18 did): an approval is needed too', async () => {
    await seed(async (db) => {
      await setDoc(doc(db, 'byokKeys/kim'), record('valid'))
      await setDoc(doc(db, 'adventures/k1'), { ownerUid: 'kim' })
      await setDoc(doc(db, 'users/kim/private/settings'), { voice: {} })
    })
    const kim = as('kim').firestore()
    await assertFails(getDoc(doc(kim, 'adventures/k1')))
    await assertFails(getDoc(doc(kim, 'users/kim/private/settings')))
    await assertFails(getDoc(doc(kim, 'assets/h1')))
    await seed((db) => setDoc(doc(db, 'allowlist/kim@example.com'), { funding: 'own', uid: 'kim' }))
    await assertSucceeds(getDoc(doc(kim, 'adventures/k1')))
  })

  it('approved for their own key but no key (or a refused one): nothing; owner-funded (funding absent or owner): yes, key or not', async () => {
    await seed(async (db) => {
      await setDoc(doc(db, 'allowlist/nokey@example.com'), { funding: 'own', uid: 'nokey' })
      await setDoc(doc(db, 'adventures/n1'), { ownerUid: 'nokey' })
      await setDoc(doc(db, 'allowlist/paid@example.com'), { funding: 'owner', uid: 'paid' })
      await setDoc(doc(db, 'adventures/p1'), { ownerUid: 'paid' })
    })
    const nokey = as('nokey').firestore()
    await assertFails(getDoc(doc(nokey, 'adventures/n1')))
    await seed((db) => setDoc(doc(db, 'byokKeys/nokey'), record('invalid')))
    await assertFails(getDoc(doc(nokey, 'adventures/n1')))
    await assertSucceeds(getDoc(doc(as('paid').firestore(), 'adventures/p1')))
    // The switch is the one field: own → owner lets them read without any key.
    await seed((db) => setDoc(doc(db, 'allowlist/nokey@example.com'), { funding: 'owner', uid: 'nokey' }))
    await assertSucceeds(getDoc(doc(nokey, 'adventures/n1')))
  })

  it('an entry tied to one account admits nobody else with that address; an unknown funding value admits nobody', async () => {
    await seed(async (db) => {
      await setDoc(doc(db, 'allowlist/tied@example.com'), { funding: 'owner', uid: 'tied' })
      await setDoc(doc(db, 'adventures/t1'), { ownerUid: 'tied' })
      await setDoc(doc(db, 'adventures/t2'), { ownerUid: 'thief' })
      await setDoc(doc(db, 'allowlist/odd@example.com'), { funding: 'mine' })
      await setDoc(doc(db, 'adventures/o1'), { ownerUid: 'odd' })
    })
    await assertSucceeds(getDoc(doc(as('tied').firestore(), 'adventures/t1')))
    const thief = as('thief', { email: 'tied@example.com' }).firestore()
    await assertFails(getDoc(doc(thief, 'adventures/t2')))
    await assertFails(getDocs(query(collection(thief, 'adventures'), where('ownerUid', '==', 'thief'))))
    await assertFails(getDoc(doc(as('odd').firestore(), 'adventures/o1')))
  })

  it('requests and their counters are server-only for everyone, the sender and the admin included; nobody makes themselves admin', async () => {
    await seed(async (db) => {
      await setDoc(doc(db, 'accessRequests/rae'), { uid: 'rae', email: 'rae@example.com', status: 'pending' })
      await setDoc(doc(db, 'accessMeta/requests'), { pending: 1 })
      await setDoc(doc(db, 'allowlist/boss@example.com'), { admin: true })
    })
    const contexts = [as('rae').firestore(), as('boss').firestore(), as('alice').firestore(), env.unauthenticatedContext().firestore()]
    for (const db of contexts) {
      for (const path of ['accessRequests/rae', 'accessMeta/requests']) {
        await assertFails(getDoc(doc(db, path)))
        await assertFails(setDoc(doc(db, path), { status: 'approved' }))
        await assertFails(deleteDoc(doc(db, path)))
      }
      await assertFails(getDocs(collection(db, 'accessRequests')))
      await assertFails(setDoc(doc(db, 'accessRequests/new'), { status: 'pending' }))
    }
    // The admin sees no one else's entry from a client either (only callables list them), and no one writes an entry.
    await assertFails(getDocs(collection(as('boss').firestore(), 'allowlist')))
    await assertFails(getDoc(doc(as('boss').firestore(), 'allowlist/alice@example.com')))
    await assertFails(setDoc(doc(as('alice').firestore(), 'allowlist/alice@example.com'), { admin: true }))
    await assertFails(setDoc(doc(as('rae').firestore(), 'allowlist/rae@example.com'), { funding: 'own', uid: 'rae' }))
  })
})

describe('storage rules', () => {
  it('voice clips under assets/tts/ are public-read and not client-writable (M8)', async () => {
    await assertSucceeds(getBytes(ref(env.unauthenticatedContext().storage(), 'assets/tts/t1.mp3')))
    await assertFails(uploadString(ref(as('alice').storage(), 'assets/tts/evil.mp3'), 'x'))
  })

  it('anyone reads assets/, nobody writes', async () => {
    const anon = env.unauthenticatedContext().storage()
    await assertSucceeds(getBytes(ref(anon, 'assets/h1.png')))
    const alice = as('alice').storage()
    await assertFails(uploadString(ref(alice, 'assets/evil.png'), 'x'))
    await assertFails(uploadString(ref(alice, 'other/file.txt'), 'x'))
  })

  it('raw model outputs kept for edits (asset-sources/) are private (M3)', async () => {
    await assertFails(getBytes(ref(env.unauthenticatedContext().storage(), 'asset-sources/h1')))
    await assertFails(getBytes(ref(as('alice').storage(), 'asset-sources/h1')))
  })
})
