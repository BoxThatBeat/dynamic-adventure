import { randomUUID } from 'node:crypto'
import { COLLECTIONS, type KeySummary } from '@adventure/shared'
import { z } from 'zod'
import { db } from '../firebase'
import { BYOK_ALGORITHM, ByokConfigError, openKey, sealKey } from './crypto'

/**
 * `byokKeys/{uid}` (M18): one record per player who brought their own Gemini key. Server-only
 * (firestore.rules denies every client read and write; the rules only read `status` through
 * get()). The key is stored only encrypted (`iv`, `ct`, `tag`: crypto.ts); next to it, nothing
 * secret: the last 4 characters, times, status, a random `keyId` (so a status change made for an
 * old key never lands on its replacement) and the last problem seen.
 */
export const KeyRecordSchema = z.object({
  v: z.number(),
  alg: z.literal(BYOK_ALGORITHM),
  iv: z.string(),
  ct: z.string(),
  tag: z.string(),
  keyId: z.string(),
  last4: z.string().max(4),
  addedAtMs: z.number(),
  lastValidatedAtMs: z.number(),
  status: z.enum(['valid', 'invalid']),
  statusAtMs: z.number(),
  problem: z.enum(['free_tier', 'billing', 'quota', 'denied']).nullable(),
  problemAtMs: z.number().nullable(),
  /**
   * M19: the verified address the key was added under, so revoking an entry made with the script
   * (which carries no uid) still finds and deletes the key. Absent on M18 records.
   */
  email: z.string().nullable().optional(),
})
export type KeyRecord = z.infer<typeof KeyRecordSchema>
export type KeyTrouble = 'invalid' | NonNullable<KeyRecord['problem']>

export const keyRef = (uid: string) => db().collection(COLLECTIONS.byokKeys).doc(uid)
export const attemptsRef = (uid: string) => db().collection(COLLECTIONS.byokAttempts).doc(uid)

export function parseKeyRecord(data: unknown): KeyRecord | null {
  const parsed = KeyRecordSchema.safeParse(data)
  return parsed.success ? parsed.data : null
}

export function summaryOf(record: KeyRecord): KeySummary {
  return { last4: record.last4, addedAtMs: record.addedAtMs, lastValidatedAtMs: record.lastValidatedAtMs, status: record.status, problem: record.problem }
}

/** What the access guard needs to know (no decryption): injectable so unit tests stay off Firestore. */
export type KeyLookup = (uid: string) => Promise<KeySummary | null>

const firestoreKeyLookup: KeyLookup = async (uid) => {
  const record = parseKeyRecord((await keyRef(uid).get()).data())
  return record ? summaryOf(record) : null
}

let keyLookup: KeyLookup = firestoreKeyLookup

/** Tests only: replace the lookup (`null` restores Firestore). */
export function setKeyLookup(fn: KeyLookup | null): void {
  keyLookup = fn ?? firestoreKeyLookup
}

export function lookupKey(uid: string): Promise<KeySummary | null> {
  return keyLookup(uid)
}

/**
 * The stored record, decrypted. Null if there is none. A record that cannot be opened (the
 * encryption secret was changed, or the record was tampered with) is marked invalid, so the player
 * is asked for their key again, and comes back with `apiKey: null`. A missing secret is a
 * configuration error and is thrown (nothing is marked).
 */
export async function loadKey(uid: string): Promise<{ record: KeyRecord; apiKey: string | null } | null> {
  const record = parseKeyRecord((await keyRef(uid).get()).data())
  if (!record) return null
  try {
    return { record, apiKey: openKey(record, uid) }
  } catch (err) {
    if (err instanceof ByokConfigError) throw err
    // Never log the record or the error object (it could carry buffers); the name is enough.
    console.error('stored Gemini key could not be decrypted; marking it invalid', { uid, error: err instanceof Error ? err.name : 'unknown' })
    await noteKeyTrouble(uid, record.keyId, 'invalid')
    return { record: { ...record, status: 'invalid' }, apiKey: null }
  }
}

