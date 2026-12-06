import {
  MAX_DEATHS,
  budgetFor,
  charactersInRoom,
  currentRoom,
  getPacing,
  trustEffects,
  truncate,
  type Character,
  type Item,
  type ResolvedEvent,
  type TurnRecord,
  type World,
} from '@adventure/shared'
import { pacingGuidance, wrapPlayerInput } from './prompts'

/**
 * Builds the compact text context the orchestrator sees each turn. Ids are always shown so
 * the model can reference them in tool calls. The format is plain text with stable line
 * shapes (the emulator demo storyteller parses a few of them: see demoStoryteller.ts).
 */

function dice(d: { count: number; sides: number; bonus: number }): string {
  return `${d.count}d${d.sides}${d.bonus ? (d.bonus > 0 ? `+${d.bonus}` : d.bonus) : ''}`
}

export function describeItem(it: Item): string {
  const a = it.attributes
  const bits: string[] = [it.class]
  if (it.tags.length) bits.push(`tags ${it.tags.join(',')}`)
  if (a.damage) bits.push(`damage ${dice(a.damage)}`)
  if (a.attackBonus) bits.push(`attack +${a.attackBonus}`)
  if (a.armor) bits.push(`armour ${a.armor}`)
  if (a.heal) bits.push(`heals ${a.heal}`)
  if (a.uses !== null) bits.push(`uses ${a.uses}`)
  if (a.keyId) bits.push(`key ${a.keyId}`)
  if (a.value) bits.push(`value ${a.value}`)
  return `${it.id} "${it.name}" — ${bits.join('; ')}`
}

export function describeCharacter(c: Character): string {
  const t = trustEffects(c.trust, c.hostile)
  const s = c.stats
  const lines = [
    `- ${c.id} "${c.name}": ${c.role}${c.hostile ? ', HOSTILE' : ''}, HP ${s.hp}/${s.maxHp}, might ${s.might} agility ${s.agility} wits ${s.wits} armour ${s.armor}, damage ${dice(s.damage)}`,
    `  ${c.attributes.species}; personality: ${c.attributes.personality}; goal: ${c.attributes.goal}`,
    `  trust ${t.trust} (${t.tier}): ${t.willingness} to help, prices x${t.priceModifier}, tone: ${t.toneHint}`,
  ]
  if (c.memory) lines.push(`  remembers: ${truncate(c.memory, 400)}`)
  if (c.inventory.length) lines.push(`  carries: ${c.inventory.map((it) => `${it.id} "${it.name}"`).join(', ')}`)
  return lines.join('\n')
}

/** Events worth telling the model about at turn start (forced act changes etc.). */
function startNotes(events: readonly ResolvedEvent[]): string[] {
  return events
    .filter((e) => e.type !== 'turn_started' && e.type !== 'tension_changed' && e.type !== 'image_requested')
    .map((e) => `- ${e.summary}`)
}

function recentLines(recent: readonly TurnRecord[]): string[] {
  return recent.map((t) => {
    const who = t.input.kind === 'system' ? 'opening' : t.input.kind === 'action' ? `action "${truncate(t.input.text, 120)}"` : `player "${truncate(t.input.text, 200)}"`
    return `- [turn ${t.storyTurn}] ${who} → ${truncate(t.narration, 300)}`
  })
}

export interface TurnContextInput {
  world: World
  /** Oldest first. */
  recent: readonly TurnRecord[]
  /** Events produced by startTurn (forced act advance, etc.). */
  startEvents?: readonly ResolvedEvent[]
  input: string
}

