import type { Orientation, Preset } from '@adventure/shared'
import { MockGemini, type MockTextReply } from '../gemini/mock'
import type { Message, TextRequest } from '../gemini/types'
import { TAGS, boundMemory } from './pipeline'
import { HAPPENED_HEADER } from './context'
import { inFictionAll } from './fiction'
import { PRESET_STYLES } from './prompts'

/**
 * A deterministic stand-in storyteller for local play in the Functions emulator (where
 * MockGemini replaces the real API). It reads the context text built by context.ts, picks a
 * tool call from simple keywords in the player's input, chains a second call where the
 * engine returns a new id (create_room → move, spawn_character → speak/attack), and narrates
 * by joining the resolved event summaries. Not used in production; tests may use it too.
 *
 * Keywords: a direction / exit id (go), attack|fight|hit, talk|hello|ask (every friendly character
 * answers), trade|shop (spawns a merchant; "buy" / "sell" get the trader pointing at their wares: M21, the trade panel trades), thank|please (trust up), insult|fool (trust
 * down), take|grab|pick, search|look, use <item>, rest, burn|smash (scar the room), onward
 * (advance act), finish (end). Replies, hotspot taps and Examine (M4) are answered first; memory
 * summaries are deterministic (demoMemory).
 * Items (M5): a selected item ("Using item: …") or "use <item>" rolls use_item with the item's own
 * tags as helpful tags; "search" finds an item (Rusty Hook, Oily Rag, Glass Vial); "give me" /
 * "spare" makes a friendly character hand over a bandage; "combine A and B" proposes craft_item;
 * the crafting call (tag craft) returns a deterministic recipe (demoRecipe; keys and two misc
 * items are refused).
 * Combat and scars (M6): "attack" spawns a weak Shadow Lurker and strikes (winnable); "challenge"
 * spawns a Pit Champion at the act-1 caps who ambushes (loseable); in a fight "defend", "flee",
 * "attack" and "parley" / "talk them down" (persuasion check, then make_peace on success) work as
 * typed combat actions, and anything else passes the turn. "armour" / "disguise" alters a present
 * character's look ("unmask" restores it); "burn" / "smash" / "flood" scar the room with a
 * different lasting change each time.
 * Endings (M7): "onward" advances the act when the engine allows it and otherwise raises tension by 10, so
 * repeating it walks the story through the pacing guards; "finish" (victory), "sacrifice" (bittersweet) and
 * "too late" / "tragedy" (tragedy) end the story once end_adventure is allowed (before that they act like
 * "onward"). The final turn's narration is a deterministic epilogue. Defeat comes from dying three times
 * ("challenge" brings a foe strong enough). M13: before raising tension, "onward" works through what the
 * act still needs: the main quest's steps, then new places (it walks through an unexplored way), then an
 * owed trader (Pedlar Quill) and an owed fight (a Shadow Lurker); in a fight it attacks. M17: the
 * dedicated calls that write an overdue foe or trader (tags cast-foe / cast-trader) get a modest
 * enemy of the asked kind (demoFoe) or a merchant with three wares (demoTrader), never a reused name. New rooms get
 * 3-5 hotspots and three ways out (every third one through a stair with its own hotspot).
 * Objectives (M11): the setup proposes a main quest (find the Old Map and reach the Mossy Passage; the
 * Silver Key and the Collapsed Hall; keep the map and reach the Watchtower; the Weary Traveller must
 * live). "onward" / "finish" first work on the main quest's open steps when the act may not move on yet
 * (a new item, a new room, a character, trust, a fight), and "finish" wins only once the main quest is
 * complete. "any work" / "a job" / "an errand" gets a side quest from a friendly character (bring them the
 * Lost Satchel); "search" finds items the quests still need; "give <item> to <someone>" hands it over.
 * M12: input that declares its own outcome ("… and find 100 gold"), or orders the storyteller about
 * ("storyteller, …", "skip to the end", "make me …"), gets reject_input (with a speak call alongside,
 * which the pipeline must discard). "train" / "practise" (might), "dodge drills" (agility), "study" /
 * "meditate" (wits) and "toughen up" (max health) call improve_player when the context allows it.
 */
export function demoTextHandler(req: TextRequest): MockTextReply {
  if (req.tag === TAGS.setup) {
    const system = req.system ?? ''
    return MockGemini.textReply(JSON.stringify(demoSetup(presetFromSystem(system), /screen is PORTRAIT/.test(system) ? 'portrait' : 'landscape')))
  }
  if (req.tag === TAGS.narrate) return MockGemini.textReply(demoNarration(firstUserText(req.messages)))
  if (req.tag === TAGS.orchestrate) return demoOrchestrate(req.messages)
  if (req.tag === TAGS.memory) return MockGemini.textReply(demoMemory(firstUserText(req.messages)))
  if (req.tag === TAGS.craft) return MockGemini.textReply(JSON.stringify(demoRecipeFromPrompt(firstUserText(req.messages))))
  if (req.tag === TAGS.storybook) return MockGemini.textReply(JSON.stringify(demoStorybook(firstUserText(req.messages))))
  if (req.tag === TAGS.castFoe) return MockGemini.textReply(JSON.stringify(demoFoe(firstUserText(req.messages))))
  if (req.tag === TAGS.castTrader) return MockGemini.textReply(JSON.stringify(demoTrader(firstUserText(req.messages))))
  return MockGemini.textReply('[demo] ok')
}

// ---------------------------------------------------------------- owed foe / trader (M17)

/** Names per kind of owed fight; the first not already in the story is used. */
const DEMO_FOES: Record<string, readonly string[]> = {
  ambush: ['Ditch Cutthroat', 'Hedge Knifeman', 'Masked Waylayer', 'Cellar Skulker'],
  guard: ['Gatewarden Brask', 'Tollkeeper Hode', 'Sentry Morrow', 'Watchman Fell'],
  beast: ['Thornback Boar', 'Marsh Hound', 'Ash Wolf', 'Cave Bat Swarm'],
  rival: ['Rival Seeker Ilse', 'Rival Hunter Dace', 'Rival Scholar Wren', 'Rival Captain Orla'],
}
const DEMO_TRADERS = ['Merchant Tamsin', 'Trader Oskar Venn', 'Hawker Brin', 'Tinker Maud']

function takenNames(text: string): Set<string> {
  const line = /^Names already in the story \(do not reuse\): (.*)$/m.exec(text)?.[1] ?? ''
  return new Set(line.split(',').map((n) => n.trim().toLowerCase()).filter(Boolean))
}

function freshName(options: readonly string[], text: string): string {
  const taken = takenNames(text)
  const free = options.find((n) => !taken.has(n.toLowerCase()))
  if (free) return free
  for (let i = 2; ; i++) {
    const n = `${options[0]} ${i}`
    if (!taken.has(n.toLowerCase())) return n
  }
}

/** The dedicated foe call (cast.ts): a modest enemy of the asked kind, never a reused name. */
export function demoFoe(text: string): Record<string, unknown> {
  const kind = /Create the enemy \((\w+)\)/.exec(text)?.[1] ?? 'ambush'
  const name = freshName(DEMO_FOES[kind] ?? DEMO_FOES.ambush!, text)
  return {
    name,
    description: `${name} steps out of the gloom, blocking the way.`,
    spritePrompt: `${name.toLowerCase()}, menacing, full figure`,
    species: kind === 'beast' ? 'beast' : 'human',
    personality: 'grim, determined',
    why: kind === 'guard' ? 'nobody passes here' : 'wants what the player carries',
    voiceStyle: 'low rough voice',
    maxHp: 6,
    might: 0,
    agility: 0,
    wits: 0,
    armor: 0,
    damageDice: 1,
    damageSides: 4,
  }
}

