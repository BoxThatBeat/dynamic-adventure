import {
  MAX_DEATHS,
  PLAYER_ID,
  budgetFor,
  charactersInRoom,
  currentRoom,
  getPacing,
  scarEditsLeft,
  trustEffects,
  truncate,
  variantEditsLeft,
  type Character,
  type Hotspot,
  type Item,
  type Orientation,
  type ResolvedEvent,
  type TurnRecord,
  type TurnVia,
  type World,
} from '@adventure/shared'
import { hotspotGuidance, pacingGuidance, wrapPlayerInput } from './prompts'

/**
 * Builds the compact text context the orchestrator sees each turn. Ids are always shown so
 * the model can reference them in tool calls. The format is plain text with stable line
 * shapes (the emulator demo storyteller parses a few of them: see demoStoryteller.ts).
 */

function dice(d: { count: number; sides: number; bonus: number }): string {
  return `${d.count}d${d.sides}${d.bonus ? (d.bonus > 0 ? `+${d.bonus}` : d.bonus) : ''}`
}

export function describeItem(it: Item, withDescription = false): string {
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
  const desc = withDescription && it.description ? ` — ${truncate(it.description, 160)}` : ''
  return `${it.id} "${it.name}" — ${bits.join('; ')}${desc}`
}

const HELP: Record<string, string> = {
  refuses: 'refuses (no help without leverage or a successful persuasion check)',
  reluctant: 'reluctant (helps only for payment, a favour or a good argument)',
  willing: 'willing (helps with reasonable requests)',
  eager: 'eager (volunteers help and information)',
}

/** "looks: armoured (dons plate armour); disguised (a grey cloak)" — every recorded change, oldest first. */
function appearanceLine(c: Character): string | null {
  if (!c.sprite.variants.length) return null
  const shown = c.sprite.activeVariant
  return `  looks: ${c.sprite.variants.map((v) => `${v.key} (${truncate(v.description, 80)}${v.key === shown ? ', shown now' : ''})`).join('; ')}`
}

export function describeCharacter(c: Character, world?: World): string {
  const t = trustEffects(c.trust, c.hostile)
  const s = c.stats
  const lines = [
    `- ${c.id} "${c.name}": ${c.role}${c.hostile ? ', HOSTILE' : ''}, HP ${s.hp}/${s.maxHp}, might ${s.might} agility ${s.agility} wits ${s.wits} armour ${s.armor}, damage ${dice(s.damage)}`,
    `  ${c.attributes.species}; personality: ${c.attributes.personality}; goal: ${c.attributes.goal}${c.voice.style ? `; voice: ${c.voice.style}` : ''}`,
    `  trust ${t.trust} (${t.tier}); tone: ${t.toneHint}; help: ${HELP[t.willingness] ?? t.willingness}; prices: x${t.priceModifier} of list`,
    `  remembers: ${c.memory ? truncate(c.memory, 700) : 'nothing yet (first meeting)'}`,
  ]
  const looks = appearanceLine(c)
  if (looks) lines.push(looks)
  if (world) lines.push(`  appearance picture edits left: ${variantEditsLeft(world, c.id)}`)
  if (c.notes.length) lines.push(`  recent encounters (not yet in memory): ${c.notes.map((n) => truncate(n, 240)).join(' / ')}`)
  if (c.inventory.length) lines.push(`  carries: ${c.inventory.map((it) => `${it.id} "${it.name}" (list price ${it.attributes.value})`).join(', ')}`)
  return lines.join('\n')
}

export function describeHotspot(h: Hotspot): string {
  const target = h.targetId ? (h.kind === 'exit' ? `, exit ${h.targetId}` : `, ${h.targetId}`) : ''
  return `${h.id} "${h.label}" (${h.kind}${target})`
}

/** A tap/reply target the server confirmed is still present (see resolveVia). */
export type ResolvedVia =
  | { kind: 'reply'; character: Character }
  | { kind: 'examine'; character: Character }
  | { kind: 'hotspot'; hotspot: Hotspot }
  /** M5: a selected hotbar item used with the input, on a hotspot or a character if they are still here. */
  | { kind: 'use'; item: Item; slot: number; hotspot: Hotspot | null; character: Character | null }

/**
 * Check a client's `via` against the world; targets that are gone are dropped (the text still
 * plays). For `use`, an item no longer in the hotbar drops the whole via; a vanished target
 * keeps the item (the player still wants to use it).
 */
