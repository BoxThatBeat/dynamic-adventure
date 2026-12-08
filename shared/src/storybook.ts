import { z } from 'zod'
import { EndingOutcomeSchema, IdSchema, PresetSchema, type Adventure, type Room } from './game/state'
import type { TurnRecord } from './game/turn'

/**
 * The storybook (M15, replaces the M7 postcard): a finished adventure retold in prose by the
 * model, one passage per place the player reached, in the order they first reached it, with
 * that place's picture beside its passage.
 *
 * Stored once per adventure at `adventures/{id}/storybook/book` (written only by the
 * `getStorybook` callable; the owner may read it like every other adventure subcollection).
 * Pictures are not stored with it: they are looked up from the room docs on every request
 * (`roomPictures`), so a picture drawn later (the other orientation) is used too. The
 * storybook never asks for a new picture.
 */

export const STORYBOOK_VERSION = 1
export const STORYBOOK_DOC_ID = 'book'
/** One passage per place: the world holds at most MAX_ROOMS (40); firstVisits at most 80. */
export const MAX_STORYBOOK_PASSAGES = 80
/** Longest passage kept (the model is asked for about 60–180 words). */
export const MAX_PASSAGE_CHARS = 2400

export const StorybookSourceSchema = z.enum(['model', 'fallback'])
export type StorybookSource = z.infer<typeof StorybookSourceSchema>

export const StorybookPassageSchema = z.object({
  roomId: IdSchema,
  /** The place's name when the book was written (headings and picture alt text). */
  roomName: z.string().min(1).max(60),
  text: z.string().min(1).max(MAX_PASSAGE_CHARS),
  /** Written from the stored narration because the model's passage was missing or unusable. */
  filled: z.boolean(),
})
export type StorybookPassage = z.infer<typeof StorybookPassageSchema>

/** `adventures/{id}/storybook/book`. */
export const StorybookDocSchema = z.object({
  version: z.int(),
  /** generating: one request holds `claim` and is writing it; ready: final, never changes. */
  status: z.enum(['generating', 'ready']),
  claim: z.object({ token: z.string(), atMs: z.number() }).nullable(),
  passages: z.array(StorybookPassageSchema).max(MAX_STORYBOOK_PASSAGES),
  /** model: the model's retelling (gaps filled from the log); fallback: assembled from the log alone. */
  source: StorybookSourceSchema.nullable(),
  model: z.string().nullable(),
  /** The adventure's log length it was written from. */
  logSeq: z.int().min(0),
  createdAtMs: z.number(),
  updatedAtMs: z.number(),
})
export type StorybookDoc = z.infer<typeof StorybookDocSchema>

/** Background asset ids of a room per orientation, the picture to prefer first. */
export const StorybookPicturesSchema = z.object({
  portrait: z.array(z.string()).max(64),
  landscape: z.array(z.string()).max(64),
})
export type StorybookPictures = z.infer<typeof StorybookPicturesSchema>

export const GetStorybookRequestSchema = z.object({ adventureId: z.string().min(1).max(128).regex(/^[A-Za-z0-9_-]+$/, 'invalid adventure id') }).strict()
export type GetStorybookRequest = z.infer<typeof GetStorybookRequestSchema>

export const GetStorybookResponseSchema = z.object({
  storybook: z.object({
    title: z.string(),
    playerName: z.string(),
    preset: PresetSchema,
    outcome: EndingOutcomeSchema.nullable(),
    source: StorybookSourceSchema,
    createdAtMs: z.number(),
    passages: z.array(
      StorybookPassageSchema.pick({ roomId: true, roomName: true, text: true }).extend({ pictures: StorybookPicturesSchema }),
    ),
  }),
  /** True when it came from the stored book (no model call was made for this request). */
  cached: z.boolean(),
})
export type GetStorybookResponse = z.infer<typeof GetStorybookResponseSchema>
export type StorybookView = GetStorybookResponse['storybook']
export type StorybookViewPassage = StorybookView['passages'][number]

// ---------------------------------------------------------------- visit order

export interface StoryVisit {
  roomId: string
  /** Log entry (`turns/{n}`) in which the player first stood there; null if only known otherwise. */
  n: number | null
  /** Story turn of that first visit (for ordering places known only from firstVisits / room docs). */
  turn: number
}

type VisitRoom = Pick<Room, 'id' | 'visits' | 'createdTurn'>