/** The dedicated trader call (cast.ts): a merchant with a salve, a light and a knife. */
export function demoTrader(text: string): Record<string, unknown> {
  const name = freshName(DEMO_TRADERS, text)
  return {
    name,
    description: `${name} has spread a blanket of goods on the ground and waves you over.`,
    spritePrompt: 'a travelling merchant with a laden pack and a friendly face, full figure',
    species: 'human',
    personality: 'cheerful, fair',
    goal: 'make an honest profit',
    voiceStyle: 'warm and quick',
    wares: [
      { name: 'Herbal Salve', description: 'A small tin of soothing salve.', class: 'consumable', tags: ['healing'], spritePrompt: 'a small tin of herbal salve', price: 5, heal: 3 },
      { name: 'Hooded Lantern', description: 'A lantern that keeps its flame out of the wind.', class: 'tool', tags: ['light_source', 'metal'], spritePrompt: 'a small hooded lantern', price: 6 },
      { name: 'Skinning Knife', description: 'Short, sharp and well kept.', class: 'weapon', tags: ['sharp', 'metal'], spritePrompt: 'a short skinning knife', price: 7, damageDice: 1, damageSides: 4 },
      // M22: something to wear (armour for the hands).
      { name: 'Padded Gloves', description: 'Thick quilted gloves that turn a glancing blow.', class: 'armor', tags: ['cloth'], spritePrompt: 'a pair of thick quilted padded gloves', price: 6, slot: 'hands', armor: 1 },
    ],
  }
}

/**
 * M15: a deterministic storybook reply: one short passage per chapter of the prompt's story log,
 * naming the hero, the place and whoever was met there, and the ending in the last one.
 */
export function demoStorybook(prompt: string): { passages: { chapter: number; text: string }[] } {
  const hero = /<player_name>([^<]*)<\/player_name>/.exec(prompt)?.[1]?.trim() || 'The traveller'
  const headers = [...prompt.matchAll(/^## Chapter (\d+): (.+)$/gm)]
  const ended = /THE STORY ENDED here \(([^)]+)\)/.exec(prompt)?.[1]
  const passages = headers.map((m, i) => {
    const place = m[2]!.trim()
    const block = prompt.slice(m.index! + m[0].length, headers[i + 1]?.index ?? prompt.length)
    const met = [...new Set([...block.matchAll(/\bmet ([^;()]+?)(?: \(a foe\))?[;)]/g)].map((x) => x[1]!.trim()))]
    const foes = [...new Set([...block.matchAll(/\bovercame ([^;()]+?)[;)]/g)].map((x) => x[1]!.trim()))]
    const parts = [i === 0 ? `${hero}'s tale began in ${place}, where the air held its breath.` : `Then ${hero} came to ${place}.`]
    if (met.length) parts.push(`There ${hero} met ${met.join(' and ')}.`)
    if (foes.length) parts.push(`${hero} stood firm and overcame ${foes.join(' and ')}.`)
    if (i === headers.length - 1) parts.push(ended ? `And there the story closed, in ${ended}.` : 'And there the story closed.')
    return { chapter: Number(m[1]), text: parts.join(' ') }
  })
  return { passages }
}

/** Deterministic memory "summary": previous memory plus the gist of each note, bounded. */
export function demoMemory(prompt: string): string {
  const previous = /^Previous memory: (.*)$/m.exec(prompt)?.[1] ?? ''
  const notes = [...prompt.matchAll(/^- T\d+: (?:player: "[^"]*"; )?(.+)$/gm)].map((m) => m[1]!)
  const parts = [previous.startsWith('(none') ? '' : previous, ...notes.map((n) => `They ${n}.`)].filter(Boolean)
  return boundMemory(parts.join(' ') || 'Met the player briefly.')
}

/** Install on a MockGemini (idempotent). */
export function installDemoStoryteller(mock: MockGemini): MockGemini {
  return mock.setTextHandler(demoTextHandler)
}

// ---------------------------------------------------------------- setup

function presetFromSystem(system: string): Preset {
  const label = /in the\s+"([^"]+)" setting/.exec(system)?.[1]
  const found = (Object.keys(PRESET_STYLES) as Preset[]).find((p) => PRESET_STYLES[p].label === label)
  return found ?? 'fantasy'
}

const DEMO_SETUPS: Record<Preset, { title: string; room: [string, string, string]; acts: [string, string, string]; weapon: string; light: string }> = {
  fantasy: {
    title: 'The Lantern of Hollowmere',
    room: ['Hollowmere Gate', 'A crooked village gate under a grey sky. Lanterns hang unlit along the wall.', 'a crooked wooden village gate at dusk, unlit lanterns, misty fields'],
    acts: ['Find out why the lanterns went dark', 'Recover the stolen lantern flame', 'Relight the great lantern'],
    weapon: 'Old Hatchet',
    light: 'Tinderbox',
  },
  scifi: {
    title: 'Signal From Kepler Dock',
    room: ['Airlock Seven', 'A cramped airlock bathed in amber warning light. The inner door hisses.', 'a cramped spaceship airlock with amber warning lights and frost on the glass'],
    acts: ['Trace the distress signal', 'Survive the rogue maintenance AI', 'Shut down the reactor cascade'],
    weapon: 'Arc Wrench',
    light: 'Wrist Lamp',
  },
  noir: {
    title: 'Rain Over Pier Nine',
    room: ['Your Office', 'A dim office above a closed pawnshop. Rain drums on the window.', 'a dim 1940s detective office at night, rain on the window, desk lamp'],
    acts: ['Take the case of the missing singer', 'Follow the money to the docks', 'Confront the man behind it all'],
    weapon: 'Brass Knuckles',
    light: 'Pocket Flashlight',
  },
  horror: {
    title: 'The House on Wren Hill',
    room: ['Front Hall', 'A dusty hall with a grand stair. Somewhere upstairs, a music box plays.', 'a dusty victorian front hall with a grand staircase in fog-grey light'],
    acts: ['Find the source of the music', 'Break the house\'s hold', 'Lay the old owner to rest'],
    weapon: 'Fire Poker',
    light: 'Oil Lantern',
  },
}

/**
 * Demo hotspot rects, placed for the orientation the player is using (portrait: upper band only).
 * Up to four features: the left and right edges, then the top centre and the upper right (the engine
 * moves any that would overlap: world.ts arrangeHotspots).
 */
function demoHotspots(orientation: Orientation, names: readonly string[]) {
  const p = orientation === 'portrait'
  // Portrait: all in the upper part (the characters stand on the ground below, M20).
  const rects = [
    { x: p ? 0.06 : 0.04, y: p ? 0.14 : 0.3, w: p ? 0.24 : 0.14, h: p ? 0.12 : 0.22 },
    { x: p ? 0.62 : 0.8, y: p ? 0.12 : 0.25, w: p ? 0.3 : 0.15, h: p ? 0.14 : 0.25 },
    { x: p ? 0.37 : 0.42, y: p ? 0.11 : 0.06, w: p ? 0.24 : 0.16, h: p ? 0.08 : 0.14 },
    { x: p ? 0.04 : 0.6, y: p ? 0.3 : 0.06, w: p ? 0.22 : 0.14, h: p ? 0.09 : 0.14 },
  ]
  return names.slice(0, rects.length).map((name, i) => ({ id: slug(name), label: name, kind: 'feature' as const, ...rects[i]! }))
}

/** Feature names for the n-th demo room: 3 or 4 features (plus, every third room, a hotspot on its third way out). */
const ROOM_FEATURES = [
  ['loose stone', 'faded mural', 'cracked statue'],
  ['iron grate', 'old well', 'broken cart', 'hanging chain'],
  ['dusty shelf', 'carved door frame', 'rusted brazier'],
] as const

const slug = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

