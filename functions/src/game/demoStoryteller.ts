import type { Orientation, Preset } from '@adventure/shared'
import { MockGemini, type MockTextReply, type Message, type TextRequest } from '../gemini'
import { TAGS, boundMemory } from './pipeline'
import { PRESET_STYLES } from './prompts'

/**
 * A deterministic stand-in storyteller for local play in the Functions emulator (where
 * MockGemini replaces the real API). It reads the context text built by context.ts, picks a
 * tool call from simple keywords in the player's input, chains a second call where the
 * engine returns a new id (create_room → move, spawn_character → speak/attack), and narrates
 * by joining the resolved event summaries. Not used in production; tests may use it too.
 *
 * Keywords: a direction / exit id (go), attack|fight|hit, talk|hello|ask (every friendly character
 * answers), trade|shop (spawns a merchant; "buy" buys), thank|please (trust up), insult|fool (trust
 * down), take|grab|pick, search|look, use <item>, rest, burn|smash (scar the room), onward
 * (advance act), finish (end). Replies, hotspot taps and Examine (M4) are answered first; memory
 * summaries are deterministic (demoMemory).
 */
export function demoTextHandler(req: TextRequest): MockTextReply {
  if (req.tag === TAGS.setup) {
    const system = req.system ?? ''
    return MockGemini.textReply(JSON.stringify(demoSetup(presetFromSystem(system), /screen is PORTRAIT/.test(system) ? 'portrait' : 'landscape')))
  }
  if (req.tag === TAGS.narrate) return MockGemini.textReply(demoNarration(firstUserText(req.messages)))
  if (req.tag === TAGS.orchestrate) return demoOrchestrate(req.messages)
  if (req.tag === TAGS.memory) return MockGemini.textReply(demoMemory(firstUserText(req.messages)))
  return MockGemini.textReply('[demo] ok')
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

/** Demo hotspot rects, placed for the orientation the player is using (portrait: upper band only). */
function demoHotspots(orientation: Orientation, names: [string, string]) {
  const p = orientation === 'portrait'
  return [
    { id: slug(names[0]), label: names[0], kind: 'feature' as const, x: p ? 0.06 : 0.04, y: p ? 0.14 : 0.3, w: p ? 0.24 : 0.14, h: p ? 0.12 : 0.22 },
    { id: slug(names[1]), label: names[1], kind: 'feature' as const, x: p ? 0.62 : 0.8, y: p ? 0.12 : 0.25, w: p ? 0.3 : 0.15, h: p ? 0.14 : 0.25 },
  ]
}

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
    opening: `You stand at ${d.room[0]}. ${d.room[1]} Something here needs doing: ${d.acts[0].toLowerCase()}.`,
  }
}

// ---------------------------------------------------------------- orchestrate

interface Parsed {
  input: string
  orientation: Orientation
  exits: { id: string; explored: boolean }[]
  characters: { id: string; name: string; hostile: boolean; role: string; remembers: string | null; carries: string[] }[]
  hotspots: { id: string; label: string; kind: string; target: string | null }[]
  /** Where the input came from (reply / examine / hotspot), from the "## Player input" section. */
  via: { kind: 'reply' | 'examine' | 'hotspot'; id: string } | null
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
  const hotbar = [...section(text, 'Player').matchAll(/^- slot \d+: (item-\S+) "([^"]+)" — (\w+)/gm)].map((m) => ({ id: m[1]!, name: m[2]!, cls: m[3]! }))
  const known = section(text, 'Known places')
  return {
    input,
    orientation: /screen is PORTRAIT/.test(text) ? 'portrait' : 'landscape',
    exits,
    characters,
    hotspots,
    via,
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

function firstRound(ctx: Parsed) {
  const input = ctx.input.toLowerCase()
  const words = input.split(/[^a-z0-9-]+/).filter(Boolean)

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
        hotspots: demoHotspots(ctx.orientation, ctx.roomCount % 2 === 0 ? ['loose stone', 'faded mural'] : ['cracked statue', 'iron grate']),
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

  const friendly = ctx.characters.filter((c) => !c.hostile)
  if (has(input, 'trade', 'buy', 'shop', 'merchant', 'sell')) {
    const merchant = friendly.find((c) => c.role === 'merchant')
    if (merchant && merchant.carries[0] && has(input, 'buy')) return [call('give_item', { itemId: merchant.carries[0], fromCharacterId: merchant.id, price: 6 })]
    if (merchant) return [call('speak', { characterId: merchant.id, line: MERCHANT_PITCH, emotion: 'eager' })]
    return [
      call('spawn_character', {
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
        inventory: [{ name: 'Lamp Oil', description: 'A small flask of oil.', class: 'consumable', tags: ['flammable', 'liquid'], spritePrompt: 'a small flask of lamp oil', value: 6, uses: 1 }],
      }),
    ]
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
