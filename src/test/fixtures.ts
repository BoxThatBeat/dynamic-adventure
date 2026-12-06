import { HOTBAR_SIZE, type AdventureDoc, type TurnRecord } from '@adventure/shared'

/** A minimal valid AdventureDoc for component tests (no engine needed). */
export function adventureDoc(overrides: Partial<AdventureDoc> = {}): AdventureDoc {
  return {
    schemaVersion: 1,
    ownerUid: 'user-1',
    title: 'The Sunken Bell',
    preset: 'fantasy',
    premise: '',
    artStyle: 'painterly',
    outline: { acts: [1, 2, 3].map((i) => ({ title: `Act ${i}`, summary: '', goal: '', beats: [] })) },
    act: 1,
    turn: 3,
    actStartedTurn: 0,
    tension: 10,
    player: {
      name: 'Traveller',
      stats: { maxHp: 20, hp: 14, might: 1, agility: 1, wits: 1, armor: 0, damage: { count: 1, sides: 3, bonus: 0 } },
      hotbar: Array.from({ length: HOTBAR_SIZE }, () => null),
      gold: 10,
      deaths: 0,
    },
    currentRoomId: 'room-1-square',
    previousRoomId: null,
    combat: null,
    checkpoint: null,
    status: 'active',
    ending: null,
    rng: { seed: 's', state: [1, 2, 3, 4], draws: 0 },
    checkSucceededTurn: null,
    themesRequested: 0,
    seq: 1,
    createdAtMs: 1,
    updatedAtMs: Date.now() - 5 * 60_000,
    logSeq: 4,
    lock: null,
    lastError: null,
    thumbnailAssetId: null,
    ...overrides,
  }
}

export function turnRecord(n: number, overrides: Partial<TurnRecord> = {}): TurnRecord {
  return {
    n,
    storyTurn: n,
    input: { kind: 'text', text: `input ${n}`, ref: null, to: null, item: null },
    orientation: 'portrait',
    narration: `narration ${n}`,
    events: [],
    rolls: [],
    outcomes: [],
    act: 1,
    tension: 10,
    createdAtMs: n,
    ...overrides,
  }
}