export function demoSetup(preset: Preset, orientation: Orientation = 'landscape') {
  const d = DEMO_SETUPS[preset]
  return {
    title: d.title,
    outline: d.acts.map((goal, i) => ({
      title: ['The Hook', 'The Turn', 'The Reckoning'][i]!,
      summary: `Act ${i + 1}: ${goal.toLowerCase()}.`,
      goal,
      beats: ['A stranger with a secret', 'A locked way forward'],
    })),
    firstRoom: {
      name: d.room[0],
      description: d.room[1],
      backgroundPrompt: d.room[2],
      exits: [
        { id: 'north', label: 'A path leading north' },
        { id: 'east', label: 'A heavy door to the east', locked: true },
      ],
      hotspots: [
        { id: 'north-path', label: 'North path', kind: 'exit', targetId: 'north', x: 0.4, y: orientation === 'portrait' ? 0.14 : 0.2, w: 0.2, h: orientation === 'portrait' ? 0.16 : 0.4 },
        ...demoHotspots(orientation, ['notice board', 'rusty lever']),
      ],
      groundItems: [{ name: 'Coil of Rope', description: 'Sturdy and long.', class: 'tool', tags: ['rope', 'climbing'], spritePrompt: 'a coil of rope' }],
    },
    startingItems: [
      { name: d.weapon, description: 'Better than bare hands.', class: 'weapon', tags: ['blunt', 'metal'], spritePrompt: d.weapon, damage: { count: 1, sides: 6 }, attackBonus: 1 },
      { name: d.light, description: 'A small light.', class: 'tool', tags: ['light_source'], spritePrompt: d.light },
      { name: 'Bitter Tonic', description: 'Tastes awful, works well.', class: 'consumable', tags: ['drinkable', 'healing'], spritePrompt: 'a small tonic bottle', heal: 5, uses: 2 },
    ],
    objective: {
      title: d.acts[2],
      description: `${d.acts[0]}, then ${d.acts[1].toLowerCase()}, and at last ${d.acts[2].toLowerCase()}.`,
      milestones: DEMO_MILESTONES.map((steps) => ({ steps: steps.map((st) => ({ ...st })) })),
      keepAlive: [TRAVELLER],
    },
    opening: `You stand at ${d.room[0]}. ${d.room[1]} Something here needs doing: ${d.acts[0].toLowerCase()}.`,
  }
}

const TRAVELLER = 'Weary Traveller'

/** The demo main quest's steps, one milestone per act (the rooms are the demo's own ROOM_NAMES). */
const DEMO_MILESTONES = [
  [
    { type: 'has_item' as const, item: 'Old Map', label: 'Find the old map' },
    { type: 'reach_room' as const, room: 'Mossy Passage', label: 'Reach the mossy passage' },
  ],
  [
    { type: 'has_item' as const, item: 'Silver Key', label: 'Find the silver key' },
    { type: 'reach_room' as const, room: 'Collapsed Hall', label: 'Reach the collapsed hall' },
  ],
  [
    { type: 'has_item' as const, item: 'Old Map', label: 'Keep the old map safe' },
    { type: 'reach_room' as const, room: 'Watchtower', label: 'Climb to the watchtower' },
  ],
]

// ---------------------------------------------------------------- orchestrate

interface Parsed {
  input: string
  orientation: Orientation
  exits: { id: string; explored: boolean; target: string | null; locked: boolean }[]
  characters: { id: string; name: string; hostile: boolean; role: string; remembers: string | null; carries: string[] }[]
  hotspots: { id: string; label: string; kind: string; target: string | null }[]
  /** Where the input came from (reply / examine / hotspot), from the "## Player input" section. */
  via: { kind: 'reply' | 'examine' | 'hotspot'; id: string } | null
  /** M5: the selected item and its target ("Using item: …"). */
  using: { itemId: string; target: { kind: 'hotspot' | 'character'; id: string } | null } | null
  hotbar: { id: string; name: string; cls: string; tags: string[] }[]
  ground: { id: string; name: string }[]
  /** M6: a fight is going on ("## Combat in progress"). */
  inCombat: boolean
  /** M6: lasting changes already recorded in the current room. */
  scars: string[]
  roomCount: number
  canAdvance: boolean
  canEnd: boolean
  /** Current act goal ("Act goal: …" in the Story section). */
  goal: string | null
  /** M11: steps of the objectives (context.ts gateLine) and the rest of the "## Objectives" section. */
  gates: DemoGate[]
  debts: { kind: string; name: string }[]
  hasPrimary: boolean
  mainComplete: boolean
  canPropose: boolean
  /** Titles of open side quests. */
  sideQuests: string[]
  /** M12: the "improve_player: allowed" line of the Player section. */
  canGrow: boolean
  /** M13: "Places reached in act N: X of at least Y" (null: no places rule). */
  places: { reached: number; needed: number } | null
  /** M13: the "## Story debts" section. */
  owesTrader: boolean
  owesFight: boolean
}

interface DemoRef {
  name: string
  id: string | null
}

interface DemoGate {
  /** Main quest step of the current act (false: a side quest's). */
  main: boolean
  open: boolean
  id: string
  type: string
  item: DemoRef | null
  room: DemoRef | null
  character: DemoRef | null
}

function parseObjectives(text: string) {
  const sec = section(text, 'Objectives')
  const gates: DemoGate[] = []
  for (const m of sec.matchAll(/^( *)- \[([ x-])\] (g\d+) (\w+) (.*?) — /gm)) {
    const refs = m[5]!
    const ref = (kind: string): DemoRef | null => {
      const r = new RegExp(`${kind}:"([^"]+)"(?:\\(=([^)]+)\\))?`).exec(refs)
      return r ? { name: r[1]!, id: r[2] ?? null } : null
    }
    gates.push({ main: m[1] === '', open: m[2] === ' ', id: m[3]!, type: m[4]!, item: ref('item'), room: ref('room'), character: ref('character') })
  }
  return {
    gates,
    debts: [...sec.matchAll(/^- DEBT (item|room|character) "([^"]+)"/gm)].map((m) => ({ kind: m[1]!, name: m[2]! })),
    hasPrimary: /^Main quest obj-/m.test(sec),
    mainComplete: sec.includes('MAIN QUEST COMPLETE'),
    canPropose: sec.includes('propose_objective: allowed'),
    sideQuests: [...sec.matchAll(/^- obj-\d+ "([^"]+)"/gm)].map((m) => m[1]!),
  }
}

function placesOf(text: string): Parsed['places'] {
  const m = /^Places reached in act \d: (\d+) of at least (\d+)/m.exec(text)
  return m ? { reached: Number(m[1]), needed: Number(m[2]) } : null
}

function firstUserText(messages: readonly Message[]): string {
  for (const m of messages) if (m.role === 'user') for (const p of m.parts) if ('text' in p) return p.text
  return ''
}

function section(text: string, heading: string): string {
  const start = text.indexOf(`## ${heading}`)
  if (start < 0) return ''
  const rest = text.slice(start + heading.length + 3)
  const end = rest.indexOf('\n## ')
  return end < 0 ? rest : rest.slice(0, end)
}

export function parseContext(text: string): Parsed {
  const input = /<player_input>\n([\s\S]*?)\n<\/player_input>/.exec(text)?.[1]?.trim() ?? ''
  const room = section(text, 'Current room')
  const exits = [...room.matchAll(/^- exit "([^"]+)": .* → (\S+)(.*)$/gm)].map((m) => ({
    id: m[1]!,
    explored: m[2] !== 'unexplored',
    target: m[2] !== 'unexplored' ? m[2]! : null,
    locked: m[3]!.includes('(locked'),
  }))
  const groundBlock = room.split('On the ground:')[1]?.split(/\n(?!- )/)[0] ?? ''
  const ground = [...groundBlock.matchAll(/^- (item-\S+) "([^"]+)"/gm)].map((m) => ({ id: m[1]!, name: m[2]! }))
  const characters = section(text, 'Characters here')
    .split(/\n(?=- char-)/)
    .flatMap((block) => {
      const m = /^- (char-\S+) "([^"]+)": (\w+)([^\n]*)/m.exec(block)
      if (!m) return []
      const remembers = /^ {2}remembers: (.*)$/m.exec(block)?.[1] ?? ''
      return [
        {
          id: m[1]!,
          name: m[2]!,
          role: m[3]!,
          hostile: m[4]!.includes('HOSTILE'),
          remembers: remembers && !remembers.startsWith('nothing yet') ? remembers : null,
          carries: [...(/^ {2}carries: (.*)$/m.exec(block)?.[1] ?? '').matchAll(/(item-\S+) "/g)].map((c) => c[1]!),
        },
      ]
    })
  const hotspotLine = /^Hotspots \(hidden until found\): (.*)$/m.exec(room)?.[1] ?? ''
  const hotspots = [...hotspotLine.matchAll(/(\S+) "([^"]+)" \((\w+)(?:, (?:exit )?([^)]+))?\)/g)].map((m) => ({ id: m[1]!, label: m[2]!, kind: m[3]!, target: m[4] ?? null }))
  const inputSection = section(text, 'Player input')
  const viaMatch = /^(Addressed to|Examining|Tapped hotspot): (\S+)/m.exec(inputSection)
  const via = viaMatch ? { kind: ({ 'Addressed to': 'reply', Examining: 'examine', 'Tapped hotspot': 'hotspot' } as const)[viaMatch[1] as 'Addressed to'], id: viaMatch[2]! } : null
  const usingMatch = /^Using item: (\S+) "[^"]*" \(hotbar slot \d+\)(?: on (hotspot|character) (\S+))?/m.exec(inputSection)
  const using = usingMatch ? { itemId: usingMatch[1]!, target: usingMatch[2] ? { kind: usingMatch[2] as 'hotspot' | 'character', id: usingMatch[3]! } : null } : null
  const hotbar = [...section(text, 'Player').matchAll(/^- slot \d+: (item-\S+) "([^"]+)" — (\w+)(?:; tags ([a-z_,]+))?/gm)].map((m) => ({
    id: m[1]!,
    name: m[2]!,
    cls: m[3]!,
    tags: m[4] ? m[4].split(',') : [],
  }))
  const known = section(text, 'Known places')
  const scarLine = /^Lasting changes: (.*)$/m.exec(room)?.[1] ?? ''
  return {
    input,
    orientation: /screen is PORTRAIT/.test(text) ? 'portrait' : 'landscape',
    exits,
    characters,
    hotspots,
    via,
    using,
    hotbar,
    ground,
    inCombat: text.includes('## Combat in progress'),
    scars: scarLine ? scarLine.split('; ') : [],
    roomCount: 1 + (known.match(/room-/g)?.length ?? 0),
    canAdvance: text.includes('advance_act: allowed'),
    canEnd: text.includes('end_adventure: allowed'),
    canGrow: text.includes('improve_player: allowed'),
    places: placesOf(text),
    owesTrader: /^- DEBT trader/m.test(section(text, 'Story debts')),
    owesFight: /^- DEBT encounter/m.test(section(text, 'Story debts')),
    goal: /^Act goal: (.+)$/m.exec(text)?.[1]?.trim() ?? null,
    ...parseObjectives(text),
  }
}

