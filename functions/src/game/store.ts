import {
  ADVENTURE_SUBCOLLECTIONS,
  AdventureDocSchema,
  AdventureSchema,
  CharacterSchema,
  COLLECTIONS,
  OWNER_FIELD,
  RoomSchema,
  TurnRecordSchema,
  assetIdAt,
  currentBackgroundTarget,
  type AdventureDoc,
  type TurnRecord,
  type World,
} from '@adventure/shared'
import type { DocumentReference, DocumentSnapshot, Query, QuerySnapshot, Transaction } from 'firebase-admin/firestore'
import { HttpsError } from 'firebase-functions/v2/https'
import { db } from '../firebase'
import { consumeQuota, refundQuota } from './quota'

/**
 * Firestore load/save for adventures. Layout (see shared/src/firestore.ts):
 *   adventures/{id}                  AdventureDoc (engine Adventure + logSeq, lock, lastError)
 *   adventures/{id}/rooms/{roomId}   Room
 *   adventures/{id}/characters/{id}  Character
 *   adventures/{id}/turns/{n}        TurnRecord (n = log sequence)
 *   users/{uid}                      { quota: { day, turns, images: { day, count } }, lastCreatedAtMs? }
 *   assets/{hash}                    AssetDoc (global image cache, M3: functions/src/images/)
 *   recipes/{pairKey}                Recipe (global crafting cache, M5: callables/crafting.ts)
 */

export const refs = {
  adventures: () => db().collection(COLLECTIONS.adventures),
  adventure: (id: string) => db().collection(COLLECTIONS.adventures).doc(id),
  user: (uid: string) => db().collection(COLLECTIONS.users).doc(uid),
  rooms: (id: string) => refs.adventure(id).collection(ADVENTURE_SUBCOLLECTIONS.rooms),
  characters: (id: string) => refs.adventure(id).collection(ADVENTURE_SUBCOLLECTIONS.characters),
  turns: (id: string) => refs.adventure(id).collection(ADVENTURE_SUBCOLLECTIONS.turns),
  assets: () => db().collection(COLLECTIONS.assets),
  asset: (id: string) => db().collection(COLLECTIONS.assets).doc(id),
  recipe: (pairKey: string) => db().collection(COLLECTIONS.recipes).doc(pairKey),
}

/** Reads through a transaction when given one. */
function reader(tx?: Transaction) {
  return {
    doc: (ref: DocumentReference): Promise<DocumentSnapshot> => (tx ? tx.get(ref) : ref.get()),
    query: (q: Query): Promise<QuerySnapshot> => (tx ? tx.get(q) : q.get()),
  }
}

/** Existence + ownership only (works even if the rest of the doc is unreadable). */
export function assertOwner(snap: DocumentSnapshot, uid: string): Record<string, unknown> {
  if (!snap.exists) throw new HttpsError('not-found', 'That adventure does not exist.')
  const data = snap.data() as Record<string, unknown>
  if (data[OWNER_FIELD] !== uid) throw new HttpsError('permission-denied', 'That adventure belongs to someone else.')
  return data
}

/** Parse an adventure snapshot and check the caller owns it. */
export function ownedAdventure(snap: DocumentSnapshot, uid: string): AdventureDoc {
  const data = assertOwner(snap, uid)
  const parsed = AdventureDocSchema.safeParse(data)
  if (!parsed.success) {
    console.error('adventure doc failed validation', snap.id, parsed.error.issues.slice(0, 5))
    throw new HttpsError('internal', 'This saved game could not be read.')
  }
  return parsed.data
}

export function lockActive(doc: AdventureDoc, nowMs: number, ttlMs: number): boolean {
  return !!doc.lock && nowMs - doc.lock.startedAtMs < ttlMs
}

/** Load adventure + all rooms + all characters. The caller must already have checked ownership. */
export async function loadWorld(adventureId: string, doc: AdventureDoc, tx?: Transaction): Promise<World> {
  const r = reader(tx)
  const [rooms, characters] = await Promise.all([r.query(refs.rooms(adventureId)), r.query(refs.characters(adventureId))])
  const world: World = { adventure: AdventureSchema.parse(doc), rooms: {}, characters: {} }
  try {
    for (const d of rooms.docs) world.rooms[d.id] = RoomSchema.parse(d.data())
    for (const d of characters.docs) world.characters[d.id] = CharacterSchema.parse(d.data())
  } catch (err) {
    console.error('world doc failed validation', adventureId, err)
    throw new HttpsError('internal', 'This saved game could not be read.')
  }
  if (!world.rooms[world.adventure.currentRoomId]) throw new HttpsError('internal', 'This saved game is missing its current room.')
  return world
}

