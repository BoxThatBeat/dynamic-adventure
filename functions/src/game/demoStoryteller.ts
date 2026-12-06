import type { Preset } from '@adventure/shared'
import { MockGemini, type MockTextReply, type Message, type TextRequest } from '../gemini'
import { TAGS } from './pipeline'
import { PRESET_STYLES } from './prompts'

/**
 * A deterministic stand-in storyteller for local play in the Functions emulator (where
 * MockGemini replaces the real API). It reads the context text built by context.ts, picks a
 * tool call from simple keywords in the player's input, chains a second call where the
 * engine returns a new id (create_room → move, spawn_character → speak/attack), and narrates
 * by joining the resolved event summaries. Not used in production; tests may use it too.
 *
 * Keywords: a direction / exit id (go), attack|fight|hit, talk|hello|ask, take|grab|pick,
 * search|look, use <item>, rest, burn|smash (scar the room), onward (advance act), finish (end).
 */
export function demoTextHandler(req: TextRequest): MockTextReply {
  if (req.tag === TAGS.setup) return MockGemini.textReply(JSON.stringify(demoSetup(presetFromSystem(req.system ?? ''))))
  if (req.tag === TAGS.narrate) return MockGemini.textReply(demoNarration(firstUserText(req.messages)))
  if (req.tag === TAGS.orchestrate) return demoOrchestrate(req.messages)
  return MockGemini.textReply('[demo] ok')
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

export function demoSetup(preset: Preset) {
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
      hotspots: [{ id: 'north-path', label: 'North path', kind: 'exit', targetId: 'north', x: 0.4, y: 0.2, w: 0.2, h: 0.4 }],
      groundItems: [{ name: 'Coil of Rope', description: 'Sturdy and long.', class: 'tool', tags: ['rope', 'climbing'], spritePrompt: 'a coil of rope' }],
    },
    startingItems: [
      { name: d.weapon, description: 'Better than bare hands.', class: 'weapon', tags: ['blunt', 'metal'], spritePrompt: d.weapon, damage: { count: 1, sides: 6 }, attackBonus: 1 },
      { name: d.light, description: 'A small light.', class: 'tool', tags: ['light_source'], spritePrompt: d.light },
      { name: 'Bitter Tonic', description: 'Tastes awful, works well.', class: 'consumable', tags: ['drinkable', 'healing'], spritePrompt: 'a small tonic bottle', heal: 5, uses: 2 },
    ],
    opening: `You stand at ${d.room[0]}. ${d.room[1]} Something here needs doing: ${d.acts[0].toLowerCase()}.`,
  }
}

// ---------------------------------------------------------------- orchestrate

interface Parsed {
  input: string
  exits: { id: string; explored: boolean }[]
  characters: { id: string; name: string; hostile: boolean }[]
  hotbar: { id: string; name: string; cls: string }[]
  ground: { id: string; name: string }[]
  roomCount: number
  canAdvance: boolean
  canEnd: boolean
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
  const exits = [...room.matchAll(/^- exit "([^"]+)": .* → (\S+)/gm)].map((m) => ({ id: m[1]!, explored: m[2] !== 'unexplored' }))
  const groundBlock = room.split('On the ground:')[1]?.split(/\n(?!- )/)[0] ?? ''
  const ground = [...groundBlock.matchAll(/^- (item-\S+) "([^"]+)"/gm)].map((m) => ({ id: m[1]!, name: m[2]! }))
  const characters = [...section(text, 'Characters here').matchAll(/^- (char-\S+) "([^"]+)": ([^\n]*)/gm)].map((m) => ({
    id: m[1]!,
    name: m[2]!,
    hostile: m[3]!.includes('HOSTILE'),
  }))
  const hotbar = [...section(text, 'Player').matchAll(/^- slot \d+: (item-\S+) "([^"]+)" — (\w+)/gm)].map((m) => ({ id: m[1]!, name: m[2]!, cls: m[3]! }))
  const known = section(text, 'Known places')
  return {
    input,
    exits,
    characters,
    hotbar,
    ground,
    roomCount: 1 + (known.match(/room-/g)?.length ?? 0),
    canAdvance: text.includes('advance_act: allowed'),
    canEnd: text.includes('end_adventure: allowed'),
  }
}

