import { randomUUID } from 'node:crypto'
import {
  AdventureSchema,
  GetStorybookRequestSchema,
  RoomSchema,
  STORYBOOK_VERSION,
  StorybookDocSchema,
  TurnRecordSchema,
  roomPictures,
  type Adventure,
  type GetStorybookResponse,
  type Room,
  type StorybookDoc,
  type TurnRecord,
} from '@adventure/shared'
import { HttpsError } from 'firebase-functions/v2/https'
import { LLM_CALLABLE_TIMEOUT_SECONDS, STORYBOOK_CLAIM_TTL_MS, STORYBOOK_POLL_MS, STORYBOOK_WAIT_MS } from '../config/limits'
import { db } from '../firebase'
import { MODEL_SECRETS, geminiForPlayer } from '../gemini/resolve'
import type { GeminiProvider } from '../gemini/types'
import { allocateStorybook, refundStorybook } from '../game/quota'
import { enforceRateLimit, nextUtcMidnight, ownedAdventure, refs, resetPhrase } from '../game/store'
import { buildStorybookInput, generateStorybook } from '../storybook/storybook'
import { ERROR_REASONS, fail, toHttpsError } from './errors'
import { playerCallable } from './player'
import { parseInput } from './util'

/**
 * The storybook of a finished adventure (M15, owner only). Written once by the model and stored
 * at `adventures/{id}/storybook/book`; every later request returns the stored book without a
 * model call.
 *
 * Exactly one model call per book, even with a double tap or two devices: a transaction claims
 * the book (status `generating` + a token) and counts it against the daily cap
 * (DAILY_STORYBOOK_LIMIT); a second request that finds a fresh claim waits for the book instead
 * of writing its own (a claim older than STORYBOOK_CLAIM_TTL_MS, from a crashed instance, is taken
 * over). If the model call fails the claim is removed and the daily count refunded, so the player
 * can simply try again. Unfinished adventures get no book: it would freeze half a story.
 */
export const getStorybook = playerCallable<GetStorybookResponse>({ secrets: MODEL_SECRETS, timeoutSeconds: LLM_CALLABLE_TIMEOUT_SECONDS }, async (request, uid, player) => {
  const input = parseInput(GetStorybookRequestSchema, request.data)
  await enforceRateLimit(uid, 'storybook')
  try {
    return await storybookFor(input.adventureId, uid, () => geminiForPlayer(player))
  } catch (err) {
    throw toHttpsError(err)
  }
})

type Claim =
  | { kind: 'ready'; adventure: Adventure; book: StorybookDoc }
  | { kind: 'wait' }
  | { kind: 'claimed'; adventure: Adventure; token: string; day: string; nowMs: number }

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** `gemini`: the provider that pays, resolved only if a book has to be written (M18). */
export async function storybookFor(adventureId: string, uid: string, gemini: () => Promise<GeminiProvider>): Promise<GetStorybookResponse> {
  const waitUntil = Date.now() + STORYBOOK_WAIT_MS
  for (;;) {
    const step = await claim(adventureId, uid, Date.now())
    if (step.kind === 'ready') return respond(adventureId, step.adventure, step.book, true)
    if (step.kind === 'claimed') return write(adventureId, uid, step, gemini)
    // Someone else is writing it (a double tap, another device): wait for theirs.
    const book = await waitForBook(adventureId, waitUntil)
    if (book) return respond(adventureId, null, book, true, uid)
    if (Date.now() >= waitUntil) throw fail('unavailable', 'Your storybook is still being written. Try again in a moment.', ERROR_REASONS.storybookBusy)
    // The other request gave up (its claim was removed or went stale): claim it ourselves.
  }
}

function claim(adventureId: string, uid: string, nowMs: number): Promise<Claim> {
  return db().runTransaction(async (tx): Promise<Claim> => {
    const doc = ownedAdventure(await tx.get(refs.adventure(adventureId)), uid)
    const adventure = AdventureSchema.parse(doc)
    if (adventure.status !== 'ended') {
      throw fail('failed-precondition', 'The storybook is written once the adventure has ended. Finish the story first.', ERROR_REASONS.notEnded)
    }
    const snap = await tx.get(refs.storybook(adventureId))
    const parsed = snap.exists ? StorybookDocSchema.safeParse(snap.data()) : null
    const book = parsed?.success ? parsed.data : null
    if (book?.status === 'ready') return { kind: 'ready', adventure, book }
    if (book?.status === 'generating' && book.claim && nowMs - book.claim.atMs < STORYBOOK_CLAIM_TTL_MS) return { kind: 'wait' }

    const user = await tx.get(refs.user(uid))
    const q = allocateStorybook(user.get('quota'), nowMs)
    if (!q.granted) {
      throw new HttpsError(
        'resource-exhausted',
        `You have had all ${q.quota.count} new storybooks written for today. More can be written from ${resetPhrase(nowMs)}; storybooks already written open as usual.`,
        { reason: ERROR_REASONS.dailyQuota, resetsAtMs: nextUtcMidnight(nowMs) },
      )
    }
    tx.set(refs.user(uid), { quota: { storybooks: q.quota } }, { merge: true })
    const token = randomUUID()
    const claimed: StorybookDoc = {
      version: STORYBOOK_VERSION,
      status: 'generating',
      claim: { token, atMs: nowMs },
      passages: [],
      source: null,
      model: null,
      logSeq: doc.logSeq,
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
    }
    tx.set(refs.storybook(adventureId), claimed)
    return { kind: 'claimed', adventure, token, day: q.quota.day, nowMs }
  })
}

