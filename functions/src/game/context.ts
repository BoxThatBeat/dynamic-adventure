import {
  AUTO_TENSION_REASON,
  nextEncounterKind,
  MAX_ACTIVE_SECONDARIES,
  MAX_DEATHS,
  PLAYER_ID,
  activeSecondaries,
  attitudeOf,
  bonusPhrases,
  effectiveStats,
  itemBonus,
  wornBonus,
  wornItems,
  budgetFor,
  buyPrice,
  charactersInRoom,
  currentMilestone,
  currentRoom,
  debtLabel,
  encounterDebt,
  getPacing,
  objectiveDebts,
  primaryOf,
  rulesFor,
  hotspotUsable,
  isTrader,
  stallTurns,
  scarEditsLeft,
  traderDebt,
  trustEffects,
  truncate,
  variantEditsLeft,
  type Character,
  type Gate,
  type Hotspot,
  type Objective,
  type ObjectiveRef,
  type Item,
  type Orientation,
  type ResolvedEvent,
  type TurnRecord,
  type TurnVia,
  type World,
} from '@adventure/shared'
import { inFiction } from './fiction'
import { ENDING_GUIDANCE, EYES_ONLY, hotspotGuidance, pacingGuidance, playerNameData, wrapPlayerInput } from './prompts'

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
  // M22: a wearable's slot and what it adds while worn.
  if (it.wear) bits.push(`worn on ${it.wear.slot}${bonusPhrases(itemBonus(it)).length ? ` (${bonusPhrases(itemBonus(it)).join(', ').toLowerCase()})` : ''}`)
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
    `  trust ${t.trust} (${t.tier}); tone: ${t.toneHint}; help: ${HELP[t.willingness] ?? t.willingness}`,
    `  remembers: ${c.memory ? truncate(c.memory, 700) : 'nothing yet (first meeting)'}`,
  ]
  const looks = appearanceLine(c)
  if (looks) lines.push(looks)
  if (world) lines.push(`  appearance picture edits left: ${variantEditsLeft(world, c.id)}`)
  if (c.notes.length) lines.push(`  recent encounters (not yet in memory): ${c.notes.map((n) => truncate(n, 240)).join(' / ')}`)
  if (c.inventory.length) {
    // M21: a trader's stock is sold by the game's trade panel at its own prices (never by the story).
    const priced = isTrader(c) && !c.hostile
    const what = (it: Item) => `${it.id} "${it.name}"${priced ? ` (sells for ${buyPrice(it.attributes.value, c.trust)} gold)` : ''}`
    lines.push(`  ${priced ? 'wares (bought only in the trade panel; never hand them over)' : 'carries'}: ${c.inventory.map(what).join(', ')}`)
  }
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

const PHASE_LABEL = { setup: 'set-up', escalation: 'escalation', climax: 'climax', resolution: 'climax and resolution' } as const

/**
 * The "## Pacing" section (M7): the story clock and its window, the act and its phase, tension,
 * the directive's guidance, what the engine allows, a forced act change that happened at the
 * start of this turn, the wrap-up countdown, and in act 3 a plan for the climax and ending.
 * The demo storyteller parses the "advance_act: allowed" / "end_adventure: allowed" lines.
 */
