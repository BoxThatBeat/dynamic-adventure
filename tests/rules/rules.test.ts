import { EMULATOR_PORTS, EMULATOR_PROJECT_ID } from '@adventure/shared'
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing'
import { doc, getDoc, setDoc } from 'firebase/firestore'
import { getBytes, ref, uploadString } from 'firebase/storage'
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, describe, it } from 'vitest'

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
    await setDoc(doc(db, 'adventures/a1/turns/1'), { input: 'look' })
    await setDoc(doc(db, 'assets/h1'), { status: 'ready' })
    await setDoc(doc(db, 'recipes/a+b'), { result: 'c' })
    await setDoc(doc(db, 'users/alice'), { quota: 1 })
    await uploadString(ref(ctx.storage(), 'assets/h1.png'), 'png')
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

describe('storage rules', () => {
  it('anyone reads assets/, nobody writes', async () => {
    const anon = env.unauthenticatedContext().storage()
    await assertSucceeds(getBytes(ref(anon, 'assets/h1.png')))
    const alice = env.authenticatedContext('alice').storage()
    await assertFails(uploadString(ref(alice, 'assets/evil.png'), 'x'))
    await assertFails(uploadString(ref(alice, 'other/file.txt'), 'x'))
  })
})