const ROOM_NAMES = ['Mossy Passage', 'Collapsed Hall', 'Quiet Courtyard', 'Narrow Stair', 'Flooded Cellar', 'Old Workshop', 'Watchtower', 'Hidden Garden']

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
    if (c.name === 'create_room') out.push(call('move', { exitId: String(c.args.fromExitId) }))
    if (c.name === 'spawn_character' && res.characterId) {
      if (c.args.hostile) out.push(call('attack', { attackerId: 'player', targetId: res.characterId, ...weaponArg(ctx) }))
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

function firstRound(ctx: Parsed) {
  const input = ctx.input.toLowerCase()
  const words = input.split(/[^a-z0-9-]+/).filter(Boolean)

  if (has(input, 'finish', 'the end') && ctx.canEnd) return [call('end_adventure', { outcome: 'victory', summary: 'The hero prevails.' })]
  if (has(input, 'onward') && ctx.canAdvance) return [call('advance_act', { reason: 'the player pushes the story onward' })]

  const named = ctx.exits.find((e) => words.includes(e.id) || words.some((w) => w.length > 3 && e.id.includes(w)))
  const exit = named ?? (has(input, 'back', 'return', 'leave') ? ctx.exits.find((e) => e.explored) : undefined)
  if (exit && (has(input, 'go', 'walk', 'head', 'enter', 'run', 'climb', 'move', 'open') || words.length <= 2)) {
    if (exit.explored) return [call('move', { exitId: exit.id })]
    const name = ROOM_NAMES[(ctx.roomCount - 1) % ROOM_NAMES.length]!
    return [
      call('create_room', {
        fromExitId: exit.id,
        name: ctx.roomCount > ROOM_NAMES.length ? `${name} ${ctx.roomCount}` : name,
        description: `A ${name.toLowerCase()} that smells of dust and old secrets.`,
        backgroundPrompt: `${name.toLowerCase()}, atmospheric, empty of people`,
        exits: [
          { id: 'onward', label: 'A way onward' },
          { id: 'side-door', label: 'A side door' },
        ],
        groundItems: ctx.roomCount % 2 === 0 ? [{ name: 'Strange Coin', description: 'Warm to the touch.', class: 'misc', tags: ['metal', 'valuable'], spritePrompt: 'an old coin', value: 5 }] : [],
      }),
    ]
  }

  if (has(input, 'attack', 'fight', 'hit', 'strike', 'stab', 'shoot', 'punch', 'kill')) {
    const target = ctx.characters.find((c) => c.hostile) ?? ctx.characters[0]
    if (target) return [call('attack', { attackerId: 'player', targetId: target.id, ...weaponArg(ctx) })]
    return [
      call('spawn_character', {
        name: 'Shadow Lurker',
        description: 'A thin, hissing shape that was waiting in the dark.',
        spritePrompt: 'a thin shadowy creature with glowing eyes',
        role: 'enemy',
        hostile: true,
        species: 'shade',
        personality: 'hungry',
        goal: 'drive intruders away',
        stats: { maxHp: 6, might: 0, agility: 0, wits: 0, armor: 0, damage: { count: 1, sides: 4 } },
      }),
    ]
  }

  if (has(input, 'talk', 'speak', 'hello', 'greet', 'ask', 'chat', 'hi')) {
    const who = ctx.characters.find((c) => !c.hostile)
    if (who) {
      return [
        call('speak', { characterId: who.id, line: greeting(ctx.input) }),
        call('adjust_trust', { characterId: who.id, delta: 5, reason: 'a friendly chat' }),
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

  if (has(input, 'use', 'drink', 'light', 'swing')) {
    const item = ctx.hotbar.find((h) => words.some((w) => w.length > 2 && h.name.toLowerCase().includes(w)))
    if (item) return [call('use_item', { itemId: item.id, intent: ctx.input.slice(0, 200), stat: 'wits', difficulty: 'medium' })]
  }

  if (has(input, 'rest', 'sleep')) return [call('heal', { targetId: 'player', amount: 3, source: 'a short rest' })]
  if (has(input, 'burn', 'smash', 'break')) {
    return [call('scar_room', { description: 'Something here is now broken and scorched.', editPrompt: 'add scorch marks and broken debris; keep everything else identical' })]
  }
  if (has(input, 'search', 'look', 'examine', 'inspect', 'investigate', 'listen')) {
    return [call('skill_check', { intent: 'search the area carefully', stat: 'wits', difficulty: 'medium' })]
  }
  return []
}

// ---------------------------------------------------------------- narrate

export function demoNarration(text: string): string {
  const happened = (text.split('What actually happened (in order):')[1] ?? '').split('\n\n')[0] ?? ''
  const lines = [...happened.matchAll(/^- (.+)$/gm)].map((m) => m[1]!).filter((l) => l !== 'Nothing changed.' && !/^Tension /.test(l))
  const refused = [...((text.split('Attempts the rules refused (describe in-story):')[1] ?? '').matchAll(/^- (.+)$/gm))].map((m) => `It doesn't work: ${m[1]}.`)
  const all = [...lines, ...refused]
  return all.length ? all.join(' ') : 'You take a moment. The world waits, quiet and watchful.'
}