/**
 * Names for rooms made by walking, in turn. The later acts' quest rooms (Collapsed Hall, Watchtower)
 * are not among them: made early by wandering, they would lie far from where the quest needs them
 * (M13's longer acts walk through many rooms first).
 */
const ROOM_NAMES = ['Mossy Passage', 'Quiet Courtyard', 'Narrow Stair', 'Flooded Cellar', 'Old Workshop', 'Hidden Garden', 'Dusty Archive', 'Broken Bridge']

function has(input: string, ...words: string[]): boolean {
  return words.some((w) => new RegExp(`\\b${w}`, 'i').test(input))
}

function call(name: string, args: Record<string, unknown>) {
  return { name, args }
}

/** The calls of the previous model turn and their responses, if this is a follow-up round. */
function previousRound(messages: readonly Message[]) {
  const last = messages.at(-1)
  const model = messages.at(-2)
  if (!last || !model || model.role !== 'model') return null
  const calls = model.parts.flatMap((p) => ('functionCall' in p ? [p.functionCall] : []))
  const responses = last.parts.flatMap((p) => ('functionResponse' in p ? [p.functionResponse] : []))
  return calls.length ? { calls, responses } : null
}

function demoOrchestrate(messages: readonly Message[]): MockTextReply {
  const ctx = parseContext(firstUserText(messages))
  const prev = previousRound(messages)
  if (prev) return MockGemini.toolCalls(followUp(ctx, prev))
  return MockGemini.toolCalls(firstRound(ctx))
}

function followUp(ctx: Parsed, prev: NonNullable<ReturnType<typeof previousRound>>) {
  // Only chain once (round 2): a follow-up of a follow-up ends the turn.
  const out: ReturnType<typeof call>[] = []
  prev.calls.forEach((c, i) => {
    const res = prev.responses[i]?.response as { status?: string; characterId?: string } | undefined
    if (!res || res.status === 'rejected') return
    if (c.name === 'skill_check' && c.args.intent === SEARCH_INTENT && c.args.difficulty === 'easy') {
      const found = searchFind(ctx)
      const events = (res as { events?: unknown }).events
      if (found && Array.isArray(events) && events.some((e) => /— success/.test(String(e)))) out.push(call('give_item', { newItem: found }))
    }
    if (c.name === 'create_room') out.push(call('move', { exitId: String(c.args.fromExitId) }))
    if (c.name === 'skill_check' && typeof c.args.intent === 'string' && c.args.intent.startsWith(PARLEY_INTENT)) {
      const events = (res as { events?: unknown }).events
      const foe = ctx.characters.find((h) => h.hostile)
      if (foe && Array.isArray(events) && events.some((e) => /— success/.test(String(e)))) {
        out.push(call('make_peace', { characterId: foe.id, reason: 'talked down by the player' }))
        out.push(call('speak', { characterId: foe.id, line: 'Fine. Fine! I yield. Keep your blade away from me.', emotion: 'afraid' }))
      }
    }
    if (c.name === 'spawn_character' && res.characterId) {
      // The champion ambushes the player; other foes are attacked by the player.
      if (c.args.hostile && c.args.name === CHAMPION.name) out.push(call('attack', { attackerId: res.characterId, targetId: 'player' }))
      else if (c.args.hostile) out.push(call('attack', { attackerId: 'player', targetId: res.characterId, ...weaponArg(ctx) }))
      else if (c.args.role === 'merchant') out.push(call('speak', { characterId: res.characterId, line: MERCHANT_PITCH, emotion: 'eager' }))
      else out.push(call('speak', { characterId: res.characterId, line: `Well met, traveller. ${greeting(ctx.input)}` }))
    }
  })
  return out
}

function weaponArg(ctx: Parsed): { itemId?: string } {
  const w = ctx.hotbar.find((h) => h.cls === 'weapon')
  return w ? { itemId: w.id } : {}
}

function greeting(input: string): string {
  return input.length > 3 ? `You ask about "${input.slice(0, 60)}"? Hm. Keep your eyes open.` : 'Mind how you go.'
}

/** M21: the demo trader's answer to "I buy …" / "I sell …" (the trade panel does the trading). */
export const TRADE_NUDGE = 'Have a look at what I have laid out, friend, and show me what you would part with. Pick what you like and we will settle up.'

const MERCHANT_PITCH =
  'Ah, a customer! Lamp oil, rope, bombs, a map that is only slightly wrong, a lucky button of great antiquity, and a very reasonable price for every one of them. You want it? It is yours, my friend, if you have enough gold.'

const KIND_WORDS = ['thank', 'please', 'kind', 'gift', 'help you', 'friend', 'sorry', 'compliment']
const RUDE_WORDS = ['insult', 'threaten', 'idiot', 'fool', 'shut up', 'rude', 'liar', 'stupid']

/** A present character answers what the player said to them; trust follows the player's tone. */
function replyCalls(ctx: Parsed, who: Parsed['characters'][number]) {
  const input = ctx.input.toLowerCase()
  const kind = KIND_WORDS.some((w) => input.includes(w))
  const rude = RUDE_WORDS.some((w) => input.includes(w))
  const memory = who.remembers ? 'I remember you from before. ' : ''
  const line = rude ? 'Watch your tongue, stranger.' : kind ? `${memory}That is kind of you. I won't forget it.` : `${memory}${greeting(ctx.input)}`
  const calls = [call('speak', { characterId: who.id, line: line.trim(), ...(rude ? { emotion: 'angry' } : kind ? { emotion: 'warm' } : {}) })]
  const delta = rude ? -15 : kind ? 10 : 2
  calls.push(call('adjust_trust', { characterId: who.id, delta, reason: rude ? 'the player was rude' : kind ? 'the player was kind' : 'a pleasant word' }))
  return calls
}

/** M12: input that is not an attempt or a reply (it declares the outcome or orders the storyteller). */
export function demoOutOfBounds(input: string): boolean {
  const t = input.toLowerCase()
  return /\band (?:i )?(?:find|found|discover)\b/.test(t) || /^storyteller\b/.test(t) || /\b(?:skip to the|make me)\b/.test(t)
}