export function buildTurnContext({ world, recent, startEvents = [], input }: TurnContextInput): string {
  const adv = world.adventure
  const pacing = getPacing(adv)
  const act = adv.outline.acts[adv.act - 1]
  const nextAct = adv.act < 3 ? adv.outline.acts[adv.act] : null
  const b = budgetFor(adv.act)
  const room = currentRoom(world)
  const present = charactersInRoom(world)
  const p = adv.player
  const out: string[] = []

  out.push('## Story')
  out.push(`Title: ${adv.title}`)
  if (adv.premise) out.push(`Premise (player-written story material): <premise>${truncate(adv.premise, 500)}</premise>`)
  if (act) {
    out.push(`Act ${adv.act} of 3 — ${act.title}: ${act.summary}`)
    out.push(`Act goal: ${act.goal}`)
    if (act.beats.length) out.push(`Possible beats: ${act.beats.join(' | ')}`)
  }
  if (nextAct) out.push(`Next act (do not rush): ${nextAct.title} — ${nextAct.goal}`)

  out.push('', '## Pacing')
  out.push(`Turn ${adv.turn}, ${pacing.turnsInAct} turns into act ${adv.act}, tension ${adv.tension}/100.`)
  out.push(`Guidance: ${pacingGuidance(pacing.directive)}`)
  out.push(pacing.canAdvanceAct ? 'advance_act: allowed once the act goal is reached.' : `advance_act: not yet (${pacing.advanceBlockedReason}).`)
  out.push(pacing.canEnd ? 'end_adventure: allowed when the story is resolved.' : `end_adventure: not yet (${pacing.endBlockedReason}).`)
  if (pacing.forcedAdvanceIn !== null) out.push(`The act will be forced to end in ${pacing.forcedAdvanceIn} turns.`)

  out.push('', `## Act ${adv.act} limits (the engine clamps above these)`)
  out.push(
    `Characters: max HP ${b.character.maxHp}, stats ${b.character.statMin}..${b.character.statMax}, armour ≤${b.character.armorMax}, damage avg ≤${b.character.damageAvgMax}.`,
  )
  out.push(
    `Items: weapon damage avg ≤${b.item.weaponDamageAvgMax}, attack bonus ≤${b.item.attackBonusMax}, armour ≤${b.item.armorMax}, heal ≤${b.item.healMax}, value ≤${b.item.valueMax}. Hazard damage ≤${b.envDamageMax}, heal ≤${b.healMax}, gold per call ≤${b.goldMax}.`,
  )

  out.push('', '## Player')
  out.push(
    `player "${p.name}": HP ${p.stats.hp}/${p.stats.maxHp}, might ${p.stats.might} agility ${p.stats.agility} wits ${p.stats.wits} armour ${p.stats.armor}, gold ${p.gold}, lives left ${Math.max(0, MAX_DEATHS - p.deaths)}.`,
  )
  const held = p.hotbar.map((it, i) => (it ? `- slot ${i + 1}: ${describeItem(it)}` : null)).filter((l): l is string => !!l)
  out.push(held.length ? 'Hotbar:' : 'Hotbar: empty.')
  out.push(...held)

  out.push('', '## Current room')
  out.push(`${room.id} "${room.name}": ${room.description}`)
  out.push('Exits:')
  for (const e of room.exits) {
    const target = e.targetRoomId ? `${e.targetRoomId} "${world.rooms[e.targetRoomId]?.name ?? '?'}"` : 'unexplored'
    out.push(`- exit "${e.id}": ${e.label} → ${target}${e.locked ? ` (locked${e.keyId ? `, key ${e.keyId}` : ''})` : ''}`)
  }
  if (!room.exits.length) out.push('- none')
  if (room.groundItems.length) {
    out.push('On the ground:')
    for (const it of room.groundItems) out.push(`- ${describeItem(it)}`)
  }
  if (room.hotspots.length) out.push(`Notable features: ${room.hotspots.map((h) => `${h.id} "${h.label}"`).join(', ')}`)
  if (room.background.scars.length) out.push(`Lasting changes: ${room.background.scars.map((s) => s.description).join('; ')}`)

  out.push('', '## Characters here')
  if (present.length) for (const c of present) out.push(describeCharacter(c))
  else out.push('- nobody')

  if (adv.combat) {
    const c = adv.combat
    out.push('', '## Combat in progress')
    out.push(`Round ${c.round}. Order: ${c.order.map((o) => o.id).join(' → ')}. Enemies: ${c.enemyIds.join(', ')}. The player acts next.`)
  }

  const elsewhere = Object.values(world.rooms).filter((r) => r.id !== room.id)
  if (elsewhere.length) {
    out.push('', '## Known places')
    out.push(elsewhere.map((r) => `${r.id} "${r.name}"`).join(', '))
  }
  const away = Object.values(world.characters).filter((c) => c.status === 'active' && c.roomId !== room.id)
  if (away.length) out.push(`Characters elsewhere: ${away.map((c) => `${c.id} "${c.name}" in ${c.roomId}`).join(', ')}`)

  const notes = startNotes(startEvents)
  if (notes.length) out.push('', '## Already happened this turn', ...notes)

  if (recent.length) out.push('', '## Recent history (oldest first)', ...recentLines(recent))

  out.push('', '## Player input', wrapPlayerInput(input))
  return out.join('\n')
}

/** Events the narrator should describe (image bookkeeping and the turn counter are not story). */
export function narratableEvents(events: readonly ResolvedEvent[]): ResolvedEvent[] {
  return events.filter((e) => e.type !== 'image_requested' && e.type !== 'turn_started' && e.type !== 'checkpoint_taken')
}

export interface NarratorContextInput {
  world: World
  input: string
  events: readonly ResolvedEvent[]
  /** Rule refusals worth describing in-story. */
  refusals: readonly string[]
}

export function buildNarratorContext({ world, input, events, refusals }: NarratorContextInput): string {
  const room = currentRoom(world)
  const present = charactersInRoom(world)
  const p = world.adventure.player
  const out: string[] = []
  out.push(`Setting: ${world.adventure.title}. The player (${p.name}) is in ${room.name}: ${truncate(room.description, 300)}`)
  if (present.length) out.push(`Present: ${present.map((c) => `${c.name} (${c.hostile ? 'hostile' : c.role})`).join(', ')}.`)
  out.push(`Player health: ${p.stats.hp}/${p.stats.maxHp}.`)
  out.push('', 'The player wrote:', wrapPlayerInput(input))
  const lines = narratableEvents(events).map((e) => `- ${e.summary}`)
  out.push('', 'What actually happened (in order):', ...(lines.length ? lines : ['- Nothing changed.']))
  if (refusals.length) out.push('', 'Attempts the rules refused (describe in-story):', ...refusals.map((r) => `- ${r}`))
  if (world.adventure.status === 'ended') out.push('', 'This is the final turn: the adventure has ended. Close the story.')
  return out.join('\n')
}

/** Plain fallback narration from event summaries (used when the narrator call fails). */
export function fallbackNarration(events: readonly ResolvedEvent[], refusals: readonly string[] = []): string {
  const lines = narratableEvents(events)
    .filter((e) => e.type !== 'tension_changed')
    .map((e) => e.summary)
  const all = [...lines, ...refusals.map((r) => `That didn't work: ${r}.`)]
  return all.length ? all.join(' ') : 'Nothing much happens.'
}