export function pacingLines(world: World, startEvents: readonly ResolvedEvent[] = []): string[] {
  const adv = world.adventure
  const rules = rulesFor(adv)
  const PACING = rules.pacing
  const pacing = getPacing(adv, world)
  const out: string[] = ['## Pacing']
  out.push(
    `Story clock: turn ${adv.turn}. The whole story should end between turn ${PACING.minTotalTurnsToEnd} and ${PACING.softTurnLimit}; from turn ${PACING.softTurnLimit} wrap up, and at the end of turn ${PACING.forceEndTurn} the story is closed for you.`,
  )
  out.push(
    `Act ${adv.act} of 3 (${PHASE_LABEL[pacing.phase]}), ${pacing.turnsInAct} turns in${pacing.forcedAdvanceIn !== null ? `; this act is forced to end in ${pacing.forcedAdvanceIn} turns` : ''}. Tension ${adv.tension}/100 (${pacing.tensionBand}).`,
  )
  const forced = startEvents.find((e) => e.type === 'act_advanced' && e.forced)
  if (forced?.type === 'act_advanced') {
    const opened = adv.outline.acts[forced.to - 1]
    out.push(
      `THE ACT CHANGED THIS TURN: act ${forced.from} ran out of time, so the story is now in act ${forced.to}${opened ? ` (${opened.title})` : ''}. Open it in this turn's calls: a shift in place, threat or knowledge that fits the new act, bridging any loose end of act ${forced.from} in passing.`,
    )
  }
  if (pacing.wrapUp) {
    out.push(
      `WRAP-UP (from turn ${PACING.softTurnLimit}): settle the climax now and call end_adventure this turn or next; ${pacing.forcedEndIn ? `in ${pacing.forcedEndIn} turns` : 'at the end of this turn'} the story is closed for you with a bittersweet ending.`,
    )
  }
  // M13: the story travels. Stable shape: the demo storyteller parses "Places reached in act".
  if (pacing.placesNeeded > 0 && rules.rooms) {
    out.push(`Places reached in act ${adv.act}: ${pacing.placesThisAct} of at least ${pacing.placesNeeded} (each new place counts once; advance_act needs them).`)
    const since = turnsSinceNewPlace(world)
    if (pacing.placesThisAct < pacing.placesNeeded && since >= rules.rooms.nudgeAfter) {
      out.push(
        `EXPLORE: no new place for ${since} turns. Give the player a reason to move on in the story this turn (a sound beyond a door, a guide, a trail, a threat behind them), and make sure this room has an unexplored way out (2-3 ways out per room).`,
      )
    }
  }
  out.push(`Guidance: ${pacingGuidance(pacing.directive)}`)
  out.push(pacing.canAdvanceAct ? 'advance_act: allowed once the act goal is reached.' : `advance_act: not yet (${pacing.advanceBlockedReason}).`)
  out.push(pacing.canEnd ? 'end_adventure: allowed when the story is resolved.' : `end_adventure: not yet (${pacing.endBlockedReason}).`)
  if (adv.act === 3) out.push(...finalActPlan(world, pacing.canEnd))
  return out
}

/** Act 3: tie the climax back to the outline and the people met, and say how to end well. */
function finalActPlan(world: World, canEnd: boolean): string[] {
  const adv = world.adventure
  const [a1, a2] = adv.outline.acts
  const out = ['Final act plan:']
  if (a1 && a2) out.push(`- Earlier acts: 1 "${a1.title}" (${a1.goal}); 2 "${a2.title}" (${a2.goal}). The climax should pay these off.`)
  const people = Object.values(world.characters)
    .filter((c) => c.status !== 'departed')
    .sort((a, b) => Number(b.role === 'boss') - Number(a.role === 'boss') || Number(b.hostile) - Number(a.hostile) || Math.abs(b.trust) - Math.abs(a.trust) || a.id.localeCompare(b.id))
    .slice(0, 6)
    .map((c) => `${c.name} (${c.status === 'defeated' ? 'defeated' : c.hostile ? 'hostile' : attitudeOf(c).word.toLowerCase()})`)
  if (people.length) out.push(`- People who can matter at the end: ${people.join(', ')}.`)
  out.push('- Build one final confrontation or decisive choice that settles the act goal, in a fitting place (create it if needed). No new side quests.')
  if (canEnd) out.push(`- To end: call end_adventure in the turn the act goal is settled. ${ENDING_GUIDANCE}`)
  return out
}

// ---------------------------------------------------------------- objectives (M11)

function refText(ref: ObjectiveRef | null): string | null {
  if (!ref) return null
  return `${ref.kind === 'character' ? 'character' : ref.kind}:"${ref.name}"${ref.id ? `(=${ref.id})` : '(not in the story yet)'}`
}

