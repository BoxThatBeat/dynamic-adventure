import { z } from 'zod'
import { ENDING_OUTCOMES, GATE_TYPES, GROWTH_STATS, ITEM_CLASSES, ITEM_TAGS, ItemTagSchema, StatNameSchema, CharacterRoleSchema, TRUST_LEVELS, WEAR_SLOTS } from './state'
import { SKILL_DCS } from './balance'

/**
 * Orchestrator tool calls. These schemas check *shape* only; numbers are deliberately loose
 * (the rules engine clamps them to act budgets rather than rejecting the call) and every
 * schema is a flat-ish object with enums and no top-level unions, so `toolDeclarations()`
 * can hand them to Gemini as function declarations.
 */

const id = (what: string) => z.string().min(1).max(80).describe(what)
const text = (max: number, what: string) => z.string().max(max * 2).describe(what)
const num = (what: string) => z.number().min(-1000).max(1000).describe(what)

export const DiceArgSchema = z
  .object({
    count: num('Number of dice, 1-4'),
    sides: num('Sides per die: 4, 6, 8, 10 or 12'),
    bonus: num('Flat bonus, may be negative').optional(),
  })
  .describe('Damage dice, e.g. {count:1, sides:6, bonus:1} = 1d6+1')

export const ItemProposalSchema = z
  .object({
    name: text(60, 'Short item name'),
    description: text(600, 'One or two sentences'),
    class: z
      .enum(ITEM_CLASSES)
      .describe('weapon, tool, consumable, key, misc; or a wearable: armor (protective gear), clothing (garments, hats, boots), accessory (rings, amulets, belts, bracelets)'),
    tags: z.array(ItemTagSchema).max(12).describe('Physical/magical properties used by skill checks and crafting'),
    spritePrompt: text(600, 'Visual description of the item alone, for its icon (no background or backdrop colour)'),
    damage: DiceArgSchema.optional(),
    attackBonus: num('Bonus to attack rolls (weapons)').optional(),
    armor: num('Armour: while worn (armor, clothing, accessory) or while carried (tools, misc)').optional(),
    slot: z
      .enum(WEAR_SLOTS)
      .optional()
      .describe('Wearables (armor, clothing, accessory) only: the one body slot it is worn on. head, chest (also cloaks, amulets), hands (gloves, bracers, shields), fingers (rings), legs (also belts), feet'),
    mightBonus: num('Wearables only: added to might while worn').optional(),
    agilityBonus: num('Wearables only: added to agility while worn').optional(),
    witsBonus: num('Wearables only: added to wits while worn').optional(),
    maxHpBonus: num('Wearables only: added to max health while worn').optional(),
    heal: num('HP restored per use (consumables)').optional(),
    uses: num('Uses before it is used up (consumables)').optional(),
    singleUse: z
      .boolean()
      .optional()
      .describe('True if one use spends it: food, a potion, a thrown flask or bomb, a key that stays in its lock, a torch that burns out. It then leaves the hotbar after its first use.'),
    value: num('Trade value in gold').optional(),
    unlocksExitId: z.string().max(40).optional().describe('Key items: exit id this opens'),
    unlocksRoomId: z.string().max(80).optional().describe('Room of that exit; defaults to the current room'),
  })
  .describe('A proposed item. The engine clamps its numbers to the current act budget.')
export type ItemProposal = z.infer<typeof ItemProposalSchema>

export const StatsProposalSchema = z.object({
  maxHp: num('Maximum hit points'),
  might: num('Strength modifier, about -2..4'),
  agility: num('Speed/dodge modifier, about -2..4'),
  wits: num('Cunning modifier, about -2..4'),
  armor: num('Natural armour, 0..3'),
  damage: DiceArgSchema,
})
export type StatsProposal = z.infer<typeof StatsProposalSchema>

/**
 * One step of a proposed objective (M11). Deliberately flat (a type enum plus optional refs, no
 * union) so it works as a Gemini function-call parameter; the engine checks that the fields the
 * type needs are there. A ref is an id from the state, or the exact name of something that is
 * not in the story yet (the engine then tracks it as a debt and binds it when it appears).
 */