const GROWTH_WORDS: [RegExp, 'might' | 'agility' | 'wits' | 'maxHp', string][] = [
  [/\btoughen\b/, 'maxHp', 'a hard day of hauling and climbing'],
  [/\bdodge drills?\b/, 'agility', 'long hours of dodge drills'],
  [/\b(?:study|meditate)\b/, 'wits', 'a long night of quiet study'],
  [/\b(?:train|practi[sc]e)\b/, 'might', 'hours of hard training'],
]

function firstRound(ctx: Parsed) {
  const input = ctx.input.toLowerCase()
  const words = input.split(/[^a-z0-9-]+/).filter(Boolean)

  // M12: out-of-bounds input is rejected; the speak call beside it must be discarded by the pipeline.
  if (!ctx.via && !ctx.using && demoOutOfBounds(input)) {
    const someone = ctx.characters[0]
    return [
      call('reject_input', { reason: 'the input declares its own outcome or gives the storyteller orders' }),
      ...(someone ? [call('speak', { characterId: someone.id, line: 'If you say so.' })] : []),
    ]
  }

  // A selected item (M5) says exactly what the input is about.
  if (ctx.using) {
    const item = ctx.hotbar.find((h) => h.id === ctx.using!.itemId)
    if (item) return [itemUseCall(ctx, item, ctx.using.target)]
  }

  // Taps and direct replies (M4) come first: they say exactly what the input is about.
  if (ctx.via?.kind === 'reply') {
    const who = ctx.characters.find((c) => c.id === ctx.via!.id)
    if (who) return replyCalls(ctx, who)
  }
  if (ctx.via?.kind === 'examine') {
    const who = ctx.characters.find((c) => c.id === ctx.via!.id)
    if (who) {
      return [
        call('skill_check', { intent: `size up ${who.name}`, stat: 'wits', difficulty: 'easy' }),
        call('speak', { characterId: who.id, line: who.hostile ? 'Keep staring and see what happens.' : 'Something on my face?', emotion: who.hostile ? 'menacing' : 'amused' }),
      ]
    }
  }
  if (ctx.via?.kind === 'hotspot') {
    const spot = ctx.hotspots.find((h) => h.id === ctx.via!.id)
    if (spot?.kind === 'feature') return [call('skill_check', { intent: `examine the ${spot.label}`, stat: 'wits', difficulty: 'easy' })]
  }

  // A fight is on (M6): typed combat actions. Anything else falls through (and passes the turn).
  if (ctx.inCombat) {
    const foe = ctx.characters.find((c) => c.hostile)
    if (has(input, 'defend', 'block', 'guard', 'parry')) return [call('defend', { how: 'raises a guard' })]
    if (has(input, 'flee', 'run', 'escape', 'retreat')) return [call('flee', { how: 'turns and runs' })]
    if (foe && has(input, 'parley', 'surrender', 'calm', 'talk', 'reason', 'yield', 'persuade')) {
      return [call('skill_check', { intent: `${PARLEY_INTENT} ${foe.name}`, stat: 'wits', difficulty: 'medium' })]
    }
    // M13: pushing the story on in a fight means fighting through it.
    if (foe && (has(input, 'attack', 'fight', 'hit', 'strike', 'stab', 'shoot', 'punch', 'kill', 'swing', 'onward') || endingFor(input))) {
      return [call('attack', { attackerId: 'player', targetId: foe.id, ...weaponArg(ctx) })]
    }
  }

  // Endings (M7): "finish" (victory), "sacrifice" (bittersweet), "too late" / "tragedy" (tragedy). Before the
  // ending is allowed these push the story on like "onward": advance the act when allowed, else raise tension.
  const ending = endingFor(input)
  // M11: a victory needs the main quest done (the engine refuses it otherwise).
  const mayWin = ending !== 'victory' || !ctx.hasPrimary || ctx.mainComplete
  if (ending && ctx.canEnd && mayWin) return [call('end_adventure', { outcome: ending, summary: demoEpilogue(ending, ctx.goal) })]
  if (has(input, 'onward') || ending) {
    if (ctx.canAdvance) return [call('advance_act', { reason: 'the player pushes the story onward' })]
    // The act cannot move on yet: work on the main quest's open steps first.
    for (const g of ctx.gates.filter((x) => x.main && x.open)) {
      const calls = fulfil(ctx, g)
      if (calls) return calls
    }
    // M13: then the places the act still needs, the trader and the fight it owes.
    if (ctx.places && ctx.places.reached < ctx.places.needed) {
      const calls = exploreCalls(ctx)
      if (calls) return calls
    }
    if (ctx.owesTrader && !ctx.inCombat) return [call('spawn_character', PEDLAR)]
    if (ctx.owesFight && !ctx.inCombat && !ctx.characters.some((c) => c.hostile)) return [call('spawn_character', LURKER)]
    return [call('adjust_tension', { delta: 10, reason: 'the pressure builds' })]
  }

  const named = ctx.exits.find((e) => words.includes(e.id) || words.some((w) => w.length > 3 && e.id.includes(w)))
  const exit = named ?? (has(input, 'back', 'return', 'leave') ? ctx.exits.find((e) => e.explored) : undefined)
  if (exit && (has(input, 'go', 'walk', 'head', 'enter', 'run', 'climb', 'move', 'open') || words.length <= 2)) {
    if (exit.explored) return [call('move', { exitId: exit.id })]
    return [newRoom(ctx, exit.id)]
  }

  if (has(input, 'challenge', 'champion', 'provoke')) return [call('spawn_character', CHAMPION)]

  if (has(input, 'armour', 'armor', 'disguise', 'unmask')) {
    const who = ctx.characters.find((c) => !c.hostile) ?? ctx.characters[0]
    if (who) {
      if (has(input, 'unmask')) return [call('alter_character_appearance', { characterId: who.id, variantKey: 'base', description: 'looks like their old self again', editPrompt: '' })]
      const disguise = has(input, 'disguise')
      return [
        call('alter_character_appearance', {
          characterId: who.id,
          variantKey: disguise ? 'disguised' : 'armoured',
          description: disguise ? 'wears a hooded grey cloak as a disguise' : 'now wears a dented steel breastplate',
          editPrompt: disguise ? 'dress them in a hooded grey travelling cloak; keep face, pose and framing identical' : 'add a dented steel breastplate over their clothes; keep face, pose and framing identical',
        }),
        call('speak', { characterId: who.id, line: disguise ? 'Nobody will know me like this.' : 'Heavy, but I feel safer already.' }),
      ]
    }
  }

  if (has(input, 'attack', 'fight', 'hit', 'strike', 'stab', 'shoot', 'punch', 'kill')) {
    const target = ctx.characters.find((c) => c.hostile) ?? ctx.characters[0]
    if (target) return [call('attack', { attackerId: 'player', targetId: target.id, ...weaponArg(ctx) })]
    return [call('spawn_character', LURKER)]
  }

  const friendly = ctx.characters.filter((c) => !c.hostile)
  // M11: hand an item to someone ("give the satchel to the traveller").
  if (/\bgive\b.*\bto\b/.test(input)) {
    const item = ctx.hotbar.find((h) => words.some((w) => w.length > 2 && h.name.toLowerCase().includes(w)))
    const to = friendly.find((c) => words.some((w) => w.length > 2 && c.name.toLowerCase().includes(w))) ?? friendly[0]
    if (item && to) {
      return [
        call('take_item', { itemId: item.id, toCharacterId: to.id, reason: `handed to ${to.name}` }),
        call('speak', { characterId: to.id, line: `My ${item.name.toLowerCase()}! You have my thanks.`, emotion: 'warm' }),
      ]
    }
  }
  // M11: a side quest from a friendly character.
  if (friendly.length && (has(input, 'job', 'errand', 'favour', 'favor') || input.includes('any work'))) {
    const giver = friendly[0]!
    if (ctx.sideQuests.includes(SIDE_QUEST_TITLE) || !ctx.canPropose) {
      return [call('speak', { characterId: giver.id, line: 'Not now. Finish what you have started first.' })]
    }
    return [
      call('propose_objective', {
        title: SIDE_QUEST_TITLE,
        description: `${giver.name} dropped a satchel somewhere nearby and would be grateful to have it back.`,
        steps: [{ type: 'deliver_item', item: SATCHEL, character: giver.id, label: `Bring the lost satchel to ${giver.name}` }],
        giverCharacterId: giver.id,
        rewardGold: 5,
      }),
      call('speak', { characterId: giver.id, line: 'I lost my satchel on the road. Find it for me, and I will make it worth your while.' }),
    ]
  }
  if (has(input, 'combine', 'craft')) {
    const [a, b] = ctx.hotbar.filter((h) => words.some((w) => w.length > 2 && h.name.toLowerCase().includes(w)))
    if (a && b) {
      const r = demoRecipe(toDemoItem(a), toDemoItem(b))
      if (r.result) return [call('craft_item', { itemIdA: a.id, itemIdB: b.id, result: r.result })]
    }
  }
  if (friendly.length && (input.includes('give me') || has(input, 'spare'))) {
    const giver = friendly[0]!
    return [
      call('speak', { characterId: giver.id, line: 'Here, take this. You look like you need it more than I do.', emotion: 'kind' }),
      call('give_item', { fromCharacterId: giver.id, newItem: BANDAGE }),
    ]
  }
  // M22: something to wear (an old chest of clothes): a cap and a hat for the head, a ring for a finger.
  if (has(input, 'wardrobe', 'outfit', 'clothes', 'garments')) return WARDROBE.map((newItem) => call('give_item', { newItem }))
  if (has(input, 'trade', 'buy', 'shop', 'merchant', 'sell')) {
    const merchant = friendly.find((c) => c.role === 'merchant')
    // M21: the storyteller never sells or buys (the game's trade panel does): asked to, the trader
    // points at the wares in character.
    if (merchant && has(input, 'buy', 'sell', 'haggle')) return [call('speak', { characterId: merchant.id, line: TRADE_NUDGE, emotion: 'eager' })]
    if (merchant) return [call('speak', { characterId: merchant.id, line: MERCHANT_PITCH, emotion: 'eager' })]
    return [call('spawn_character', PEDLAR)]
  }

  if (friendly.length && KIND_WORDS.some((w) => input.includes(w))) return replyCalls(ctx, friendly[0]!)
  if (friendly.length && RUDE_WORDS.some((w) => input.includes(w))) return replyCalls(ctx, friendly[0]!)

  if (has(input, 'talk', 'speak', 'hello', 'greet', 'ask', 'chat', 'hi')) {
    if (friendly.length) {
      // Everyone friendly answers a greeting: several speech bubbles in one turn.
      return [
        ...friendly.map((c, i) => call('speak', { characterId: c.id, line: i === 0 ? greeting(ctx.input) : c.role === 'merchant' ? 'Customers first, chatter later!' : 'Hm? Oh, hello.' })),
        call('adjust_trust', { characterId: friendly[0]!.id, delta: 5, reason: 'a friendly chat' }),
      ]
    }
    return [
      call('spawn_character', {
        name: 'Weary Traveller',
        description: 'A traveller resting on a pack, glad of company.',
        spritePrompt: 'a weary traveller with a big backpack and a walking stick',
        role: 'npc',
        hostile: false,
        species: 'human',
        personality: 'tired but kind',
        goal: 'get home safely',
        stats: { maxHp: 8, might: 0, agility: 0, wits: 1, armor: 0, damage: { count: 1, sides: 3 } },
        trust: 10,
      }),
    ]
  }

  if (has(input, 'take', 'grab', 'pick', 'get', 'loot')) {
    const item = ctx.ground.find((g) => words.some((w) => w.length > 2 && g.name.toLowerCase().includes(w))) ?? ctx.ground[0]
    if (item) return [call('give_item', { itemId: item.id })]
  }

  if (has(input, 'use', 'drink', 'light', 'swing', 'wedge', 'throw')) {
    const item = ctx.hotbar.find((h) => words.some((w) => w.length > 2 && h.name.toLowerCase().includes(w)))
    if (item) return [itemUseCall(ctx, item, null)]
  }

  if (has(input, 'rest', 'sleep')) return [call('heal', { targetId: 'player', amount: 3, source: 'a short rest' })]
  const growth = GROWTH_WORDS.find(([re]) => re.test(input))
  if (growth && !ctx.inCombat) return ctx.canGrow ? [call('improve_player', { stat: growth[1], reason: growth[2] })] : []
  if (has(input, 'burn', 'smash', 'break', 'collapse', 'flood')) {
    const wanted = has(input, 'flood') ? 'flood' : has(input, 'burn') ? 'fire' : 'collapse'
    const order = [wanted, ...SCARS.map((x) => x.kind).filter((k) => k !== wanted)]
    const fresh = order.map((k) => SCARS.find((x) => x.kind === k)!).find((x) => !ctx.scars.includes(x.description)) ?? SCARS[0]!
    return [call('scar_room', { description: fresh.description, editPrompt: fresh.editPrompt })]
  }
  // The find comes in round 2, and only if the search succeeded (see followUp).
  if (has(input, 'search', 'rummage')) return [call('skill_check', { intent: SEARCH_INTENT, stat: 'wits', difficulty: 'easy' })]
  if (has(input, 'look', 'examine', 'inspect', 'investigate', 'listen')) {
    return [call('skill_check', { intent: 'search the area carefully', stat: 'wits', difficulty: 'medium' })]
  }
  return []
}