/** "- [ ] g2 reach_room room:"Mossy Passage"(=room-3-mossy-passage) — Reach the Mossy Passage" (the demo storyteller parses these). */
export function gateLine(g: Gate, indent = ''): string {
  const box = g.state === 'done' ? '[x]' : g.state === 'waived' ? '[-]' : '[ ]'
  const refs = [refText(g.item), refText(g.room), refText(g.character)].filter(Boolean).join(' ')
  return `${indent}- ${box} ${g.id} ${g.type} ${refs}${g.level ? ` level:${g.level}` : ''} — ${g.label}`
}

function sideQuestLines(o: Objective, world: World): string[] {
  const giver = o.giverCharacterId ? world.characters[o.giverCharacterId] : undefined
  const out = [
    `- ${o.id} "${o.title}"${giver ? ` from ${giver.id} "${giver.name}"` : ''}: ${truncate(o.description, 200)}${o.reward ? ` Reward when done (paid by the engine): ${o.reward.label}.` : ''}`,
  ]
  for (const g of o.steps[0]?.gates ?? []) out.push(gateLine(g, '  '))
  for (const f of o.failConditions) out.push(`  - keep alive: ${refText(f.character)}`)
  return out
}

/**
 * The "## Objectives" section: the main quest and its milestone for this act, open side quests,
 * debts (things a step needs that are not in the story yet), and the stall and rush steers.
 * Empty for old saves without objectives.
 */
export function objectiveLines(world: World): string[] {
  const adv = world.adventure
  const primary = primaryOf(adv)
  const sides = activeSecondaries(adv)
  if (!primary && !sides.length) return []
  const out = ['## Objectives (tracked by the engine; only it completes or fails them)']
  if (primary) {
    out.push(`Main quest ${primary.id} "${primary.title}" (${primary.status}): ${truncate(primary.description, 300)}`)
    if (primary.status === 'completed') out.push('MAIN QUEST COMPLETE: end_adventure may be a victory once the climax is told.')
    else if (primary.status === 'active') {
      const m = currentMilestone(primary, adv.act)
      if (m && m.gates.length) {
        out.push(`Act ${adv.act} milestone${m.completedTurn !== null ? ' (done)' : ' (needed before advance_act)'}:`)
        for (const g of m.gates) out.push(gateLine(g))
      } else out.push(`Act ${adv.act} milestone: none (nothing blocks this act).`)
      for (const f of primary.failConditions) out.push(`Keep alive: ${refText(f.character)} (if they fall, the quest is lost: never let the story kill them).`)
      const pacing = getPacing(adv)
      if (m && m.completedTurn !== null && m.gates.length && !pacing.canAdvanceAct && adv.act < 3) {
        out.push(
          "RUSHING: the player finished this act's part of the main quest early. Before the act may move on, add a complication or a cost on the way (an obstacle, a rival, a price), not a new required step.",
        )
      }
      const stalled = stallTurns(adv)
      const STALL = rulesFor(adv).stall
      if (stalled >= STALL.easeAfter) {
        out.push(
          `STUCK for ${stalled} turns: make the next step obvious in the world this turn (a character points the way, the thing is in plain sight). Skill checks are one step easier until the player makes progress.`,
        )
      } else if (stalled >= STALL.hintAfter) {
        out.push(`Stuck for ${stalled} turns: offer a clear hint toward an open step (a clue, a rumour, someone who knows).`)
      }
    }
  }
  const debts = objectiveDebts(adv)
  if (debts.length) {
    out.push('Debts (things an open step needs that are not in the story yet; introduce them under exactly these names):')
    for (const d of debts) {
      const when =
        adv.turn >= d.dueTurn
          ? `OVERDUE: introduce it now, or the engine places it itself at the start of turn ${d.placeTurn}`
          : `due by turn ${d.dueTurn} (in ${d.dueTurn - adv.turn} turns)`
      out.push(`- DEBT ${debtLabel(d.ref)} for ${d.objective.id}${d.foe ? ' (to be defeated: spawn it hostile)' : ''}: ${when}`)
    }
  }
  if (sides.length) {
    out.push(`Side quests (${sides.length} of ${MAX_ACTIVE_SECONDARIES} open):`)
    for (const o of sides) out.push(...sideQuestLines(o, world))
  }
  out.push(
    adv.act === 3
      ? 'propose_objective: not in the final act.'
      : sides.length >= MAX_ACTIVE_SECONDARIES
        ? 'propose_objective: not now (too many side quests open).'
        : 'propose_objective: allowed when a character has a fitting request (side quests end with their act).',
  )
  return out
}