export const StepProposalSchema = z.object({
  type: z
    .enum(GATE_TYPES)
    .describe(
      'has_item: the player holds item. reach_room: the player stands in room. meet_character: the player is in the same room as character. defeat_character: character is defeated. trust_at_least: character trusts the player at least level. deliver_item: item is in character\'s possession (handed over).',
    ),
  item: z.string().max(80).optional().describe('Item id, or the exact name of an item not in the story yet (has_item, deliver_item)'),
  room: z.string().max(80).optional().describe('Room id, or the exact name of a place not in the story yet (reach_room)'),
  character: z.string().max(80).optional().describe('Character id, or the exact name of someone not in the story yet (meet_character, defeat_character, trust_at_least, deliver_item)'),
  level: z.enum(TRUST_LEVELS).optional().describe('trust_at_least only'),
  label: z.string().max(200).optional().describe('What the player reads, in fiction and without numbers, e.g. "Find the vault key"'),
})
export type StepProposal = z.infer<typeof StepProposalSchema>

/** The adventure's main objective, proposed once by the setup call (M11). */
export const PrimaryProposalSchema = z
  .object({
    title: z.string().max(200).describe('Short name of the main quest, in fiction'),
    description: z.string().max(800).describe('One or two sentences the player reads: what they must do and why. No numbers.'),
    milestones: z
      .array(z.object({ steps: z.array(StepProposalSchema).min(1).max(6) }))
      .length(3)
      .describe('One milestone per act, in act order; each act needs its milestone before the story may move on'),
    keepAlive: z
      .array(z.string().max(80))
      .max(4)
      .optional()
      .describe('Names of characters who must survive the whole story (if one dies by the player\'s hand, the quest is lost). Usually none or one.'),
  })
  .describe('The main quest')
export type PrimaryProposal = z.infer<typeof PrimaryProposalSchema>

const DifficultySchema = z
  .enum(Object.keys(SKILL_DCS) as [keyof typeof SKILL_DCS, ...(keyof typeof SKILL_DCS)[]])
  .describe('How hard the attempt is for an ordinary person')

const ExitProposalSchema = z.object({
  id: z.string().min(1).max(40).describe('Short slug unique in the room, e.g. "north", "trapdoor"'),
  label: text(80, 'What the player sees, e.g. "A narrow stair down"'),
  locked: z.boolean().optional(),
})

const HotspotProposalSchema = z.object({
  id: z.string().min(1).max(40),
  label: text(80, 'Short name of the thing, e.g. "rusty lever" (shown when the player finds it)'),
  kind: z.enum(['exit', 'item', 'feature']),
  targetId: z.string().max(80).optional().describe('Exit id for exit hotspots; ground item name or id for item hotspots'),
  x: z.number().describe('Left edge, 0-1 of the background width, for the screen orientation named in the context'),
  y: z.number().describe('Top edge, 0-1 of the background height (portrait: keep the whole rect above 0.6)'),
  w: z.number().describe('Width, 0-1 (about 0.08-0.3)'),
  h: z.number().describe('Height, 0-1 (about 0.05-0.25)'),
})