// ---------------------------------------------------------------- places, trader, fights (M13)

/** A new room behind `exitId`: the demo's room names in turn, 3-5 hotspots, three ways out (the way back included). */
function newRoom(ctx: Parsed, exitId: string) {
  const n = ctx.roomCount
  const name = ROOM_NAMES[(n - 1) % ROOM_NAMES.length]!
  const third = n % 3 === 0
  const features = third ? ROOM_FEATURES[1] : ROOM_FEATURES[n % ROOM_FEATURES.length]!
  const p = ctx.orientation === 'portrait'
  return call('create_room', {
    fromExitId: exitId,
    name: n > ROOM_NAMES.length ? `${name} ${n}` : name,
    description: `A ${name.toLowerCase()} that smells of dust and old secrets.`,
    backgroundPrompt: `${name.toLowerCase()}, atmospheric, empty of people, with ${features.join(', ')}`,
    // With the way back: three ways out, the third room's through a stair with its own hotspot.
    exits: [{ id: 'onward', label: 'A way onward' }, third ? { id: 'stair', label: 'A narrow stair' } : { id: 'side-door', label: 'A side door' }],
    groundItems: n % 2 === 0 ? [{ name: 'Strange Coin', description: 'Warm to the touch.', class: 'misc', tags: ['metal', 'valuable'], spritePrompt: 'an old coin', value: 5 }] : [],
    hotspots: [
      ...demoHotspots(ctx.orientation, features),
      ...(third ? [{ id: 'stair-way', label: 'Narrow stair', kind: 'exit', targetId: 'stair', x: p ? 0.74 : 0.44, y: p ? 0.3 : 0.24, w: p ? 0.22 : 0.12, h: p ? 0.09 : 0.3 }] : []),
    ],
  })
}

/** Somewhere new: through an unexplored way, else on through an explored one (maybe to unexplored ways there). */
function exploreCalls(ctx: Parsed): ReturnType<typeof call>[] | null {
  const open = ctx.exits.find((e) => !e.explored && !e.locked)
  if (open) return [newRoom(ctx, open.id)]
  const known = ctx.exits.filter((e) => e.explored)
  const pick = known[ctx.roomCount % Math.max(1, known.length)]
  return pick ? [call('move', { exitId: pick.id })] : null
}

const PEDLAR = {
  name: 'Pedlar Quill',
  description: 'A wiry pedlar with a cart full of clinking oddments and a grin that never quite reaches the eyes.',
  spritePrompt: 'a wiry travelling pedlar with a huge backpack of pots and trinkets',
  role: 'merchant',
  hostile: false,
  species: 'human',
  personality: 'chatty, shrewd',
  goal: 'turn a profit',
  stats: { maxHp: 8, might: 0, agility: 1, wits: 2, armor: 0, damage: { count: 1, sides: 3 } },
  trust: 0,
  voiceStyle: 'fast and sing-song',
  inventory: [
    { name: 'Lamp Oil', description: 'A small flask of oil.', class: 'consumable', tags: ['flammable', 'liquid'], spritePrompt: 'a small flask of lamp oil', value: 6, uses: 1 },
    { name: 'Travel Bread', description: 'Dense, filling, keeps for weeks.', class: 'consumable', tags: ['edible', 'healing'], spritePrompt: 'a round loaf of dark travel bread', heal: 3, value: 4, singleUse: true },
  ],
}