/** Turns since the player last reached a new place (or since the act began). */
function turnsSinceNewPlace(world: World): number {
  const adv = world.adventure
  return adv.turn - Math.max(adv.actStartedTurn, ...(adv.firstVisits ?? []).map((v) => v.turn))
}

/**
 * The "## Story debts" section (M13): the act's fights and a trader, owed like M11's quest debts.
 * Due turns are a schedule, not a script: the storyteller picks the moment and the fiction; past the
 * place turn the engine stages them itself (engine.ts placeOverdueDebts). Stable shapes: the demo
 * storyteller parses "- DEBT trader" and "- DEBT encounter".
 */
export function storyDebtLines(world: World): string[] {
  const adv = world.adventure
  if (adv.status !== 'active') return []
  const trader = traderDebt(world)
  const fight = adv.combat ? null : encounterDebt(adv)
  if (!trader && !fight) return []
  const when = (d: { dueTurn: number; placeTurn: number }) =>
    adv.turn >= d.dueTurn ? `OVERDUE: bring it in now, or the engine stages one itself at the start of turn ${d.placeTurn}` : `due by turn ${d.dueTurn} (in ${d.dueTurn - adv.turn} turns)`
  const out = ['## Story debts (owed by the story; nothing waits on them, but the engine stages them itself when overdue)']
  if (trader) {
    out.push(
      `- DEBT trader: nobody in the story buys and sells yet. Bring in a trader who fits the place (spawn_character, role merchant, not hostile, 2-4 wares in inventory with values in the act limits): ${when(trader)}`,
    )
  }
  if (fight) {
    const kind = nextEncounterKind(adv)
    out.push(
      `- DEBT encounter (fight ${fight.index + 1} of ${fight.of} this act): danger the player must face or escape, sized to the act limits (spawn_character hostile, then attack). Vary them: ambush, guard, beast, rival (perhaps a ${kind} this time). Not someone a quest needs: ${when(fight)}`,
    )
  }
  return out
}

/**
 * What improve_player may still do (M12): growths left in this act, when the next is allowed, and
 * the act's caps. Stable shape: the demo storyteller parses "improve_player: allowed".
 */
