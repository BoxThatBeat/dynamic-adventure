import {
  ADVENTURE_SUBCOLLECTIONS,
  AdventureDocSchema,
  AdventureSchema,
  CharacterSchema,
  COLLECTIONS,
  ERROR_REASONS,
  OWNER_FIELD,
  USER_PRIVATE,
  RoomSchema,
  STORYBOOK_DOC_ID,
  TurnRecordSchema,
  allowlistId,
  assetIdAt,
  currentBackgroundTarget,
  type AdventureDoc,
  type TurnRecord,
  type World,
} from '@adventure/shared'
import type { DocumentReference, DocumentSnapshot, Query, QuerySnapshot, Transaction } from 'firebase-admin/firestore'
import { HttpsError } from 'firebase-functions/v2/https'
import { db } from '../firebase'
import { RATE_LIMITS, type RateLimitName } from '../config/limits'
import { consumeQuota, refundQuota } from './quota'
import { effectiveRule, takeToken, waitPhrase } from './rateLimit'

/**
 * Firestore load/save for adventures. Layout (see shared/src/firestore.ts):
 *   adventures/{id}                  AdventureDoc (engine Adventure + logSeq, lock, lastError, deletingAtMs)
 *   adventures/{id}/rooms/{roomId}   Room
 *   adventures/{id}/characters/{id}  Character
 *   adventures/{id}/turns/{n}        TurnRecord (n = log sequence)
 *   adventures/{id}/storybook/book   StorybookDoc (M15, callables/storybook.ts)
 *   adventures/{id}/assets/{hash}    AssetDoc: this adventure's pictures (M17; functions/src/images/)
 *   adventures/{id}/themes/{hash}    ThemeDoc: this adventure's character themes (M17; functions/src/music/)
 *   adventures/{id}/ttsClips/{hash}  voice clips (M17; functions/src/tts/clip.ts)
 *   adventures/{id}/recipes/{key}    Recipe: this adventure's crafting results (M17; callables/crafting.ts)
 *   users/{uid}                      { quota: { day, turns, images: { day, count }, tts: { day, count }, music, storybooks: { day, count } }, rate: { <name>: { tokens, atMs } }, lastCreatedAtMs? }
 *   users/{uid}/private/settings     SettingsDoc (owner-readable; written by updateSettings)
 * Before M17 the media caches were global and shared (`assets/`, `themes/`, `ttsClips/`,
 * `recipes/`). They are read-only now (`legacyRefs`): only adventures whose `mediaHome` is
 * `global` (created before M17) still read them, and nothing is ever written there.
 */

export const refs = {
  adventures: () => db().collection(COLLECTIONS.adventures),
  adventure: (id: string) => db().collection(COLLECTIONS.adventures).doc(id),
  user: (uid: string) => db().collection(COLLECTIONS.users).doc(uid),
  rooms: (id: string) => refs.adventure(id).collection(ADVENTURE_SUBCOLLECTIONS.rooms),
  characters: (id: string) => refs.adventure(id).collection(ADVENTURE_SUBCOLLECTIONS.characters),
  turns: (id: string) => refs.adventure(id).collection(ADVENTURE_SUBCOLLECTIONS.turns),
  /** M15: the adventure's storybook (one doc, written by the getStorybook callable). */
  storybook: (id: string) => refs.adventure(id).collection(ADVENTURE_SUBCOLLECTIONS.storybook).doc(STORYBOOK_DOC_ID),
  /** M17: the adventure's pictures. */
  assets: (adventureId: string) => refs.adventure(adventureId).collection(ADVENTURE_SUBCOLLECTIONS.assets),
  asset: (adventureId: string, id: string) => refs.assets(adventureId).doc(id),
  /** M17: the adventure's crafting results. */
  recipe: (adventureId: string, pairKey: string) => refs.adventure(adventureId).collection(ADVENTURE_SUBCOLLECTIONS.recipes).doc(pairKey),
  /** M17: the adventure's character themes. */
  theme: (adventureId: string, id: string) => refs.adventure(adventureId).collection(ADVENTURE_SUBCOLLECTIONS.themes).doc(id),
  /** M17: the adventure's voice clips. */
  ttsClip: (adventureId: string, hash: string) => refs.adventure(adventureId).collection(ADVENTURE_SUBCOLLECTIONS.ttsClips).doc(hash),
  settings: (uid: string) => refs.user(uid).collection(USER_PRIVATE.collection).doc(USER_PRIVATE.settings),
  /** Guest-list entry for an address (normalised with `allowlistId`). */
  allowlistEntry: (email: string) => db().collection(COLLECTIONS.allowlist).doc(allowlistId(email)),
  allowlist: () => db().collection(COLLECTIONS.allowlist),
  /** M19: one access request per account (server-only). */
  accessRequest: (uid: string) => db().collection(COLLECTIONS.accessRequests).doc(uid),
  accessRequests: () => db().collection(COLLECTIONS.accessRequests),
  /** M19: the request caps' counters (server-only). */
  accessMeta: () => db().collection(COLLECTIONS.accessMeta).doc('requests'),
}