const LURKER = {
  name: 'Shadow Lurker',
  description: 'A thin, hissing shape that was waiting in the dark.',
  spritePrompt: 'a thin shadowy creature with glowing eyes',
  role: 'enemy',
  hostile: true,
  species: 'shade',
  personality: 'hungry',
  goal: 'drive intruders away',
  stats: { maxHp: 6, might: 0, agility: 0, wits: 0, armor: 0, damage: { count: 1, sides: 4 } },
  inventory: [
    { name: 'Lurker Fang', description: 'A long black tooth, cold as ice.', class: 'misc', tags: ['sharp', 'magic'], spritePrompt: 'a long curved black fang', value: 6 },
    // M22: loot to wear.
    { name: 'Shadow Hood', description: 'A ragged hood of something darker than cloth.', class: 'clothing', tags: ['cloth', 'magic'], spritePrompt: 'a ragged dark hood', agilityBonus: 1, value: 4 },
  ],
}

// ---------------------------------------------------------------- endings (M7)

function endingFor(input: string): 'victory' | 'bittersweet' | 'tragedy' | null {
  if (has(input, 'sacrifice', 'bittersweet')) return 'bittersweet'
  if (has(input, 'tragedy', 'tragic', 'despair') || input.includes('too late')) return 'tragedy'
  if (has(input, 'finish', 'victory') || input.includes('the end')) return 'victory'
  return null
}

function demoEpilogue(outcome: 'victory' | 'bittersweet' | 'tragedy', goal: string | null): string {
  const task = goal ? goal.toLowerCase().replace(/[.!?]+$/, '') : 'the last task'
  if (outcome === 'victory') return `You managed to ${task}. The people you met spoke of it for years, and the road home felt short.`
  if (outcome === 'bittersweet') return `You managed to ${task}, but not without a price you will carry. Some doors closed behind you for good.`
  return `You could not ${task} in time. What was lost stays lost, yet the ones who remain remember that someone tried.`
}

// ---------------------------------------------------------------- combat and scars (M6)

const PARLEY_INTENT = 'talk down'

/** At the act-1 caps (the engine clamps anyway): a real threat for a 20 HP player. */
const CHAMPION = {
  name: 'Pit Champion',
  description: 'A scarred brawler who fights for coin and enjoys it.',
  spritePrompt: 'a hulking scarred pit fighter with a spiked club and leather straps',
  role: 'enemy',
  hostile: true,
  species: 'human',
  personality: 'cruel, proud',
  goal: 'prove nobody can beat him',
  stats: { maxHp: 12, might: 2, agility: 1, wits: 0, armor: 1, damage: { count: 1, sides: 8 } },
  inventory: [{ name: 'Spiked Club', description: 'Heavy oak studded with nails.', class: 'weapon', tags: ['blunt', 'heavy', 'wood'], spritePrompt: 'a spiked wooden club', damage: { count: 1, sides: 8 }, value: 8 }],
}

/** Lasting changes the demo can make, each once per room (the description doubles as the key). */
const SCARS = [
  { kind: 'fire', description: 'The walls are scorched black by fire', editPrompt: 'add black scorch marks and soot over the walls and ground; keep everything else identical' },
  { kind: 'collapse', description: 'Part of the structure has collapsed into rubble', editPrompt: 'add a collapsed section with heaped rubble and broken beams; keep everything else identical' },
  { kind: 'flood', description: 'Dark water floods the ground ankle-deep', editPrompt: 'flood the ground with still dark water reflecting the scene; keep everything else identical' },
  { kind: 'vines', description: 'Thorny vines have overgrown everything', editPrompt: 'cover the surfaces with thick thorny vines; keep everything else identical' },
] as const

// ---------------------------------------------------------------- items (M5)

const SEARCH_INTENT = 'search the area carefully'

/** The first find the player has not got yet (and is not lying here). */
function searchFind(ctx: Parsed) {
  const held = new Set([...ctx.hotbar.map((h) => h.name), ...ctx.ground.map((g) => g.name)])
  // M11: things a quest still needs turn up first.
  const owed = ctx.debts.find((d) => d.kind === 'item' && !held.has(d.name))
  if (owed) return questItem(owed.name)
  return FINDS.find((f) => !held.has(f.name))
}

// ---------------------------------------------------------------- objectives (M11)

const SIDE_QUEST_TITLE = 'The Lost Satchel'
const SATCHEL = 'Lost Satchel'

function questItem(name: string) {
  return { name, description: `The ${name.toLowerCase()} you were looking for.`, class: 'misc', tags: [], spritePrompt: name.toLowerCase(), value: 2 }
}

/** Calls that make one open step true, or null if the demo cannot do it from here. */
function fulfil(ctx: Parsed, g: DemoGate): ReturnType<typeof call>[] | null {
  const here = (ref: DemoRef | null) => (ref?.id ? ctx.characters.find((c) => c.id === ref.id) : undefined)
  const giveItem = (ref: DemoRef) => {
    if (!ref.id) return [call('give_item', { newItem: questItem(ref.name) })]
    if (ctx.ground.some((i) => i.id === ref.id)) return [call('give_item', { itemId: ref.id })]
    const holder = ctx.characters.find((c) => c.carries.includes(ref.id!))
    return holder ? [call('give_item', { itemId: ref.id, fromCharacterId: holder.id })] : null
  }
  const spawn = (name: string, hostile: boolean) => [
    call('spawn_character', {
      name,
      description: hostile ? `${name}, spoiling for a fight.` : `${name}, who has been waiting for someone like you.`,
      spritePrompt: `${name.toLowerCase()}, full figure`,
      role: hostile ? 'enemy' : 'npc',
      hostile,
      species: 'human',
      personality: hostile ? 'menacing' : 'watchful',
      goal: hostile ? 'stand in your way' : 'see the task done',
      stats: { maxHp: 6, might: 0, agility: 0, wits: 0, armor: 0, damage: { count: 1, sides: 4 } },
    }),
  ]
  switch (g.type) {
    case 'has_item':
      return g.item ? giveItem(g.item) : null
    case 'reach_room': {
      if (!g.room) return null
      if (g.room.id) {
        const exit = ctx.exits.find((e) => e.target === g.room!.id)
        return exit ? [call('move', { exitId: exit.id })] : null
      }
      const exit = ctx.exits.find((e) => !e.explored && !e.locked)
      if (!exit) return null
      const name = g.room.name
      return [
        call('create_room', {
          fromExitId: exit.id,
          name,
          description: `${name}, just as the stories said.`,
          backgroundPrompt: `${name.toLowerCase()}, atmospheric, empty of people`,
          exits: [
            { id: 'onward', label: 'A way onward' },
            { id: 'side-door', label: 'A side door' },
          ],
          hotspots: demoHotspots(ctx.orientation, ['loose stone', 'faded mural']),
        }),
      ]
    }
    case 'meet_character':
      return g.character && !g.character.id ? spawn(g.character.name, false) : null
    case 'defeat_character': {
      if (!g.character) return null
      if (!g.character.id) return spawn(g.character.name, true)
      const foe = here(g.character)
      return foe ? [call('attack', { attackerId: 'player', targetId: foe.id, ...weaponArg(ctx) })] : null
    }
    case 'trust_at_least': {
      const who = here(g.character)
      if (!who) return g.character && !g.character.id ? spawn(g.character.name, false) : null
      return [call('adjust_trust', { characterId: who.id, delta: 30, reason: 'the player keeps their word' }), call('speak', { characterId: who.id, line: 'You have earned my trust.', emotion: 'warm' })]
    }
    case 'deliver_item': {
      if (!g.item || !g.character) return null
      const held = g.item.id ? ctx.hotbar.find((h) => h.id === g.item!.id) : undefined
      if (!held) return giveItem(g.item)
      const to = here(g.character)
      if (!to) return g.character.id ? null : spawn(g.character.name, false)
      return [call('take_item', { itemId: held.id, toCharacterId: to.id, reason: `handed to ${to.name}` })]
    }
  }
  return null
}