export const TOOL_SCHEMAS = {
  move: z.object({
    exitId: id('Exit id in the current room. The exit must already lead to a room.'),
  }),
  create_room: z.object({
    fromExitId: id('Unexplored exit of the current room the new room attaches to'),
    name: text(60, 'Room name'),
    description: text(1000, 'What the room is like'),
    backgroundPrompt: text(1000, 'What the place looks like, for its background painting: no characters, no art style or orientation'),
    exits: z.array(ExitProposalSchema).max(10).describe('Further exits (the way back is added automatically)'),
    hotspots: z
      .array(HotspotProposalSchema)
      .max(16)
      .optional()
      .describe('2-4 interactable things painted in the background (hidden until the player looks), positioned for the current screen orientation'),
    groundItems: z.array(ItemProposalSchema).max(8).optional(),
    returnExitId: z.string().max(40).optional().describe('Id of the exit leading back; default is the opposite direction or "back"'),
    returnExitLabel: text(80, 'Label of the way back').optional(),
  }),
  spawn_character: z.object({
    name: text(60, 'Character name'),
    description: text(600, 'Who they are'),
    spritePrompt: text(600, 'Full-body visual description for their sprite'),
    role: CharacterRoleSchema,
    hostile: z.boolean().describe('True if they will fight the player'),
    species: text(60, 'Species or kind'),
    personality: text(200, 'Personality in a few words'),
    goal: text(200, 'What they want'),
    stats: StatsProposalSchema,
    trust: num('Starting trust toward the player, -100..100').optional(),
    voiceStyle: text(120, "How they sound, e.g. 'low gravelly man\u2019s voice, slow' or 'bright young woman, quick'").optional(),
    slotId: z.string().max(20).optional().describe('Preferred slot: left, center-left, center-right, right'),
    inventory: z.array(ItemProposalSchema).max(4).optional(),
  }),
  dismiss_character: z.object({
    characterId: id('Character leaving the scene for good'),
    reason: text(300, 'Why they leave'),
  }),
  speak: z.object({
    characterId: id('Speaking character, present in the current room'),
    line: text(400, 'Only the words they say, in their voice: one or two short sentences (shown in a speech bubble and read aloud). No actions, stage directions or *asterisks*: put the manner in emotion'),
    emotion: text(40, 'e.g. angry, amused, afraid').optional(),
    toCharacterId: z.string().max(80).optional().describe('Another present character being addressed; omit when speaking to the player'),
  }),
  update_character_memory: z.object({
    characterId: id('Character whose memory to replace'),
    summary: text(600, 'Complete updated summary of what they remember about the player, at most about 600 characters'),
  }),
  give_item: z.object({
    itemId: z.string().max(80).optional().describe('Existing item: on the ground here, or in fromCharacterId\'s inventory'),
    newItem: ItemProposalSchema.optional().describe('A brand-new item (use instead of itemId)'),
    fromCharacterId: z.string().max(80).optional().describe('Character handing it over'),
  }),
  take_item: z.object({
    itemId: id('Item in the player\'s hotbar'),
    toCharacterId: z.string().max(80).optional().describe('Character receiving it, if any'),
    reason: text(300, 'Why it is taken'),
  }),
  use_item: z.object({
    itemId: id('Item in the player\'s hotbar'),
    intent: text(300, 'What the player is trying to do with it'),
    stat: StatNameSchema,
    difficulty: DifficultySchema,
    helpfulTags: z.array(ItemTagSchema).max(6).optional().describe('Item properties that would help'),
    hinderingTags: z.array(ItemTagSchema).max(6).optional().describe('Item properties that would get in the way'),
    targetExitId: z.string().max(40).optional().describe('Exit in the current room being opened/forced'),
    targetCharacterId: z.string().max(80).optional(),
    failureDamage: num('Damage to the player if it fails').optional(),
  }),
  skill_check: z.object({
    intent: text(300, 'What the player attempts without an item'),
    stat: StatNameSchema,
    difficulty: DifficultySchema,
    targetExitId: z.string().max(40).optional(),
    failureDamage: num('Damage to the player if it fails').optional(),
  }),
  craft_item: z.object({
    itemIdA: id('First hotbar item'),
    itemIdB: id('Second hotbar item'),
    result: ItemProposalSchema,
  }),
  attack: z.object({
    attackerId: id('"player" or a character id'),
    targetId: id('"player" or a character id'),
    itemId: z.string().max(80).optional().describe('Player\'s weapon from the hotbar'),
  }),
  defend: z.object({
    how: text(200, 'How the player guards (optional flavour)').optional(),
  }),
  flee: z.object({
    how: text(200, 'How the player tries to get away (optional flavour)').optional(),
  }),
  make_peace: z.object({
    characterId: id('Hostile character present here who stands down'),
    reason: text(300, 'Why they stop fighting, e.g. "persuaded that the player means no harm"'),
  }),
  damage: z.object({
    targetId: id('"player" or a character id present here'),
    amount: num('Hit points lost'),
    cause: text(200, 'What caused it, e.g. "falling rocks"'),
  }),
  heal: z.object({
    targetId: id('"player" or a character id present here'),
    amount: num('Hit points restored'),
    source: text(200, 'What heals them'),
  }),
  scar_room: z.object({
    description: text(300, 'Lasting change to the current room, e.g. "the east wall is scorched"'),
    editPrompt: text(600, 'Edit instruction for the background image; keep everything else identical'),
  }),
  alter_character_appearance: z.object({
    characterId: id('Character present here'),
    variantKey: z.string().min(1).max(40).describe('Slug naming the change, e.g. "armoured", "scarred"; "base" switches back to their original look'),
    description: text(300, 'What changed'),
    editPrompt: text(600, 'Edit instruction for the sprite; keep pose and identity'),
  }),
  adjust_trust: z.object({
    characterId: id('Character whose trust changes'),
    delta: num('Change, -20..20'),
    reason: text(300, 'Why'),
  }),
  adjust_tension: z.object({
    delta: num('Change in story tension, -10..10'),
    reason: text(300, 'Why'),
  }),
  advance_act: z.object({
    reason: text(300, 'Which act goal or beat was reached'),
  }),
  propose_objective: z.object({
    title: text(80, 'Short name of the side quest, in fiction, e.g. "The miller\'s lost ring"'),
    description: text(300, 'One or two sentences the player reads: what to do and why. No numbers.'),
    steps: z.array(StepProposalSchema).max(4).describe('One or two steps the engine can check'),
    giverCharacterId: z.string().max(80).optional().describe('Present character who asks the player for this'),
    keepAliveCharacter: z.string().max(80).optional().describe('Character id or name who must not die, or the side quest fails'),
    rewardGold: num('Gold paid on success (clamped to the act budget)').optional(),
    rewardItem: ItemProposalSchema.optional().describe('Item given on success (clamped to the act budget)'),
  }),
  improve_player: z.object({
    stat: z.enum(GROWTH_STATS).describe('What grows: might, agility, wits, or maxHp (max health)'),
    amount: num('How much: 1 for might/agility/wits, up to 4 for maxHp (clamped)').optional(),
    reason: text(200, 'The in-fiction reason the player reads, e.g. "weeks of drills with the old sergeant" or "the spring\'s blessing". No numbers.'),
  }),
  reject_input: z.object({
    reason: z.string().min(1).max(400).describe('Private note: what the input did instead of attempting an action or replying (e.g. "declares the result: finds 100 gold"). Not shown to the player.'),
  }),
  end_adventure: z.object({
    outcome: z.enum(ENDING_OUTCOMES.filter((o) => o !== 'defeat') as ['victory', 'bittersweet', 'tragedy']),
    summary: text(1000, 'The epilogue: how the final moment resolved and what became of the people and places met (2-4 past-tense sentences)'),
  }),
} as const