/**
 * Every place the player reached, once each, in the order they first reached it.
 *
 * The turn log is the main source (it is what the retelling is written from, and saves from
 * before M13 have nothing else): the starting room, then every `moved` (fleeing moves too) and
 * `checkpoint_restored`. M13's `adventure.firstVisits` and rooms with `visits > 0` fill in any
 * place the log does not show (a damaged or partly unreadable log), placed by story turn. Only
 * rooms that still exist are kept. Deterministic for the same input.
 */
export function storyVisits(
  adventure: Pick<Adventure, 'firstVisits' | 'currentRoomId'>,
  turns: readonly TurnRecord[],
  rooms: Readonly<Record<string, VisitRoom>>,
): StoryVisit[] {
  const out: StoryVisit[] = []
  const seen = new Set<string>()
  const exists = (id: string) => !!rooms[id]
  const add = (roomId: string, n: number | null, turn: number) => {
    if (seen.has(roomId) || !exists(roomId)) return
    seen.add(roomId)
    out.push({ roomId, n, turn })
  }
  /** Insert a place known without a log entry before the first visit that came later. */
  const insert = (roomId: string, turn: number) => {
    if (seen.has(roomId) || !exists(roomId)) return
    seen.add(roomId)
    const at = out.findIndex((v) => v.turn > turn)
    const visit = { roomId, n: null, turn }
    if (at < 0) out.push(visit)
    else out.splice(at, 0, visit)
  }

  let current: string | null = null
  for (const t of [...turns].sort((a, b) => a.n - b.n)) {
    for (const e of t.events) {
      if (e.type === 'room_created' && e.fromRoomId === null && current === null) current = e.roomId
      else if (e.type === 'moved') current = e.toRoomId
      else if (e.type === 'checkpoint_restored') current = e.roomId
      else continue
      add(current, t.n, t.storyTurn)
    }
  }
  for (const v of adventure.firstVisits ?? []) insert(v.roomId, v.turn)
  const visited = Object.values(rooms)
    .filter((r) => r.visits > 0)
    .sort((a, b) => a.createdTurn - b.createdTurn || a.id.localeCompare(b.id))
  for (const r of visited) insert(r.id, r.createdTurn)
  if (!out.length && exists(adventure.currentRoomId)) out.push({ roomId: adventure.currentRoomId, n: null, turn: 0 })
  return out
}

export interface StoryChapter {
  roomId: string
  /** Log entries told in this chapter, oldest first: from the first visit of this place up to
   * the first visit of the next new place (returns to earlier places included, so the story
   * stays in order). A place known only without a log entry has none. */
  entries: TurnRecord[]
}

/**
 * The story split into one chapter per place (`storyVisits` order). Entries before the first
 * place's own entry (none in a normal log) go to the first chapter.
 */
export function storyChapters(
  adventure: Pick<Adventure, 'firstVisits' | 'currentRoomId'>,
  turns: readonly TurnRecord[],
  rooms: Readonly<Record<string, VisitRoom>>,
): StoryChapter[] {
  const visits = storyVisits(adventure, turns, rooms)
  const chapters: StoryChapter[] = visits.map((v) => ({ roomId: v.roomId, entries: [] }))
  if (!chapters.length) return chapters
  const starts = visits.flatMap((v, i) => (v.n === null ? [] : [{ n: v.n, i }])).sort((a, b) => a.n - b.n)
  for (const t of [...turns].sort((a, b) => a.n - b.n)) {
    let index = starts.length ? starts[0]!.i : 0
    for (const s of starts) if (s.n <= t.n) index = s.i
    chapters[index]!.entries.push(t)
  }
  return chapters
}

// ---------------------------------------------------------------- pictures

/**
 * A room's picture in its final state, per orientation, newest link first: the background
 * with every drawn scar (the last edit), then each earlier link down to the base, so a scar
 * edit that failed falls back to the room as it looked before it. Empty for an orientation that
 * was never drawn.
 */
export function roomPictures(room: Pick<Room, 'background'>): StorybookPictures {
  const chain = (o: 'portrait' | 'landscape') => {
    const v = room.background.variants[o]
    if (!v) return []
    const ids = [...v.scars.map((s) => s.assetId).reverse(), v.assetId].filter((id): id is string => !!id)
    return [...new Set(ids)]
  }
  return { portrait: chain('portrait'), landscape: chain('landscape') }
}