/**
 * The global media caches from before M17. READ-ONLY: never pass these to a write. Only
 * adventures whose `mediaHome` is `global` (`readsLegacyMedia`) may read them.
 */
export const legacyRefs = {
  asset: (id: string) => db().collection(COLLECTIONS.assets).doc(id),
  theme: (id: string) => db().collection(COLLECTIONS.themes).doc(id),
  ttsClip: (hash: string) => db().collection(COLLECTIONS.ttsClips).doc(hash),
  recipe: (pairKey: string) => db().collection(COLLECTIONS.recipes).doc(pairKey),
}

/** An adventure from before M17: its existing media is in the global caches (read-only). */
export function readsLegacyMedia(adventure: { mediaHome?: string | null } | null | undefined): boolean {
  return (adventure?.mediaHome ?? 'global') === 'global'
}

/**
 * The owner of an adventure that exists and is not being deleted, read in `tx` when given
 * (background jobs pay with, and store under, the owner's uid). Null otherwise.
 */
export async function liveAdventureOwner(adventureId: string, tx?: Transaction): Promise<{ uid: string; mediaHome: string } | null> {
  const snap = await reader(tx).doc(refs.adventure(adventureId))
  if (!snap.exists || snap.get('deletingAtMs')) return null
  const uid = snap.get(OWNER_FIELD)
  if (typeof uid !== 'string' || !uid) return null
  return { uid, mediaHome: String(snap.get('mediaHome') ?? 'global') }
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
  // M17: a save being deleted is gone for every action (a turn in flight cannot write into it).
  if (data.deletingAtMs) throw new HttpsError('not-found', 'That adventure was deleted.')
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
    deletingAtMs: null,
  } satisfies AdventureDoc
  tx.set(refs.adventure(o.adventureId), adventure)
  if (o.record) tx.set(refs.turns(o.adventureId).doc(String(o.record.n)), o.record)
}

// ---------------------------------------------------------------- daily quota (users/{uid}.quota)

/** Start of the next UTC day (when every daily quota resets). */
export function nextUtcMidnight(nowMs: number): number {
  const d = new Date(nowMs)
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1)
}

/** "midnight UTC, in 5 h 12 min" for daily-limit messages. */
export function resetPhrase(nowMs: number): string {
  const mins = Math.max(1, Math.ceil((nextUtcMidnight(nowMs) - nowMs) / 60_000))
  const h = Math.floor(mins / 60)
  const m = mins % 60
  return `midnight UTC, in ${h ? `${h} h ` : ''}${m} min`
}

/** Inside a transaction: count one LLM action for today or throw resource-exhausted. Returns the day. */
export async function consumeQuotaTx(tx: Transaction, uid: string, nowMs: number): Promise<string> {
  const user = await tx.get(refs.user(uid))
  const q = consumeQuota(user.get('quota'), nowMs)
  if (!q.ok) {
    throw new HttpsError('resource-exhausted', `You have used all ${q.quota.turns} story turns for today. They reset at ${resetPhrase(nowMs)}. Your progress is saved.`, {
      reason: ERROR_REASONS.dailyQuota,
      resetsAtMs: nextUtcMidnight(nowMs),
    })
  }
  tx.set(refs.user(uid), { quota: q.quota }, { merge: true })
  return q.quota.day
}

/**
 * Short-window rate limit (M8): one token from the player's `name` bucket, in its own small
 * transaction at the start of a callable, or `resource-exhausted` (reason `rate_limited`,
 * `retryAfterMs`). Nothing else has happened yet when it throws, so there is nothing to refund.
 */
export async function enforceRateLimit(uid: string, name: RateLimitName, nowMs = Date.now()): Promise<void> {
  // Integration tests switch limits off (RATE_LIMITS=off) except where they test them.
  if (process.env.RATE_LIMITS === 'off') return
  // The browser e2e suite raises the burst size in the emulator only (see effectiveRule).
  const rule = effectiveRule(RATE_LIMITS[name])
  await db().runTransaction(async (tx) => {
    const ref = refs.user(uid)
    const user = await tx.get(ref)
    const res = takeToken(user.get(`rate.${name}`), nowMs, rule)
    if (!res.ok) {
      throw new HttpsError('resource-exhausted', `You're going a little fast. Try again in ${waitPhrase(res.retryAfterMs)}.`, {
        reason: ERROR_REASONS.rateLimited,
        retryAfterMs: res.retryAfterMs,
      })
    }
    tx.set(ref, { rate: { [name]: res.bucket } }, { merge: true })
  })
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