export async function loadOwnedWorld(adventureId: string, uid: string, tx?: Transaction): Promise<{ doc: AdventureDoc; world: World }> {
  const snap = await reader(tx).doc(refs.adventure(adventureId))
  const doc = ownedAdventure(snap, uid)
  return { doc, world: await loadWorld(adventureId, doc, tx) }
}

/** Most recent log entries, oldest first. */
export async function loadRecentTurns(adventureId: string, limit: number): Promise<TurnRecord[]> {
  const snap = await refs.turns(adventureId).orderBy('n', 'desc').limit(limit).get()
  const out: TurnRecord[] = []
  for (const d of snap.docs) {
    const parsed = TurnRecordSchema.safeParse(d.data())
    if (parsed.success) out.push(parsed.data)
  }
  return out.reverse()
}

/** Which documents differ between two worlds (by JSON comparison). */
export function changedDocs(before: World | null, after: World): { adventure: boolean; rooms: string[]; characters: string[] } {
  const diff = <T>(a: Record<string, T> | undefined, b: Record<string, T>) =>
    Object.keys(b).filter((id) => !a || JSON.stringify(a[id]) !== JSON.stringify(b[id]))
  return {
    adventure: !before || JSON.stringify(before.adventure) !== JSON.stringify(after.adventure),
    rooms: diff(before?.rooms, after.rooms),
    characters: diff(before?.characters, after.characters),
  }
}

export interface SaveOptions {
  adventureId: string
  /** World as loaded (null for a new adventure: everything is written). */
  before: World | null
  after: World
  /** Fields only the server manages; written with the adventure doc. */
  meta: Pick<AdventureDoc, 'logSeq' | 'lock' | 'lastError'> & { title?: string }
  /** Set updatedAtMs ("last played"); false for bookkeeping writes. */
  touch: number | false
  record?: TurnRecord
}

/** Current room's shown background (landscape preferred: save cards are wide), for the saves screen. */
export function thumbnailAssetId(world: World): string | null {
  const room = world.rooms[world.adventure.currentRoomId]
  if (!room) return null
  for (const o of ['landscape', 'portrait'] as const) {
    const target = currentBackgroundTarget(room, o)
    const id = target ? assetIdAt(world, target) : null
    if (id) return id
  }
  return null
}

/** Queue all writes for a save on a transaction. Call after every read in that transaction. */
export function saveWorld(tx: Transaction, o: SaveOptions): void {
  const changed = changedDocs(o.before, o.after)
  for (const id of changed.rooms) tx.set(refs.rooms(o.adventureId).doc(id), o.after.rooms[id]!)
  for (const id of changed.characters) tx.set(refs.characters(o.adventureId).doc(id), o.after.characters[id]!)
  const adventure = {
    ...o.after.adventure,
    ...(o.meta.title ? { title: o.meta.title } : {}),
    ...(o.touch !== false ? { updatedAtMs: o.touch } : {}),
    logSeq: o.meta.logSeq,
    lock: o.meta.lock,
    lastError: o.meta.lastError,
    thumbnailAssetId: thumbnailAssetId(o.after),
  } satisfies AdventureDoc
  tx.set(refs.adventure(o.adventureId), adventure)
  if (o.record) tx.set(refs.turns(o.adventureId).doc(String(o.record.n)), o.record)
}

// ---------------------------------------------------------------- daily quota (users/{uid}.quota)

/** Inside a transaction: count one LLM action for today or throw resource-exhausted. Returns the day. */
export async function consumeQuotaTx(tx: Transaction, uid: string, nowMs: number): Promise<string> {
  const user = await tx.get(refs.user(uid))
  const q = consumeQuota(user.get('quota'), nowMs)
  if (!q.ok) {
    throw new HttpsError('resource-exhausted', `You have used all ${q.quota.turns} turns for today. Come back tomorrow (resets at midnight UTC).`, {
      reason: 'daily_quota',
    })
  }
  tx.set(refs.user(uid), { quota: q.quota }, { merge: true })
  return q.quota.day
}

/** Give one action back after a failure (best effort, same UTC day only). */
export async function refundQuotaFor(uid: string, day: string): Promise<void> {
  try {
    await db().runTransaction(async (tx) => {
      const user = await tx.get(refs.user(uid))
      const q = refundQuota(user.get('quota'), day)
      if (q) tx.set(refs.user(uid), { quota: q }, { merge: true })
    })
  } catch (err) {
    console.warn('quota refund failed', uid, err)
  }
}
