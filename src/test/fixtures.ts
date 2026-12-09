import { HOTBAR_SIZE, type AdventureDoc, type Gate, type Objective, type TurnRecord } from '@adventure/shared'

/** A minimal valid AdventureDoc for component tests (no engine needed). */
export function adventureDoc(overrides: Partial<AdventureDoc> = {}): AdventureDoc {
  return {
    schemaVersion: 1,
    ownerUid: 'user-1',
    title: 'The Sunken Bell',
    preset: 'fantasy',
    premise: '',
    artStyle: 'painterly',
    artStyleId: null,
    mediaHome: 'adventure',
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
      growth: [],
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
    deletingAtMs: null,
    lastError: null,
    thumbnailAssetId: null,
    objectives: [],
    pacingProfile: 'long',
    encounters: [],
    firstVisits: [],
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

/** One objective step (M11). */
export function gate(id: string, label: string, overrides: Partial<Gate> = {}): Gate {
  return { id, type: 'reach_room', label, item: null, room: { kind: 'room', name: label, id: null }, character: null, level: null, state: 'open', doneTurn: null, ...overrides }
}

/** A main quest (M11) with two steps in act 1; override anything. */
export function objective(overrides: Partial<Objective> = {}): Objective {
  return {
    id: 'obj-1',
    kind: 'primary',
    title: 'Ring the sunken bell',
    description: 'The bell must ring before the tide turns.',
    status: 'active',
    act: 1,
    steps: [
      { act: 1, gates: [gate('g1', 'Find the bell rope', { state: 'done', doneTurn: 2 }), gate('g2', 'Reach the bell tower')], completedTurn: null },
      { act: 2, gates: [gate('g3', 'Win the keeper over')], completedTurn: null },
      { act: 3, gates: [], completedTurn: null },
    ],
    reward: null,
    giverCharacterId: null,
    failConditions: [{ type: 'character_dies', character: { kind: 'character', name: 'Mira', id: 'char-1-mira' }, label: 'Keep Mira alive: if they fall, the quest is lost.' }],
    closedReason: null,
    createdTurn: 0,
    lastProgressTurn: 2,
    closedTurn: null,
    ...overrides,
  }
}
