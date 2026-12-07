import {
  ADVENTURE_SUBCOLLECTIONS,
  AdventureDocSchema,
  CharacterSchema,
  COLLECTIONS,
  RoomSchema,
  TurnRecordSchema,
  type AdventureDoc,
  type Character,
  type Room,
  type TurnRecord,
} from '@adventure/shared'
import { collection, doc, getDocs, limit, onSnapshot, orderBy, query, startAfter, where } from 'firebase/firestore'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { db } from '../firebase'

/** Log entries kept live in the story log. */
export const LOG_WINDOW = 60

export interface AdventureLive {
  status: 'loading' | 'ready' | 'missing' | 'error'
  error: string | null
  adventure: AdventureDoc | null
  room: Room | null
  /** Active characters in the current room. */
  characters: Character[]
  /** Characters defeated in the current room (drawn where they fell, M6). */
  fallen: Character[]
  /**
   * Room whose characters `characters` / `fallen` are (M10): right after a move they still hold
   * the previous room's until the new listener answers, so the scene gate waits for this to match.
   */
  castRoomId: string | null
  /** Oldest first: earlier pages the player loaded, then the live window. */
  turns: TurnRecord[]
  /** Older log entries exist before `turns[0]`. */
  hasEarlier: boolean
  earlierStatus: 'idle' | 'loading' | 'error'
  /** Load the previous page of the log (one-off read, not a listener). */
  loadEarlier: () => void
}

/** Log entries per "Show earlier" page. */
export const LOG_PAGE = 40

function parseTurns(docs: { data(): unknown }[]): TurnRecord[] {
  const list: TurnRecord[] = []
  for (const d of docs) {
    const parsed = TurnRecordSchema.safeParse(d.data())
    if (parsed.success) list.push(parsed.data)
  }
  return list
}

/**
 * Firestore listeners for one adventure: the adventure doc, its current room, characters in
 * that room and the recent log. Everything the server writes after a step shows up here.
 */
export function useAdventureLive(adventureId: string): AdventureLive {
  const [adventure, setAdventure] = useState<AdventureDoc | null>(null)
  const [status, setStatus] = useState<AdventureLive['status']>('loading')
  const [error, setError] = useState<string | null>(null)
  const [room, setRoom] = useState<Room | null>(null)
  const [characters, setCharacters] = useState<Character[]>([])
  const [fallen, setFallen] = useState<Character[]>([])
  const [castRoomId, setCastRoomId] = useState<string | null>(null)
  const [turns, setTurns] = useState<TurnRecord[]>([])
  const [earlier, setEarlier] = useState<TurnRecord[]>([])
  const [earlierStatus, setEarlierStatus] = useState<AdventureLive['earlierStatus']>('idle')
  const roomId = adventure?.currentRoomId ?? null

  // GameScreen is keyed by adventureId, so state starts fresh for each adventure.
  useEffect(() => {
    const fail = (err: Error) => {
      setError(err.message)
      setStatus('error')
    }
    const unsubAdventure = onSnapshot(
      doc(db, COLLECTIONS.adventures, adventureId),
      (snap) => {
        if (!snap.exists()) {
          setAdventure(null)
          setStatus('missing')
          return
        }
        const parsed = AdventureDocSchema.safeParse(snap.data())
        if (!parsed.success) {
          setError('This saved game could not be read.')
          setStatus('error')
          return
        }
        setAdventure(parsed.data)
        setStatus('ready')
      },
      fail,
    )
    const unsubTurns = onSnapshot(
      query(collection(db, COLLECTIONS.adventures, adventureId, ADVENTURE_SUBCOLLECTIONS.turns), orderBy('n', 'desc'), limit(LOG_WINDOW)),
      (snap) => setTurns(parseTurns(snap.docs).reverse()),
      fail,
    )
    return () => {
      unsubAdventure()
      unsubTurns()
    }
  }, [adventureId])

  useEffect(() => {
    if (!roomId) return
    const base = [db, COLLECTIONS.adventures, adventureId] as const
    // A listener error (lost permission, deleted save) shows the error screen with a way back.
    const fail = (err: Error) => {
      console.warn('room listener failed', err)
      setError(err.message)
      setStatus('error')
    }
    const unsubRoom = onSnapshot(doc(...base, ADVENTURE_SUBCOLLECTIONS.rooms, roomId), (snap) => {
      const parsed = RoomSchema.safeParse(snap.data())
      setRoom(parsed.success ? parsed.data : null)
    }, fail)
    const unsubChars = onSnapshot(query(collection(...base, ADVENTURE_SUBCOLLECTIONS.characters), where('roomId', '==', roomId)), (snap) => {
      const list: Character[] = []
      const down: Character[] = []
      for (const d of snap.docs) {
        const parsed = CharacterSchema.safeParse(d.data())
        if (parsed.success && parsed.data.status === 'active') list.push(parsed.data)
        else if (parsed.success && parsed.data.status === 'defeated') down.push(parsed.data)
      }
      setCharacters(list.sort((a, b) => a.id.localeCompare(b.id)))
      setFallen(down.sort((a, b) => a.id.localeCompare(b.id)))
      setCastRoomId(roomId)
    }, fail)
    return () => {
      unsubRoom()
      unsubChars()
    }
  }, [adventureId, roomId])

  const all = useMemo(() => {
    const live = new Set(turns.map((t) => t.n))
    return [...earlier.filter((t) => !live.has(t.n)), ...turns]
  }, [earlier, turns])
  const oldest = all[0]?.n ?? 0

  const loadEarlier = useCallback(() => {
    if (oldest <= 0 || earlierStatus === 'loading') return
    setEarlierStatus('loading')
    getDocs(query(collection(db, COLLECTIONS.adventures, adventureId, ADVENTURE_SUBCOLLECTIONS.turns), orderBy('n', 'desc'), startAfter(oldest), limit(LOG_PAGE))).then(
      (snap) => {
        const page = parseTurns(snap.docs).reverse()
        setEarlier((cur) => [...page, ...cur])
        setEarlierStatus('idle')
      },
      (err: unknown) => {
        console.warn('could not load earlier log entries', err)
        setEarlierStatus('error')
      },
    )
  }, [adventureId, oldest, earlierStatus])

  return {
    status,
    error,
    adventure,
    room: room && room.id === roomId ? room : null,
    characters,
    fallen,
    castRoomId,
    turns: all,
    hasEarlier: oldest > 0,
    earlierStatus,
    loadEarlier,
  }
}