export function growthLine(world: World): string {
  const adv = world.adventure
  const growth = adv.player.growth ?? []
  const GROWTH = rulesFor(adv).growth
  const left = Math.max(0, GROWTH.perAct[adv.act] - growth.filter((g) => g.act === adv.act).length)
  const last = growth.at(-1)
  const from = last ? last.turn + GROWTH.minTurnsBetween : 0
  const caps = `caps this act: might/agility/wits ${GROWTH.statCap[adv.act]}, max HP ${GROWTH.maxHpCap[adv.act]}`
  if (adv.combat) return `improve_player: not during a fight (${left} left this act; ${caps}).`
  if (!left) return `improve_player: none left this act (${caps}).`
  if (adv.turn < from) return `improve_player: not before turn ${from} (${left} left this act; ${caps}).`
  return `improve_player: allowed when the story earns it (${left} left this act; ${caps}).`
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

  out.push('', ...pacingLines(world, startEvents))
  const objectives = objectiveLines(world)
  if (objectives.length) out.push('', ...objectives)
  const debts = storyDebtLines(world)
  if (debts.length) out.push('', ...debts)

  out.push('', `## Act ${adv.act} limits (the engine clamps above these)`)
  out.push(
    `Characters: max HP ${b.character.maxHp}, stats ${b.character.statMin}..${b.character.statMax}, armour ≤${b.character.armorMax}, damage avg ≤${b.character.damageAvgMax}.`,
  )
  out.push(
    `Items: weapon damage avg ≤${b.item.weaponDamageAvgMax}, attack bonus ≤${b.item.attackBonusMax}, armour ≤${b.item.armorMax}, heal ≤${b.item.healMax}, value ≤${b.item.valueMax}. Hazard damage ≤${b.envDamageMax}, heal ≤${b.healMax}, gold per call ≤${b.goldMax}.`,
  )
  out.push(
    `Wearables (armor, clothing, accessory; one slot each): armour ≤${b.wear.armorMax}, might/agility/wits bonus ≤${b.wear.statMax} each, max health bonus ≤${b.wear.maxHpMax}, at most ${b.wear.pointsMax} bonus points in all (max health counts half).`,
  )

  out.push('', '## Player')
  // M22: the numbers with what the player wears (the engine rolls with these).
  const eff = effectiveStats(p)
  const worn = wornItems(p)
  const fromWorn = bonusPhrases(wornBonus(p))
  out.push(
    `player ${playerNameData(p.name)}: HP ${eff.hp}/${eff.maxHp}, might ${eff.might} agility ${eff.agility} wits ${eff.wits} armour ${eff.armor}, gold ${p.gold}, lives left ${Math.max(0, MAX_DEATHS - p.deaths)}.${fromWorn.length ? ` (Worn things add: ${fromWorn.join(', ').toLowerCase()}.)` : ''}`,
  )
  out.push(growthLine(world))
  out.push(
    worn.length
      ? 'Worn (only the player puts these on or takes them off; you cannot take, break or move them):'
      : 'Worn: nothing (the player wears no armour, clothing or accessories from their hotbar yet).',
  )
  for (const w of worn) out.push(`- ${w.slot}: ${describeItem(w.item, true)}`)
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
  if (room.hotspots.length) {
    // Used ones are no longer tappable (M10); the player may still ask about them in words.
    const used = new Set(room.usedHotspotIds)
    // M20: an item hotspot whose thing is no longer lying here is "[taken]".
    const mark = (h: Hotspot) => (hotspotUsable(room, h) ? '' : used.has(h.id) ? ' [already used]' : ' [taken]')
    out.push(`Hotspots (hidden until found): ${room.hotspots.map((h) => `${describeHotspot(h)}${mark(h)}`).join(', ')}`)
  }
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
    (e) =>
      e.type !== 'image_requested' &&
      e.type !== 'turn_started' &&
      e.type !== 'checkpoint_taken' &&
      e.type !== 'character_spoke' &&
      e.type !== 'memory_updated' &&
      // M12: the player's number changes are interface notices; damaged/healed/item/checkpoint events
      // already tell the story of them. Only growth is told (the player feels it).
      !(e.type === 'player_changed' && e.kind !== 'growth') &&
      // M11: objective changes are shown in the journal and toasts, not told as story; only the
      // things the engine itself put into the world are (so the prose mentions them).
      !(e.type === 'objective_updated' && e.change !== 'placed') &&
      // The automatic per-turn rise is bookkeeping: shown to the real narrator it came back as
      // "nothing changes, save for the slow passage of time" at the end of every turn.
      !(e.type === 'tension_changed' && e.reason === AUTO_TENSION_REASON),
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

/**
 * Header of the narrator's event list. The engine's summaries keep their numbers (rolls, damage,
 * health): the narrator needs them to judge severity, and they are labelled so it never quotes them (M10).
 */
export const HAPPENED_HEADER = `What actually happened (in order; game records ${EYES_ONLY}):`

/** Health as a word, so the narrator has the severity without a number to repeat (M10). */
export function healthWord(hp: number, maxHp: number): string {
  if (hp <= 0) return 'down'
  const f = hp / Math.max(1, maxHp)
  if (f >= 1) return 'unhurt'
  if (f >= 0.75) return 'lightly hurt'
  if (f >= 0.5) return 'hurt'
  if (f >= 0.25) return 'badly hurt'
  return 'close to collapse'
}

export interface NarratorContextInput {
  world: World
  input: string
  events: readonly ResolvedEvent[]
  /** Rule refusals worth describing in-story. */
  refusals: readonly string[]
  via?: ResolvedVia | null
  /** M7: the pipeline closed a story that ran too long (the epilogue says so gently). */
  forcedEnding?: boolean
}

export function buildNarratorContext({ world, input, events, refusals, via = null, forcedEnding = false }: NarratorContextInput): string {
  const room = currentRoom(world)
  const present = charactersInRoom(world)
  const p = world.adventure.player
  const out: string[] = []
  out.push(`Setting: ${world.adventure.title}. The player (${playerNameData(p.name)}) is in ${room.name}: ${truncate(room.description, 300)}`)
  if (present.length) out.push(`Present: ${present.map((c) => `${c.name} (${c.hostile ? 'hostile' : c.role})`).join(', ')}.`)
  const maxHp = effectiveStats(p).maxHp
  out.push(`Player health (${EYES_ONLY}): ${p.stats.hp}/${maxHp}, ${healthWord(p.stats.hp, maxHp)}.`)
  const worn = wornItems(p)
  if (worn.length) out.push(`The player wears: ${worn.map((w) => w.item.name).join(', ')}.`)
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
  out.push('', HAPPENED_HEADER, ...(lines.length || spoken.length ? lines : ['- Nothing changed.']))
  if (spoken.length) out.push('', 'Spoken this turn (already shown to the player in speech bubbles; do not repeat word for word):', ...spoken)
  if (refusals.length) out.push('', 'Attempts the rules refused (describe in-story):', ...refusals.map((r) => `- ${r}`))
  if (world.adventure.status === 'ended') out.push('', ...epilogueBrief(world, forcedEnding))
  return out.join('\n')
}

const OUTCOME_TONE: Record<string, string> = {
  victory: 'a victory: let it feel earned and warm, with a trace of what it cost',
  bittersweet: 'bittersweet: something was won and something lost; hold both',
  tragedy: 'a tragedy: grave and quiet, never cruel; find meaning in it',
  defeat: 'a defeat: the hero fell for the last time; tell it gently, as the end of a legend',
}

/** The narrator's brief for the last turn (M7): an epilogue tied to the outline and the people met. */
export function epilogueBrief(world: World, forced = false): string[] {
  const adv = world.adventure
  const ending = adv.ending
  const outcome = ending?.outcome ?? 'defeat'
  const met = Object.values(world.characters)
    .filter((c) => c.status !== 'departed')
    .sort((a, b) => a.createdTurn - b.createdTurn || a.id.localeCompare(b.id))
    .slice(0, 6)
    .map((c) => `${c.name}${c.status === 'defeated' ? ' (defeated)' : ''}`)
  const goal = adv.outline.acts[2]?.goal
  return [
    `THIS IS THE FINAL TURN: the story has ended. The outcome is ${OUTCOME_TONE[outcome] ?? outcome}.`,
    ...(ending?.summary ? [`The storyteller's ending: ${ending.summary}`] : []),
    ...(goal ? [`The final goal was: ${goal}.`] : []),
    ...(met.length ? [`People met along the way: ${met.join(', ')}.`] : []),
    ...(forced ? ['The story ran out of time before the last thread was tied: close it gracefully anyway.'] : []),
    'Write the epilogue instead of a normal turn: first this turn\'s resolved final moment, then in a few lines what became of the place and of the people met, then one closing image. Second person, past tense for the aftermath is fine. 4-7 sentences, at most about 180 words.',
  ]
}

/** Plain fallback narration from event summaries (used when the narrator call fails). */
export function fallbackNarration(events: readonly ResolvedEvent[], refusals: readonly string[] = []): string {
  const lines = narratableEvents(events)
    .filter((e) => e.type !== 'tension_changed')
    // "combines A and B into C" already says the ingredients went.
    .filter((e) => !(e.type === 'item_removed' && e.cause === 'crafted'))
    // Prose the player reads: outcomes in story words, no game numbers (M10).
    .flatMap((e) => {
      const t = inFiction(e.summary)
      return t ? [t] : []
    })
  const speakers = [...new Set(events.flatMap((e) => (e.type === 'character_spoke' ? [e.name] : [])))]
  const all = [...lines, ...refusals.map((r) => `That didn't work: ${r}.`)]
  if (!all.length && speakers.length) return `${speakers.join(' and ')} ${speakers.length > 1 ? 'speak' : 'speaks'}.`
  return all.length ? all.join(' ') : 'Nothing much happens.'
}