export function resolveVia(world: World, via: TurnVia | undefined | null): ResolvedVia | null {
  if (!via) return null
  if (via.kind === 'use') {
    const slot = world.adventure.player.hotbar.findIndex((it) => it?.id === via.itemId)
    const item = slot >= 0 ? world.adventure.player.hotbar[slot] : null
    if (!item) return null
    const character = via.characterId ? (charactersInRoom(world).find((c) => c.id === via.characterId) ?? null) : null
    const hotspot = !character && via.hotspotId ? (currentRoom(world).hotspots.find((h) => h.id === via.hotspotId) ?? null) : null
    return { kind: 'use', item, slot, hotspot, character }
  }
  if (via.kind === 'hotspot') {
    const hotspot = currentRoom(world).hotspots.find((h) => h.id === via.hotspotId)
    return hotspot ? { kind: 'hotspot', hotspot } : null
  }
  const character = charactersInRoom(world).find((c) => c.id === via.characterId)
  return character ? { kind: via.kind, character } : null
}

/** One line telling the model where the input came from (stable format; the demo storyteller parses it). */
export function viaLine(via: ResolvedVia | null): string | null {
  if (!via) return null
  switch (via.kind) {
    case 'reply':
      return `Addressed to: ${via.character.id} "${via.character.name}" (the player speaks directly to them; they should answer).`
    case 'examine':
      return `Examining: ${via.character.id} "${via.character.name}" (the player tapped them to take a closer look).`
    case 'hotspot':
      return `Tapped hotspot: ${describeHotspot(via.hotspot)} (the player found and tapped it in the scene).`
    case 'use': {
      const target = via.character
        ? ` on character ${via.character.id} "${via.character.name}"`
        : via.hotspot
          ? ` on hotspot ${describeHotspot(via.hotspot)}`
          : ''
      return (
        `Using item: ${via.item.id} "${via.item.name}" (hotbar slot ${via.slot + 1})${target}. The player selected this item to use` +
        `${target ? ' on that target' : ''}: resolve it with use_item (itemId ${via.item.id}) unless the input clearly asks for something else.`
      )
    }
  }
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
  /** Client screen orientation (hotspot coordinates for new rooms refer to it). */
  orientation?: Orientation
  /** Where the input came from (reply to a character, tapped hotspot, examine). */
  via?: ResolvedVia | null
}

export function buildTurnContext({ world, recent, startEvents = [], input, orientation = 'landscape', via = null }: TurnContextInput): string {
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
  const held = p.hotbar.map((it, i) => (it ? `- slot ${i + 1}: ${describeItem(it, true)}` : null)).filter((l): l is string => !!l)
  out.push(held.length ? `Hotbar (${held.length}/${p.hotbar.length} slots used; class, tags and numbers are what use_item and crafting judge):` : 'Hotbar: empty.')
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
  if (room.hotspots.length) out.push(`Hotspots (hidden until found): ${room.hotspots.map(describeHotspot).join(', ')}`)
  if (room.background.scars.length) out.push(`Lasting changes: ${room.background.scars.map((s) => s.description).join('; ')}`)
  out.push(`Room picture edits left (scar_room): ${scarEditsLeft(world, room.id)}`)
  const fallen = Object.values(world.characters).filter((c) => c.status === 'defeated' && c.roomId === room.id)
  if (fallen.length) out.push(`Fallen here: ${fallen.map((c) => `"${c.name}"`).join(', ')}`)

  out.push('', '## Characters here')
  if (present.length) for (const c of present) out.push(describeCharacter(c, world))
  else out.push('- nobody')

  if (adv.combat) {
    const c = adv.combat
    const foes = c.enemyIds
      .map((id) => world.characters[id])
      .filter((e): e is Character => !!e && e.status === 'active' && e.hostile)
      .map((e) => `${e.id} "${e.name}" HP ${e.stats.hp}/${e.stats.maxHp}`)
    out.push('', '## Combat in progress')
    out.push(`Round ${c.round}. Order: ${c.order.map((o) => o.id).join(' → ')}. Enemies: ${foes.join(', ') || 'none left'}.${c.playerDefending ? ' The player is defending.' : ''}`)
    out.push(
      "The player acts next. This input is their one combat action: resolve it with attack, defend, flee, use_item or a skill_check for a creative move. With no combat call the turn passes and the enemies attack anyway.",
    )
  }

  const elsewhere = Object.values(world.rooms).filter((r) => r.id !== room.id)
  if (elsewhere.length) {
    out.push('', '## Known places')
    out.push(elsewhere.map((r) => `${r.id} "${r.name}"`).join(', '))
  }
  const away = Object.values(world.characters).filter((c) => c.status === 'active' && c.roomId !== room.id)
  if (away.length) out.push(`Characters elsewhere: ${away.map((c) => `${c.id} "${c.name}" in ${c.roomId}`).join(', ')}`)

  out.push('', '## Screen')
  out.push(hotspotGuidance(orientation))

  const notes = startNotes(startEvents)
  if (notes.length) out.push('', '## Already happened this turn', ...notes)

  if (recent.length) out.push('', '## Recent history (oldest first)', ...recentLines(recent))

  out.push('', '## Player input')
  const line = viaLine(via)
  if (line) out.push(line)
  out.push(wrapPlayerInput(input))
  return out.join('\n')
}