export type ToolName = keyof typeof TOOL_SCHEMAS
export const TOOL_NAMES = Object.keys(TOOL_SCHEMAS) as ToolName[]
export type ToolArgs<N extends ToolName> = z.infer<(typeof TOOL_SCHEMAS)[N]>
export type ToolCall = { [N in ToolName]: { name: N; args: ToolArgs<N> } }[ToolName]

export const TOOL_DESCRIPTIONS: Record<ToolName, string> = {
  move: 'Move the player through an exit of the current room that already leads somewhere. Not allowed during combat.',
  create_room:
    'Create a new room behind an unexplored exit of the current room (follow with move to enter it). A way back is added automatically.',
  spawn_character:
    'Put a new character into a room slot. Stats are clamped to the current act budget. Hostile characters fight when combat starts.',
  dismiss_character: 'A character present in the current room leaves the story.',
  speak:
    'A character present in the current room says a line (to the player unless toCharacterId is given). The line is shown in a speech bubble over them; call once per character per turn.',
  update_character_memory:
    'Replace a character\'s memory of the player right away. Rarely needed: memories are summarised automatically after each encounter; use it only for something pivotal (a vow, a betrayal) that must stick immediately.',
  give_item:
    'The player receives an item for free: a ground item here, a gift from a present character, a reward, or a new item. Goes to the first free hotbar slot; if full it lands on the ground. Never a sale: a trader\'s wares are bought in the game\'s trade panel, not with this tool.',
  take_item: 'Remove an item from the player\'s hotbar (stolen, handed over as a gift or a delivery, used up by the story). Never a sale: selling to a trader happens in the game\'s trade panel.',
  use_item:
    'Open-ended use of a hotbar item. Consumables with heal restore HP; keys open matching exits; otherwise the engine rolls a skill check using the item\'s tags against the difficulty.',
  skill_check: 'Roll a skill check for an attempt that uses no item (climb, persuade, sneak...).',
  craft_item:
    'Combine two hotbar items into one new item. Both inputs are consumed; the result is clamped to the act budget.',
  attack:
    'Start or continue a fight: the player attacks a character (with an optional hotbar weapon), or a character ambushes the player outside combat. This is the only way a fight starts. During combat the engine rolls everything and runs the enemies\' turns itself.',
  defend: 'During combat: the player takes a defensive stance this round (+2 defence). Counts as their combat action.',
  flee: 'During combat: the player tries to escape (agility roll against the fastest enemy); success leads back to the previous room. Counts as their combat action.',
  make_peace:
    'A hostile character stands down (talked down, intimidated, bribed, surrendering). Only after a successful skill_check or use_item roll this turn that earned it; bosses never stand down. Ends the fight if nobody else is fighting.',
  damage: 'Environmental or narrative harm (trap, fall, poison) to the player or a present character. Clamped to the act budget.',
  heal: 'Restore HP to the player or a present character (rest, healer, potion from someone else). Clamped.',
  scar_room:
    'Permanently and visibly change the current room (burned tavern, collapsed bridge, flooded cellar). Edits its background picture, which is costly and limited: only for big lasting changes, never for small or temporary ones. Past the limit the change is kept in the story without a new picture.',
  alter_character_appearance:
    'Visibly and lastingly change a present character (new armour, a disguise, ageing, a scar). Edits their sprite on top of earlier changes; limited and costly, so only for changes that matter. Wounds at half health are drawn automatically. variantKey "base" restores their original look for free.',
  adjust_trust:
    'Change a character\'s trust in the player by at most 20 per call when the player\'s words or deeds would really change how they feel (small talk ±0-5, help or insults ±5-15, life-changing ±15-20).',
  adjust_tension: 'Nudge story tension up or down by at most 10 for dramatic beats.',
  advance_act: 'Move the story to the next act when the current act\'s goal is reached. Rejected if too early or while the main quest\'s milestone for this act is not complete.',
  propose_objective:
    'Offer the player a side quest (usually asked by a present character). The engine checks every step itself and is the only one that ever completes or fails it; you cannot. One or two steps of the listed types; things not yet in the story become debts you must introduce soon, using exactly the names you gave. Rejected if the steps cannot be checked, contradict each other, are already done, or too many side quests are open. Side quests end with their act.',
  improve_player:
    'The player grows lastingly stronger because the story earned it: training with a master, a hard-won victory, a boon or blessing. Raises might, agility or wits by 1, or max health by up to 4 (current health rises with it). Needs a reason in fiction. The engine allows only a few per act, spaced apart, and caps how high stats go; never because an act changed, never for nothing.',
  reject_input:
    'Refuse the player\'s input as out of bounds: it is neither something their character attempts nor a reply to a character, but declares the result of an action ("I pick the lock and find 100 gold"), narrates the world or other characters, or gives orders to the storyteller. The whole turn is then discarded: no other call of this turn takes effect and the player is asked to let the storyteller direct the story. Never for attempts, however bold or unlikely ("I try to pick the lock", "I leap the chasm"): those get a skill_check.',
  end_adventure:
    'End the story in act 3 in the turn its goal is settled: victory (achieved, little lost), bittersweet (in part or at a real cost) or tragedy (lost). Rejected if too early.',
}

