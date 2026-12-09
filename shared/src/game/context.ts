import type { CastRequest, OwedCast } from './debts'
import type { DiceRoll } from './dice'
import type { Clamp, RejectionCode, ResolvedEvent } from './events'
import { Rng, type RngState } from './rng'
import type { Adventure, Orientation, World } from './state'
import { cloneJson, slugify } from './util'

/**
 * Which paid picture edits this request may ask for (M9 player settings, "Optional generation").
 * Off: the change is still recorded as text (`drawn: false`), no image request is emitted.
 */
export interface DrawOptions {
  /** Automatic wounded sprite at half health. */
  wounded: boolean
  /** scar_room background edits. */
  scenes: boolean
  /** alter_character_appearance sprite edits. */
  appearance: boolean
}

export const DRAW_ALL: DrawOptions = { wounded: true, scenes: true, appearance: true }

/** Thrown by handlers to reject the current call; the engine rolls the call back. */
export class RuleRejection extends Error {
  constructor(
    readonly code: RejectionCode,
    reason: string,
  ) {
    super(reason)
    this.name = 'RuleRejection'
  }
}

export function reject(code: RejectionCode, reason: string): never {
  throw new RuleRejection(code, reason)
}

interface Snapshot {
  world: string
  events: number
  rolls: number
  rng: RngState
  pendingTension: number
}

/**
 * Mutable working state for one engine invocation. Handlers mutate `world` (a private deep
 * copy), emit events and record clamps; the engine snapshots before each call so a rejection
 * leaves no partial effects.
 */
export class Ctx {
  world: World
  rng: Rng
  readonly events: ResolvedEvent[] = []
  readonly rolls: DiceRoll[] = []
  clamps: Clamp[] = []
  /** Set when later calls in the batch no longer make sense (player died, story ended). */
  halted: { code: RejectionCode; reason: string } | null = null
  /** Only one player combat action per batch. */
  combatActionTaken = false
  private pendingTension = 0
  private pendingTensionReasons: string[] = []

  /** Client orientation for this request; decides which background variant gets generated. */
  readonly orientation: Orientation
  /** Paid picture edits allowed by the player's settings (M9). */
  readonly draw: DrawOptions
  /** M17: characters the storyteller wrote for this turn's overdue fight or trader (startTurn only). */
  cast: OwedCast | null = null
  /** M17: the overdue fight or trader that needs a new character the storyteller has not written yet. */
  castWanted: CastRequest | null = null

  constructor(world: World, orientation: Orientation, draw: DrawOptions = DRAW_ALL) {
    this.orientation = orientation
    this.draw = draw
    this.world = cloneJson(world)
    this.rng = new Rng(this.world.adventure.rng)
  }

  get adv(): Adventure {
    return this.world.adventure
  }

  emit(event: ResolvedEvent): void {
    this.events.push(event)
    switch (event.type) {
      case 'skill_check':
      case 'flee_attempt':
        this.rolls.push(event.roll)
        break
      case 'attack':
        this.rolls.push(event.roll)
        if (event.damageRoll) this.rolls.push(event.damageRoll)
        break
      case 'combat_started':
        this.rolls.push(...event.initiative)
        break
      case 'combatant_joined':
        this.rolls.push(event.initiative)
        break
      default:
        break
    }
  }

  clamp(field: string, requested: Clamp['requested'], applied: Clamp['applied'], reason: string): void {
    this.clamps.push({ field, requested, applied, reason })
  }

  /** Queue a tension change; flushed as one `tension_changed` event per call. */
  addTension(delta: number, reason: string): void {
    if (delta === 0) return
    this.pendingTension += delta
    this.pendingTensionReasons.push(reason)
  }

  flushTension(): void {
    const delta = Math.round(this.pendingTension)
    const reasons = [...new Set(this.pendingTensionReasons)].join(', ')
    this.pendingTension = 0
    this.pendingTensionReasons = []
    if (delta === 0 || this.adv.status !== 'active') return
    const before = this.adv.tension
    const after = Math.min(100, Math.max(0, before + delta))
    if (after === before) return
    this.adv.tension = after
    this.emit({ type: 'tension_changed', summary: `Tension ${before} → ${after} (${reasons}).`, before, after, reason: reasons })
  }

  halt(code: RejectionCode, reason: string): void {
    if (!this.halted) this.halted = { code, reason }
  }

  snapshot(): Snapshot {
    return {
      world: JSON.stringify(this.world),
      events: this.events.length,
      rolls: this.rolls.length,
      rng: this.rng.toState(),
      pendingTension: this.pendingTension,
    }
  }

  restore(s: Snapshot): void {
    this.world = JSON.parse(s.world) as World
    this.events.length = s.events
    this.rolls.length = s.rolls
    this.rng = new Rng(s.rng)
    this.pendingTension = s.pendingTension
  }

  /** Final world with the advanced RNG state written back. */
  finish(): World {
    this.world.adventure.rng = this.rng.toState()
    return this.world
  }

  nextId(prefix: 'room' | 'char' | 'item', name: string): string {
    this.adv.seq += 1
    return `${prefix}-${this.adv.seq}-${slugify(name, 24)}`
  }
}
