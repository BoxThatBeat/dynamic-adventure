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
import { collection, doc, limit, onSnapshot, orderBy, query, where } from 'firebase/firestore'
import { useEffect, useState } from 'react'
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
  /** Oldest first. */
  turns: TurnRecord[]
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
  const [turns, setTurns] = useState<TurnRecord[]>([])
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
      (snap) => {
        const list: TurnRecord[] = []
        for (const d of snap.docs) {
          const parsed = TurnRecordSchema.safeParse(d.data())
          if (parsed.success) list.push(parsed.data)
        }
        setTurns(list.reverse())
      },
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
    const unsubRoom = onSnapshot(doc(...base, ADVENTURE_SUBCOLLECTIONS.rooms, roomId), (snap) => {
      const parsed = RoomSchema.safeParse(snap.data())
      setRoom(parsed.success ? parsed.data : null)
    })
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
    })
    return () => {
      unsubRoom()
      unsubChars()
    }
  }, [adventureId, roomId])

  return { status, error, adventure, room: room && room.id === roomId ? room : null, characters, fallen, turns }
}
