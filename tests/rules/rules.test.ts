import { EMULATOR_PORTS, EMULATOR_PROJECT_ID } from '@adventure/shared'
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing'
import { collection, doc, getDoc, getDocs, limit, orderBy, query, setDoc, where } from 'firebase/firestore'
import { getBytes, ref, uploadString } from 'firebase/storage'
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

let env: RulesTestEnvironment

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
    await setDoc(doc(db, 'adventures/b1'), { ownerUid: 'bob' })
    await setDoc(doc(db, 'assets/h1'), { status: 'ready' })
    await setDoc(doc(db, 'recipes/a+b'), { result: 'c' })
    await setDoc(doc(db, 'users/alice'), { quota: 1 })
    await setDoc(doc(db, 'users/alice/private/settings'), { voice: { characters: true } })
    await setDoc(doc(db, 'users/alice/other/x'), { secret: true })
    await setDoc(doc(db, 'ttsClips/t1'), { status: 'ready', url: 'u' })
    await setDoc(doc(db, 'themes/th1'), { status: 'ready' })
    await setDoc(doc(db, 'somethingNew/x'), { a: 1 })
    await uploadString(ref(ctx.storage(), 'assets/h1.png'), 'png')
    await uploadString(ref(ctx.storage(), 'assets/tts/t1.mp3'), 'mp3')
    await uploadString(ref(ctx.storage(), 'assets/themes/th1.mp3'), 'mp3')
    await uploadString(ref(ctx.storage(), 'asset-sources/h1'), 'raw model output')
  })
})

afterAll(async () => {
  await env?.cleanup()
})