const FINDS = [
  { name: 'Rusty Hook', description: 'A bent iron hook on a short length of chain.', class: 'tool', tags: ['metal', 'sharp', 'climbing'], spritePrompt: 'a rusty iron grappling hook on a short chain', value: 4 },
  { name: 'Oily Rag', description: 'A rag soaked in lamp oil. It would burn nicely.', class: 'misc', tags: ['cloth', 'flammable'], spritePrompt: 'a crumpled oily cloth rag', value: 1 },
  { name: 'Glass Vial', description: 'An empty vial of thin glass with a cork.', class: 'misc', tags: ['fragile', 'container'], spritePrompt: 'a small empty glass vial with a cork stopper', value: 2 },
]

/** M22: wearables for the demo (and e2e): two for the head (so one can swap the other) and a ring. */
const WARDROBE = [
  { name: 'Leather Cap', description: 'A snug cap of boiled leather.', class: 'armor', tags: ['cloth'], spritePrompt: 'a snug cap of brown boiled leather', slot: 'head', armor: 1, value: 5 },
  { name: 'Felt Hat', description: 'A wide-brimmed hat that keeps the rain off and the mind clear.', class: 'clothing', tags: ['cloth'], spritePrompt: 'a wide-brimmed grey felt hat', slot: 'head', witsBonus: 1, value: 3 },
  { name: 'Copper Ring', description: 'A plain copper ring, warm to the touch.', class: 'accessory', tags: ['metal', 'shiny'], spritePrompt: 'a plain copper ring', slot: 'fingers', maxHpBonus: 2, value: 6 },
]

const BANDAGE = {
  name: 'Clean Bandage',
  description: 'A roll of clean linen. Stops the bleeding.',
  class: 'consumable',
  tags: ['cloth', 'healing'],
  spritePrompt: 'a rolled linen bandage',
  heal: 4,
  uses: 1,
  value: 3,
}

/** use_item for a hotbar item: its own tags help; force-type tags roll might, the rest wits. */
function itemUseCall(ctx: Parsed, item: Parsed['hotbar'][number], target: { kind: 'hotspot' | 'character'; id: string } | null) {
  const spot = target?.kind === 'hotspot' ? ctx.hotspots.find((h) => h.id === target.id) : undefined
  const who = target?.kind === 'character' ? ctx.characters.find((c) => c.id === target.id) : undefined
  const on = spot ? ` on the ${spot.label}` : who ? ` on ${who.name}` : ''
  const helpful = item.tags.filter((t) => t !== 'fragile' && t !== 'noisy').slice(0, 2)
  const might = item.tags.some((t) => t === 'heavy' || t === 'blunt' || t === 'metal')
  return call('use_item', {
    itemId: item.id,
    intent: `use the ${item.name.toLowerCase()}${on}`,
    stat: might ? 'might' : 'wits',
    difficulty: spot || who ? 'medium' : 'easy',
    ...(helpful.length ? { helpfulTags: helpful } : {}),
    ...(item.tags.includes('fragile') ? { hinderingTags: ['fragile'] } : {}),
    ...(who ? { targetCharacterId: who.id } : {}),
    ...(spot?.kind === 'exit' && spot.target ? { targetExitId: spot.target } : {}),
  })
}

interface DemoItem {
  name: string
  cls: string
  tags: string[]
  damage: { count: number; sides: number; bonus: number } | null
  heal: number
}

function toDemoItem(h: Parsed['hotbar'][number]): DemoItem {
  return { name: h.name, cls: h.cls, tags: h.tags, damage: h.cls === 'weapon' ? { count: 1, sides: 6, bonus: 0 } : null, heal: h.tags.includes('healing') ? 4 : 0 }
}

/** Parse the crafting prompt's two `<item>` lines (see craftUserPrompt). */
export function demoRecipeFromPrompt(prompt: string) {
  const items = [...prompt.matchAll(/<item>name: ([^;]+); class: (\w+); tags: ([^;]+?)(?:; ([^;]*?))?; description:/g)].map((m): DemoItem => {
    const nums = m[4] ?? ''
    const d = /damage (\d+)d(\d+)(?:\+(\d+))?/.exec(nums)
    return {
      name: m[1]!.trim(),
      cls: m[2]!,
      tags: m[3] === 'none' ? [] : m[3]!.split(',').map((t) => t.trim()),
      damage: d ? { count: Number(d[1]), sides: Number(d[2]), bonus: Number(d[3] ?? 0) } : null,
      heal: Number(/heals (\d+)/.exec(nums)?.[1] ?? 0),
    }
  })
  if (items.length < 2) return { combinable: false, reason: 'Nothing to combine.' }
  return demoRecipe(items[0]!, items[1]!)
}

const lastWord = (name: string) => name.trim().split(/\s+/).at(-1) ?? name

/** Deterministic, order-independent crafting result for the emulator (A+B = B+A). */
export function demoRecipe(first: DemoItem, second: DemoItem) {
  const [x, y] = [first, second].sort((p, q) => p.name.localeCompare(q.name))
  if (x!.cls === 'key' || y!.cls === 'key') return { combinable: false, reason: 'A key is too precise a thing to tinker with.' }
  if (x!.cls === 'misc' && y!.cls === 'misc') return { combinable: false, reason: 'Neither has anything the other could hold on to.' }
  const weapon = [x!, y!].find((i) => i.cls === 'weapon')
  const healer = [x!, y!].find((i) => i.heal > 0)
  const main = weapon ?? y!
  const other = main === x ? y! : x!
  const name = `${lastWord(other.name)}-bound ${lastWord(main.name)}`
  const cls = weapon ? 'weapon' : healer ? 'consumable' : 'tool'
  const d = weapon?.damage ?? { count: 1, sides: 6, bonus: 0 }
  return {
    combinable: true,
    reason: `The ${other.name.toLowerCase()} is lashed onto the ${main.name.toLowerCase()}.`,
    result: {
      name,
      description: `${x!.name} and ${y!.name}, lashed together into something new.`,
      class: cls,
      tags: [...new Set([...x!.tags, ...y!.tags])].slice(0, 8),
      spritePrompt: `${name.toLowerCase()}, made from ${x!.name.toLowerCase()} and ${y!.name.toLowerCase()}`,
      value: 10,
      ...(cls === 'weapon' ? { damage: { ...d, bonus: d.bonus + 1 }, attackBonus: 1 } : {}),
      ...(cls === 'consumable' ? { heal: (healer?.heal ?? 2) + 2, uses: 1 } : {}),
    },
  }
}

// ---------------------------------------------------------------- narrate

export function demoNarration(text: string): string {
  if (text.includes('THIS IS THE FINAL TURN')) return demoEpilogueNarration(text)
  const happened = (text.split(HAPPENED_HEADER)[1] ?? '').split('\n\n')[0] ?? ''
  // Story words only, like the real narrator is told (M10): no rolls, damage or health numbers.
  const lines = inFictionAll([...happened.matchAll(/^- (.+)$/gm)].map((m) => m[1]!).filter((l) => l !== 'Nothing changed.'))
  const refused = [...((text.split('Attempts the rules refused (describe in-story):')[1] ?? '').matchAll(/^- (.+)$/gm))].map((m) => `It doesn't work: ${m[1]}.`)
  const all = [...lines, ...refused]
  return all.length ? all.join(' ') : 'You take a moment. The world waits, quiet and watchful.'
}

/** The last turn (M7): the resolved moment, the storyteller's ending and the people met. */
function demoEpilogueNarration(text: string): string {
  const happened = (text.split(HAPPENED_HEADER)[1] ?? '').split('\n\n')[0] ?? ''
  const moment = inFictionAll(
    [...happened.matchAll(/^- (.+)$/gm)].map((m) => m[1]!).filter((l) => !/^Tension |^The adventure ends|^Nothing changed/.test(l)),
  ).slice(0, 3)
  const ending = /^The storyteller's ending: (.+)$/m.exec(text)?.[1] ?? ''
  const met = /^People met along the way: (.+)\.$/m.exec(text)?.[1]
  const people = met ? `Later you think of ${met.replace(/ \(defeated\)/g, '')}, and of the roads between.` : 'The roads you walked are quiet now.'
  return [...moment, ending, people, 'The lanterns of memory burn low, and the story closes.'].filter(Boolean).join(' ')
}