/**
 * Events the narrator should describe (image bookkeeping and the turn counter are not story).
 * Speech is excluded: the client shows spoken lines in speech bubbles and the log, and the
 * narrator gets them separately (see buildNarratorContext) so it does not repeat them.
 */
export function narratableEvents(events: readonly ResolvedEvent[]): ResolvedEvent[] {
  return events.filter(
    (e) => e.type !== 'image_requested' && e.type !== 'turn_started' && e.type !== 'checkpoint_taken' && e.type !== 'character_spoke' && e.type !== 'memory_updated',
  )
}

/** "Mira (to Joss, angry): "Get out."" lines for the narrator. */
export function dialogueLines(events: readonly ResolvedEvent[]): string[] {
  return events.flatMap((e) => {
    if (e.type !== 'character_spoke') return []
    const bits = [e.to && e.to !== PLAYER_ID ? `to ${e.toName ?? e.to}` : 'to the player', e.emotion].filter(Boolean).join(', ')
    return [`- ${e.name} (${bits}): "${e.line}"`]
  })
}

export interface NarratorContextInput {
  world: World
  input: string
  events: readonly ResolvedEvent[]
  /** Rule refusals worth describing in-story. */
  refusals: readonly string[]
  via?: ResolvedVia | null
}

export function buildNarratorContext({ world, input, events, refusals, via = null }: NarratorContextInput): string {
  const room = currentRoom(world)
  const present = charactersInRoom(world)
  const p = world.adventure.player
  const out: string[] = []
  out.push(`Setting: ${world.adventure.title}. The player (${p.name}) is in ${room.name}: ${truncate(room.description, 300)}`)
  if (present.length) out.push(`Present: ${present.map((c) => `${c.name} (${c.hostile ? 'hostile' : c.role})`).join(', ')}.`)
  out.push(`Player health: ${p.stats.hp}/${p.stats.maxHp}.`)
  const lead =
    via?.kind === 'reply'
      ? `The player said to ${via.character.name}:`
      : via?.kind === 'hotspot'
        ? `The player tapped "${via.hotspot.label}" in the scene:`
        : via?.kind === 'examine'
          ? `The player looked closely at ${via.character.name}:`
          : via?.kind === 'use'
            ? `The player used their ${via.item.name}${via.character ? ` on ${via.character.name}` : via.hotspot ? ` on the ${via.hotspot.label}` : ''}:`
            : 'The player wrote:'
  out.push('', lead, wrapPlayerInput(input))
  const lines = narratableEvents(events).map((e) => `- ${e.summary}`)
  const spoken = dialogueLines(events)
  out.push('', 'What actually happened (in order):', ...(lines.length || spoken.length ? lines : ['- Nothing changed.']))
  if (spoken.length) out.push('', 'Spoken this turn (already shown to the player in speech bubbles; do not repeat word for word):', ...spoken)
  if (refusals.length) out.push('', 'Attempts the rules refused (describe in-story):', ...refusals.map((r) => `- ${r}`))
  if (world.adventure.status === 'ended') out.push('', 'This is the final turn: the adventure has ended. Close the story.')
  return out.join('\n')
}

/** Plain fallback narration from event summaries (used when the narrator call fails). */
export function fallbackNarration(events: readonly ResolvedEvent[], refusals: readonly string[] = []): string {
  const lines = narratableEvents(events)
    .filter((e) => e.type !== 'tension_changed')
    // "combines A and B into C" already says the ingredients went.
    .filter((e) => !(e.type === 'item_removed' && e.cause === 'crafted'))
    .map((e) => e.summary)
  const speakers = [...new Set(events.flatMap((e) => (e.type === 'character_spoke' ? [e.name] : [])))]
  const all = [...lines, ...refusals.map((r) => `That didn't work: ${r}.`)]
  if (!all.length && speakers.length) return `${speakers.join(' and ')} ${speakers.length > 1 ? 'speak' : 'speaks'}.`
  return all.length ? all.join(' ') : 'Nothing much happens.'
}