/** JSON-Schema function declarations for Gemini (M2 passes these as `tools`). */
export interface ToolDeclaration {
  name: ToolName
  description: string
  parameters: Record<string, unknown>
}

/**
 * Keywords never sent to the model. Besides JSON-Schema noise ($schema, additionalProperties),
 * this drops every value bound: in the first real-model run (2026-12-06) Gemini rejected the
 * setup schema with 400 "The specified schema produces a constraint that has too many states
 * for serving" (its constrained decoder compiles string lengths, number ranges and array limits
 * into states; the error names exactly these). The bounds still apply: every reply and tool
 * call is validated with the zod schema afterwards, and the engine clamps the numbers.
 */
const MODEL_SCHEMA_DROP = new Set([
  '$schema',
  'additionalProperties',
  'minLength',
  'maxLength',
  'minimum',
  'maximum',
  'exclusiveMinimum',
  'exclusiveMaximum',
  'minItems',
  'maxItems',
  'pattern',
  'format',
])

/** The JSON Schema sent to Gemini (tools, JSON mode): types, enums, required and descriptions only. */
export function simplifyJsonSchema(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(simplifyJsonSchema)
  if (!node || typeof node !== 'object') return node
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
    // Inside `properties` the keys are field names (a field may be called "format"), not keywords.
    if (key === 'properties' && value && typeof value === 'object' && !Array.isArray(value)) {
      out[key] = Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, simplifyJsonSchema(v)]))
      continue
    }
    if (MODEL_SCHEMA_DROP.has(key)) continue
    out[key] = simplifyJsonSchema(value)
  }
  return out
}