async function waitForBook(adventureId: string, until: number): Promise<StorybookDoc | null> {
  while (Date.now() < until) {
    await sleep(STORYBOOK_POLL_MS)
    const snap = await refs.storybook(adventureId).get()
    const parsed = snap.exists ? StorybookDocSchema.safeParse(snap.data()) : null
    if (!parsed?.success) return null
    if (parsed.data.status === 'ready') return parsed.data
    if (!parsed.data.claim || Date.now() - parsed.data.claim.atMs >= STORYBOOK_CLAIM_TTL_MS) return null
  }
  return null
}

async function loadStory(adventureId: string): Promise<{ turns: TurnRecord[]; rooms: Record<string, Room> }> {
  const [turnsSnap, roomsSnap] = await Promise.all([refs.turns(adventureId).orderBy('n').get(), refs.rooms(adventureId).get()])
  const turns = turnsSnap.docs.flatMap((d) => {
    const parsed = TurnRecordSchema.safeParse(d.data())
    return parsed.success ? [parsed.data] : []
  })
  return { turns, rooms: await parseRooms(roomsSnap.docs) }
}

async function parseRooms(docs: { data(): unknown }[]): Promise<Record<string, Room>> {
  const rooms: Record<string, Room> = {}
  for (const d of docs) {
    const parsed = RoomSchema.safeParse(d.data())
    if (parsed.success) rooms[parsed.data.id] = parsed.data
  }
  return rooms
}

async function write(adventureId: string, uid: string, step: Extract<Claim, { kind: 'claimed' }>, gemini: () => Promise<GeminiProvider>): Promise<GetStorybookResponse> {
  try {
    const { turns, rooms } = await loadStory(adventureId)
    const input = buildStorybookInput(step.adventure, turns, rooms)
    if (!input.chapters.length) throw new HttpsError('internal', 'This adventure has no places to tell of.')
    const result = await generateStorybook(await gemini(), input, { actTitles: step.adventure.outline.acts.map((a) => a.title) })
    const ref = refs.storybook(adventureId)
    const stored = await db().runTransaction(async (tx) => {
      const [advSnap, snap] = await Promise.all([tx.get(refs.adventure(adventureId)), tx.get(ref)])
      if (!advSnap.exists || advSnap.get('deletingAtMs')) throw new HttpsError('not-found', 'That adventure does not exist.')
      const current = snap.exists ? StorybookDocSchema.safeParse(snap.data()) : null
      // Someone who took over a stale claim finished first: theirs stands.
      if (current?.success && current.data.status === 'ready') return current.data
      const book: StorybookDoc = {
        version: STORYBOOK_VERSION,
        status: 'ready',
        claim: null,
        passages: result.passages,
        source: result.source,
        model: result.model,
        logSeq: Number(advSnap.get('logSeq') ?? 0),
        createdAtMs: step.nowMs,
        updatedAtMs: Date.now(),
      }
      tx.set(ref, book)
      return book
    })
    if (result.source === 'fallback') console.warn('storybook assembled from the log', adventureId)
    return respond(adventureId, step.adventure, stored, false, uid, rooms)
  } catch (err) {
    await release(adventureId, uid, step.token, step.day)
    throw err
  }
}

/** After a failure: remove our claim (if it is still ours) and give the daily count back. */
async function release(adventureId: string, uid: string, token: string, day: string): Promise<void> {
  try {
    await db().runTransaction(async (tx) => {
      const ref = refs.storybook(adventureId)
      const [snap, user] = await Promise.all([tx.get(ref), tx.get(refs.user(uid))])
      const parsed = snap.exists ? StorybookDocSchema.safeParse(snap.data()) : null
      const ours = parsed?.success && parsed.data.status === 'generating' && parsed.data.claim?.token === token
      const q = refundStorybook(user.get('quota'), day)
      if (ours) tx.delete(ref)
      if (q) tx.set(refs.user(uid), { quota: { storybooks: q } }, { merge: true })
    })
  } catch (err) {
    console.warn('storybook release failed', adventureId, err)
  }
}

async function respond(
  adventureId: string,
  known: Adventure | null,
  book: StorybookDoc,
  cached: boolean,
  uid?: string,
  knownRooms?: Record<string, Room>,
): Promise<GetStorybookResponse> {
  const [adventure, rooms] = await Promise.all([
    known ?? refs.adventure(adventureId).get().then((s) => AdventureSchema.parse(ownedAdventure(s, uid!))),
    knownRooms ?? refs.rooms(adventureId).get().then((s) => parseRooms(s.docs)),
  ])
  return {
    storybook: {
      title: adventure.title,
      playerName: adventure.player.name,
      preset: adventure.preset,
      outcome: adventure.ending?.outcome ?? null,
      source: book.source ?? 'fallback',
      createdAtMs: book.createdAtMs,
      passages: book.passages.map((p) => ({
        roomId: p.roomId,
        roomName: p.roomName,
        text: p.text,
        pictures: rooms[p.roomId] ? roomPictures(rooms[p.roomId]!) : { portrait: [], landscape: [] },
      })),
    },
    cached,
  }
}