describe('firestore rules', () => {
  it('owner reads their adventure and its subcollections', async () => {
    const db = env.authenticatedContext('alice').firestore()
    await assertSucceeds(getDoc(doc(db, 'adventures/a1')))
    await assertSucceeds(getDoc(doc(db, 'adventures/a1/rooms/r1')))
    await assertSucceeds(getDoc(doc(db, 'adventures/a1/turns/1')))
  })

  it('other users and anonymous callers cannot read it', async () => {
    const bob = env.authenticatedContext('bob').firestore()
    await assertFails(getDoc(doc(bob, 'adventures/a1')))
    await assertFails(getDoc(doc(bob, 'adventures/a1/rooms/r1')))
    const anon = env.unauthenticatedContext().firestore()
    await assertFails(getDoc(doc(anon, 'adventures/a1')))
  })

  it('the client queries used by the saves list and game screen are allowed for the owner (M2)', async () => {
    const db = env.authenticatedContext('alice').firestore()
    const saves = await assertSucceeds(getDocs(query(collection(db, 'adventures'), where('ownerUid', '==', 'alice'))))
    expect(saves.docs.map((d) => d.id)).toEqual(['a1'])
    await assertSucceeds(getDocs(query(collection(db, 'adventures/a1/turns'), orderBy('n', 'desc'), limit(60))))
    await assertSucceeds(getDocs(query(collection(db, 'adventures/a1/characters'), where('roomId', '==', 'r1'))))
  })

  it('nobody can list other players\' adventures or their logs', async () => {
    const bob = env.authenticatedContext('bob').firestore()
    await assertFails(getDocs(collection(bob, 'adventures')))
    await assertFails(getDocs(query(collection(bob, 'adventures'), where('ownerUid', '==', 'alice'))))
    await assertFails(getDocs(query(collection(bob, 'adventures/a1/turns'), orderBy('n', 'desc'), limit(60))))
    await assertFails(getDocs(collection(bob, 'adventures/a1/characters')))
  })

  it('signed-in users read assets and recipes', async () => {
    const db = env.authenticatedContext('bob').firestore()
    await assertSucceeds(getDoc(doc(db, 'assets/h1')))
    await assertSucceeds(getDoc(doc(db, 'recipes/a+b')))
  })

  it('nobody writes anything from the client', async () => {
    const db = env.authenticatedContext('alice').firestore()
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
    const alice = env.authenticatedContext('alice').firestore()
    await assertSucceeds(getDoc(doc(alice, 'users/alice/private/settings')))
    await assertFails(setDoc(doc(alice, 'users/alice/private/settings'), { voice: { characters: false } }))
    await assertFails(getDoc(doc(alice, 'users/alice/other/x')))
    const bob = env.authenticatedContext('bob').firestore()
    await assertFails(getDoc(doc(bob, 'users/alice/private/settings')))
    await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), 'users/alice/private/settings')))
  })

  it('the voice-clip cache and unknown collections are server-only', async () => {
    const alice = env.authenticatedContext('alice').firestore()
    await assertFails(getDoc(doc(alice, 'ttsClips/t1')))
    await assertFails(setDoc(doc(alice, 'ttsClips/t2'), { status: 'ready' }))
    await assertFails(getDoc(doc(alice, 'somethingNew/x')))
    await assertFails(setDoc(doc(alice, 'somethingNew/y'), {}))
  })

  it('signed-in players read the theme cache; nobody writes it; anonymous callers cannot read it (M9)', async () => {
    const alice = env.authenticatedContext('alice').firestore()
    await assertSucceeds(getDoc(doc(alice, 'themes/th1')))
    await assertFails(setDoc(doc(alice, 'themes/th2'), { status: 'ready' }))
    await assertFails(setDoc(doc(alice, 'themes/th1'), { status: 'pending' }, { merge: true }))
    await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), 'themes/th1')))
    // the allowance counters stay server-only (read through the getAllowances callable)
    await assertFails(getDoc(doc(alice, 'users/alice')))
  })

  it('theme files under assets/themes/ are public-read and not client-writable (M9)', async () => {
    await assertSucceeds(getBytes(ref(env.unauthenticatedContext().storage(), 'assets/themes/th1.mp3')))
    await assertFails(uploadString(ref(env.authenticatedContext('alice').storage(), 'assets/themes/evil.mp3'), 'x'))
  })

  it('anonymous callers read nothing at all', async () => {
    const anon = env.unauthenticatedContext().firestore()
    await assertFails(getDoc(doc(anon, 'assets/h1')))
    await assertFails(getDoc(doc(anon, 'recipes/a+b')))
    await assertFails(getDocs(query(collection(anon, 'adventures'), where('ownerUid', '==', 'alice'))))
  })

  it('an adventure cannot be claimed by writing ownerUid, nor its subcollections written', async () => {
    const bob = env.authenticatedContext('bob').firestore()
    await assertFails(setDoc(doc(bob, 'adventures/a1'), { ownerUid: 'bob' }))
    await assertFails(setDoc(doc(bob, 'adventures/a1/turns/2'), { n: 2 }))
    await assertFails(setDoc(doc(bob, 'adventures/new'), { ownerUid: 'bob' }))
  })
})

describe('storage rules', () => {
  it('voice clips under assets/tts/ are public-read and not client-writable (M8)', async () => {
    await assertSucceeds(getBytes(ref(env.unauthenticatedContext().storage(), 'assets/tts/t1.mp3')))
    await assertFails(uploadString(ref(env.authenticatedContext('alice').storage(), 'assets/tts/evil.mp3'), 'x'))
  })

  it('anyone reads assets/, nobody writes', async () => {
    const anon = env.unauthenticatedContext().storage()
    await assertSucceeds(getBytes(ref(anon, 'assets/h1.png')))
    const alice = env.authenticatedContext('alice').storage()
    await assertFails(uploadString(ref(alice, 'assets/evil.png'), 'x'))
    await assertFails(uploadString(ref(alice, 'other/file.txt'), 'x'))
  })

  it('raw model outputs kept for edits (asset-sources/) are private (M3)', async () => {
    await assertFails(getBytes(ref(env.unauthenticatedContext().storage(), 'asset-sources/h1')))
    await assertFails(getBytes(ref(env.authenticatedContext('alice').storage(), 'asset-sources/h1')))
  })
})