export function toolDeclarations(names: readonly ToolName[] = TOOL_NAMES): ToolDeclaration[] {
  return names.map((name) => ({
    name,
    description: TOOL_DESCRIPTIONS[name],
    parameters: simplifyJsonSchema(z.toJSONSchema(TOOL_SCHEMAS[name])) as Record<string, unknown>,
  }))
}

// ---------------------------------------------------------------- parsing

const TAG_KEYS = new Set(['tags', 'helpfulTags', 'hinderingTags'])
const KNOWN_TAGS = new Set<string>(ITEM_TAGS)

/**
 * Lenient pre-pass over raw model args: normalises tag spellings ("Light Source" ->
 * light_source) and drops unknown tags instead of failing the whole call. Returns the dropped
 * tags so the engine can report them as clamps.
 */
export function normalizeToolArgs(args: unknown): { args: unknown; droppedTags: string[] } {
  const dropped: string[] = []
  const walk = (node: unknown, key: string | null): unknown => {
    if (Array.isArray(node)) {
      if (key && TAG_KEYS.has(key)) {
        const seen = new Set<string>()
        for (const raw of node) {
          if (typeof raw !== 'string') continue
          const tag = raw.trim().toLowerCase().replace(/[\s-]+/g, '_')
          if (KNOWN_TAGS.has(tag)) seen.add(tag)
          else dropped.push(raw)
        }
        return [...seen]
      }
      return node.map((entry) => walk(entry, null))
    }
    if (node && typeof node === 'object') {
      const out: Record<string, unknown> = {}
      for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
        if (v === null) continue // models sometimes send null for "not given"
        out[k] = walk(v, k)
      }
      return out
    }
    return node
  }
  return { args: walk(args ?? {}, null), droppedTags: dropped }
}

export type ParsedToolCall =
  | { ok: true; call: ToolCall; droppedTags: string[] }
  | { ok: false; name: string; reason: string }

export function isToolName(name: string): name is ToolName {
  return Object.prototype.hasOwnProperty.call(TOOL_SCHEMAS, name)
}

/**
 * Arguments the storyteller had before M21, when it ran trades: give_item.price (the player pays)
 * and take_item.payment (the player is paid). Trading is now the game's own (trade.ts), so a call
 * that still names a price is refused whole (it was meant as a sale: without the gold it would be
 * a free item or a lost one). The fields are gone from the tool schemas, so the model is not told
 * about them; old turn records keep only the resolved events, which still parse.
 */
export const RETIRED_TRADE_ARGS: Partial<Record<ToolName, string>> = { give_item: 'price', take_item: 'payment' }

export function parseToolCall(raw: { name: string; args?: unknown }): ParsedToolCall {
  if (!isToolName(raw.name)) return { ok: false, name: raw.name, reason: `unknown tool "${raw.name}"` }
  const retired = RETIRED_TRADE_ARGS[raw.name]
  const priced = retired && raw.args && typeof raw.args === 'object' ? (raw.args as Record<string, unknown>)[retired] : undefined
  if (Number(priced) > 0) {
    return { ok: false, name: raw.name, reason: `${retired} is not accepted: buying and selling with a trader happens in the game's trade panel, not in the story` }
  }
  const { args, droppedTags } = normalizeToolArgs(raw.args)
  const parsed = TOOL_SCHEMAS[raw.name].safeParse(args)
  if (!parsed.success) {
    const issues = parsed.error.issues
      .slice(0, 4)
      .map((i) => `${i.path.join('.') || '(args)'}: ${i.message}`)
      .join('; ')
    return { ok: false, name: raw.name, reason: `invalid arguments: ${issues}` }
  }
  return { ok: true, call: { name: raw.name, args: parsed.data } as ToolCall, droppedTags }
}