/**
 * Store (replace) a key Google has just accepted. The plaintext goes only into `sealKey`. M19: in
 * one transaction with `guard`, which re-checks that the caller may still hold a key (a revoke
 * that landed while Google was being asked must win: then nothing is stored).
 */
export async function saveKey(
  uid: string,
  apiKey: string,
  nowMs: number,
  email: string | null = null,
  guard?: (tx: FirebaseFirestore.Transaction) => Promise<void>,
): Promise<KeySummary> {
  const record: KeyRecord = {
    ...sealKey(apiKey, uid),
    alg: BYOK_ALGORITHM,
    keyId: randomUUID(),
    last4: apiKey.slice(-4),
    addedAtMs: nowMs,
    lastValidatedAtMs: nowMs,
    status: 'valid',
    statusAtMs: nowMs,
    problem: null,
    problemAtMs: null,
    email,
  }
  await db().runTransaction(async (tx) => {
    if (guard) await guard(tx)
    tx.set(keyRef(uid), record)
  })
  return summaryOf(record)
}

/**
 * M19 (revoke): inside a transaction, find every stored key of this person: the record of `uid`
 * (an entry tied to an account) and any record added under `email` (entries made with the
 * script). Reads only; the caller deletes the returned refs after its other reads.
 */
export async function keysOf(tx: FirebaseFirestore.Transaction, who: { uid: string | null; email: string }): Promise<FirebaseFirestore.DocumentReference[]> {
  const found = new Map<string, FirebaseFirestore.DocumentReference>()
  const byEmail = await tx.get(db().collection(COLLECTIONS.byokKeys).where('email', '==', who.email))
  for (const doc of byEmail.docs) found.set(doc.id, doc.ref)
  if (who.uid) {
    const own = await tx.get(keyRef(who.uid))
    if (own.exists) found.set(own.id, own.ref)
  }
  return [...found.values()]
}

/** Delete the record. True if there was one. */
export async function deleteKey(uid: string): Promise<boolean> {
  const ref = keyRef(uid)
  return db().runTransaction(async (tx) => {
    const snap = await tx.get(ref)
    if (!snap.exists) return false
    tx.delete(ref)
    return true
  })
}

/**
 * Record what a failed call said about the key: `invalid` takes access away (status), the others
 * are remembered as `problem` (shown in settings; `free_tier` also skips doomed picture and music
 * calls for a while). Only if the record still holds the same key. Best effort, never throws.
 */
export async function noteKeyTrouble(uid: string, keyId: string, trouble: KeyTrouble, nowMs = Date.now()): Promise<void> {
  try {
    await db().runTransaction(async (tx) => {
      const ref = keyRef(uid)
      const record = parseKeyRecord((await tx.get(ref)).data())
      if (!record || record.keyId !== keyId) return
      if (trouble === 'invalid') {
        if (record.status !== 'invalid') tx.update(ref, { status: 'invalid', statusAtMs: nowMs })
      } else if (record.problem !== trouble || !record.problemAtMs || nowMs - record.problemAtMs > 60_000) {
        tx.update(ref, { problem: trouble, problemAtMs: nowMs })
      }
    })
  } catch (err) {
    console.warn('could not record a Gemini key problem', { uid, trouble, error: err instanceof Error ? err.name : 'unknown' })
  }
}

/** A picture or theme worked again: forget a remembered problem (billing was turned on). */
export async function clearKeyProblem(uid: string, keyId: string, nowMs = Date.now()): Promise<void> {
  try {
    await db().runTransaction(async (tx) => {
      const ref = keyRef(uid)
      const record = parseKeyRecord((await tx.get(ref)).data())
      if (record && record.keyId === keyId && record.problem) tx.update(ref, { problem: null, problemAtMs: null, lastValidatedAtMs: nowMs })
    })
  } catch {
    // Best effort.
  }
}
