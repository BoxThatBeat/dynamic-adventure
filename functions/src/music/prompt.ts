import { createHash } from 'node:crypto'
import { storagePaths, trustTier, type Character, type Preset } from '@adventure/shared'
import { MUSIC_PIPELINE_VERSION } from '../config/limits'
import { MODELS } from '../config/models'
import { PRESET_STYLES } from '../game/prompts'
import { sha256 } from '../gemini/media'
import { normalisePrompt } from '../images/hash'

/**
 * Theme prompts are built by code from the character, never written by the storyteller.
 *
 * M14 (playtest: "it just sounds like generic sci-fi music, with little difference between
 * characters"): a theme is now a ~3-second sting built AROUND THE CHARACTER. Their personality,
 * description, role, hostility and attitude toward the player choose a *feel* (menacing, sly,
 * melancholy, noble, playful, warm, mystical, nervous, gruff, regal, cold, eccentric), and a hash
 * of the character then picks, within that feel, a lead instrument, a tempo, a tonality and the
 * shape of the phrase from a wide palette. The same character always gets the same choice (so the
 * theme is cacheable); two characters of one adventure get clearly different ones. The preset only
 * adds one subtle colour line.
 *
 * The character's name is never written into the prompt (names can collide with real artists,
 * which Lyria's filters block); it only seeds the hash.
 */

type ThemeSubject = Pick<Character, 'name' | 'description' | 'role' | 'hostile' | 'trust' | 'attributes'>

/** Model-written text → one tidy line without anything that looks like markup, capped. */
function clean(text: string, max: number): string {
  return text
    .replace(/[<>{}[\]`"“”]/g, ' ')
    .replace(/\b(vocals?|sing(?:s|ing|er)?|lyrics?|song|rap(?:s|ping)?)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
    .replace(/[\s,;:.]+$/u, '')
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Take the character's own name out of model-written text (descriptions often start with it). */
export function withoutName(text: string, name: string): string {
  let out = text
  const full = name.trim()
  if (full) out = out.replace(new RegExp(escapeRe(full), 'g'), 'this character')
  for (const word of full.match(/[\p{L}'’-]{3,}/gu) ?? []) {
    if (/^\p{Lu}/u.test(word)) out = out.replace(new RegExp(`(?<![\\p{L}])${escapeRe(word)}(?![\\p{L}])`, 'gu'), 'this character')
  }
  return out.replace(/(this character)(\s+this character)+/g, '$1')
}

// ---------------------------------------------------------------- the palette

export const FEEL_IDS = ['menacing', 'sly', 'melancholy', 'noble', 'playful', 'warm', 'mystical', 'nervous', 'gruff', 'regal', 'cold', 'eccentric'] as const
export type FeelId = (typeof FEEL_IDS)[number]

interface Feel {
  /** Word stems (or whole words, ending in `$`) that point to this feel in the character's words. */
  cues: string[]
  mood: string
  /** BPM range (inclusive). */
  tempo: [number, number]
  tonalities: string[]
  /** Lead instruments; ones naming a synth are only used in the sci-fi setting. */
  leads: string[]
  /** The shape of the three-second phrase. */
  shapes: string[]
}

export const FEELS: Record<FeelId, Feel> = {
  menacing: {
    cues: ['cruel', 'menac', 'tyrant', 'ruthless', 'brutal', 'vicious', 'evil', 'dark lord', 'warlord', 'murder', 'bloodthirst', 'dread', 'monstr', 'conquer', 'domin', 'threat'],
    mood: 'menacing and heavy',
    tempo: [56, 76],
    tonalities: ['Phrygian minor', 'harmonic minor', 'a dark diminished colour', 'Locrian'],
    leads: ['low brass (tuba and bass trombone)', 'a growling solo cello', 'pipe organ pedal tones', 'low taiko drums with contrabassoon', 'a distorted low synth bass'],
    shapes: [
      'a slow descending three-note figure that lands on a dissonant low chord',
      'two heavy stomping notes followed by a rising tritone that hangs in the air',
      'a crawling chromatic climb that ends on one brutal accent',
    ],
  },
  sly: {
    cues: ['sly', 'cunning', 'schem', 'shrewd', 'crafty', 'sneak', 'smug', 'greed', 'manipul', 'deceit', 'liar', 'lying', 'haggl', 'smooth', 'slippery', 'thief', 'trick', 'swindl', 'secret'],
    mood: 'sly and sneaky',
    tempo: [96, 118],
    tonalities: ['chromatic minor', 'Dorian', 'a minor key with a sly flattened fifth'],
    leads: ['pizzicato strings', 'a bass clarinet', 'a muted trumpet', 'a harpsichord', 'a tiptoeing marimba', 'a plucked synth with a filter sweep'],
    shapes: [
      'a tiptoeing staccato line with a chromatic slide and a wink of a high note at the end',
      'a slinking walking-bass figure that stops on a raised eyebrow of a chord',
      'a quick sidelong run down and back up, ending on a sly unresolved note',
    ],
  },
  melancholy: {
    cues: ['sad$', 'grief', 'griev', 'lonely', 'alone', 'mourn', 'weary', 'tired', 'regret', 'melanchol', 'sorrow', 'widow', 'lost$', 'broken', 'haunted', 'tragic', 'wistful', 'old soldier', 'exile'],
    mood: 'melancholy and wistful',
    tempo: [54, 72],
    tonalities: ['natural minor', 'Aeolian', 'a bittersweet minor with a major sixth'],
    leads: ['a solo cello', 'an oboe', 'a duduk', 'an erhu', 'a felt piano', 'a lonely synth pad with slow vibrato'],
    shapes: [
      'a sighing falling phrase that ends unresolved',
      'a slow rising question answered by a softer falling sigh',
      'one long held note that bends down and fades',
    ],
  },
  noble: {
    cues: ['brave', 'noble', 'honour', 'honor', 'loyal', 'valiant', 'knight', 'protect', 'heroic', 'courage', 'captain', 'guard', 'righteous', 'duty', 'paladin', 'defend', 'soldier'],
    mood: 'noble and courageous',
    tempo: [92, 112],
    tonalities: ['bright major', 'Mixolydian', 'major with a proud raised fourth'],
    leads: ['a French horn', 'a trumpet fanfare', 'bold unison strings', 'brass over a snare roll', 'a soaring synth brass'],
    shapes: [
      'a rising fourth-and-fifth fanfare that resolves firmly',
      'a confident three-note call and a bright answering chord',
      'a marching dotted rhythm that climbs to a strong final note',
    ],
  },
  playful: {
    cues: ['cheer', 'jolly', 'playful', 'merry', 'joke', 'jok', 'laugh', 'mischiev', 'cheeky', 'prank', 'bubbly', 'chatty', 'excit', 'happy', 'giggl', 'carefree', 'lively', 'boister'],
    mood: 'playful and bouncy',
    tempo: [120, 144],
    tonalities: ['major pentatonic', 'Lydian', 'sunny major'],
    leads: ['a glockenspiel', 'a tin whistle', 'a ukulele', 'a xylophone', 'a banjo', 'an accordion', 'a chirpy square-wave synth'],
    shapes: [
      'a bouncy skipping motif with a cheeky grace note',
      'a quick up-and-down hop that ends on a playful high ping',
      'a giggling repeated note that tumbles into a happy chord',
    ],
  },
  warm: {
    cues: ['kind', 'gentle', 'warm', 'caring', 'motherly', 'fatherly', 'soft$', 'patient', 'generous', 'healer', 'heal$', 'tender', 'friendly', 'hospitable', 'innkeep', 'shy$', 'sweet', 'calm$'],
    mood: 'warm and tender',
    tempo: [68, 88],
    tonalities: ['major with soft added sixths', 'Ionian', 'gentle major pentatonic'],
    leads: ['a nylon-string guitar', 'a harp', 'a wooden flute', 'a celesta', 'a soft accordion', 'a Rhodes electric piano'],
    shapes: [
      'a lullaby-like rocking phrase that settles on a soft major chord',
      'a gentle rising arc that comes home warmly',
      'a hummed-sounding melody of three notes that resolves like a smile',
    ],
  },
  mystical: {
    cues: ['mystic', 'wise', 'ancient', 'seer', 'oracle', 'magic', 'wizard', 'witch', 'sorcer', 'strange', 'cryptic', 'dream', 'spirit', 'prophe', 'riddl', 'enigm', 'arcane', 'ghost', 'fae$', 'elder', 'monk', 'priest'],
    mood: 'mysterious and otherworldly',
    tempo: [58, 80],
    tonalities: ['whole-tone', 'Lydian', 'double harmonic', 'Hirajoshi'],
    leads: ['a celesta with bowed vibraphone', 'a glass harmonica', 'a theremin', 'a koto', 'singing bowls with harp', 'shimmering synth bells'],
    shapes: [
      'a floating arpeggio that rises and hangs unresolved',
      'three bell-like notes that echo and dissolve',
      'a slow turn around one note, like a riddle, ending on a question',
    ],
  },
  nervous: {
    cues: ['nervous', 'anxious', 'twitch', 'jumpy', 'paranoi', 'frighten', 'scared', 'timid', 'skittish', 'coward', 'fidget', 'hurried', 'jitter', 'stammer', 'worried', 'panic', 'fearful'],
    mood: 'nervous and jittery',
    tempo: [128, 160],
    tonalities: ['chromatic', 'diminished', 'a twitchy minor'],
    leads: ['a trilling clarinet', 'tremolo violins', 'a rapid marimba', 'a plucked mandolin', 'a stuttering synth arpeggio'],
    shapes: [
      'a jittery fast trill that stumbles and stops short',
      'a nervous run of repeated notes that trips over itself',
      'a scurrying figure up and down that ends on a startled stab',
    ],
  },
  gruff: {
    cues: ['gruff', 'grump', 'rough', 'stern', 'blunt', 'surly', 'tough', 'brawl', 'stubborn', 'smith', 'miner', 'sailor', 'rugged', 'grizzled', 'scarred', 'hard-bitten', 'mercenar', 'bouncer', 'dwarf', 'orc$'],
    mood: 'gruff and earthy',
    tempo: [78, 100],
    tonalities: ['Dorian', 'the blues scale', 'Mixolydian with a flat seventh'],
    leads: ['a low bowed double bass', 'a baritone saxophone', 'a bassoon', 'a harmonica', 'a stomping fiddle', 'a slide guitar', 'a gritty synth bass'],
    shapes: [
      'a gruff low growl of a phrase with a heavy accent on the last note',
      'a stubborn two-note grunt repeated, then a blunt final thud',
      'a swaggering low riff that ends with a shrug',
    ],
  },
  regal: {
    cues: ['proud', 'regal', 'arrogant', 'haughty', 'royal', 'queen', 'king$', 'prince', 'lord$', 'lady$', 'aristocrat', 'elegant', 'vain', 'refined', 'noblewoman', 'nobleman', 'duke', 'countess', 'baron', 'imperious'],
    mood: 'proud and stately',
    tempo: [72, 96],
    tonalities: ['major with a minor turn', 'Lydian', 'stately baroque major'],
    leads: ['a harpsichord', 'a string quartet', 'a pipe organ', 'trumpets with timpani', 'a baroque recorder', 'a glassy synth harpsichord'],
    shapes: [
      'a stately dotted-rhythm flourish ending in a grand chord',
      'an ornamented turn followed by a slow, self-satisfied cadence',
      'a sweeping courtly gesture that ends with a curtsey of a chord',
    ],
  },
  cold: {
    cues: ['cold', 'calculat', 'clinical', 'precise', 'emotionless', 'machine', 'robot', 'android', 'drone', 'logic', 'detached', 'icy', 'efficient', 'corporate', 'bureaucr', 'unfeeling', 'synthetic', 'cyborg', 'artificial'],
    mood: 'cold and calculating',
    tempo: [100, 120],
    tonalities: ['minor over a sterile drone', 'whole-tone', 'a cold suspended fourth'],
    leads: ['a prepared piano', 'a music box', 'glassy bowed metal', 'a ticking celesta', 'an FM bell synth', 'a pure sine-wave synth pulse'],
    shapes: [
      'a precise ticking pattern of repeated notes that ends on a cold interval',
      'an exact mechanical arpeggio that stops dead',
      'three clipped notes, a silence, then one icy high note',
    ],
  },
  eccentric: {
    cues: ['eccentric', 'odd$', 'mad$', 'quirky', 'wild$', 'inventor', 'tinker', 'bizarre', 'erratic', 'zany', 'curious', 'scatter', 'peculiar', 'absent-minded', 'alchemist', 'gadget', 'tinkerer', 'whimsic', 'collector'],
    mood: 'eccentric and whimsical',
    tempo: [104, 132],
    tonalities: ['Lydian', 'whole-tone', 'major with sudden chromatic shifts'],
    leads: ['a bassoon and piccolo duet', 'a toy piano', 'a musical saw', 'a calliope organ', 'a honky-tonk piano', 'a jaw harp', 'a wobbly synth lead'],
    shapes: [
      'a lopsided waltz-time hiccup of a phrase with an unexpected key change',
      'a zig-zag melody that leaps in odd places and lands somewhere surprising',
      'a clockwork-like tune that winds up, wobbles and pops',
    ],
  },
}

/**
 * Cues are word stems matched at the start of a word ("scheming" for "schem"); a cue ending in `$`
 * is a whole word ("mad" in "mad inventor", not in "made").
 */
const CUE_RES = Object.fromEntries(
  FEEL_IDS.map((f) => [f, FEELS[f].cues.map((cue) => (cue.endsWith('$') ? new RegExp(`(?:^|[^a-z])${escapeRe(cue.slice(0, -1))}(?![a-z])`) : new RegExp(`(?:^|[^a-z])${escapeRe(cue)}`)))]),
) as Record<FeelId, RegExp[]>

/** Soft accompaniment under the lead (picked per character too). */
const BEDS = ['a sparse low drone', 'soft hand percussion', 'a single held string chord', 'a light plucked bass', 'an airy pad', 'a brushed snare', 'a quiet piano chord', 'nothing but a little room reverb']

/** Feel weights from role and hostility (personality cues weigh more; see scoreFeels). */
const ROLE_FEELS: Record<Character['role'], Partial<Record<FeelId, number>>> = {
  boss: { menacing: 4, regal: 1, cold: 1 },
  enemy: { menacing: 1, sly: 1, gruff: 1 },
  merchant: { sly: 1, playful: 1, eccentric: 1 },
  ally: { noble: 2, warm: 1 },
  npc: {},
}

/** Feels a character with no cues at all is spread over (by hash), per role. */
const FALLBACK_FEELS: Record<Character['role'], FeelId[]> = {
  boss: ['menacing', 'regal', 'cold'],
  enemy: ['menacing', 'sly', 'gruff', 'cold'],
  merchant: ['sly', 'playful', 'eccentric', 'gruff', 'warm'],
  ally: ['noble', 'warm', 'playful', 'gruff'],
  npc: ['warm', 'mystical', 'playful', 'gruff', 'melancholy', 'eccentric', 'nervous', 'sly'],
}

type Stance = 'hostile' | 'wary' | 'neutral' | 'warm'

function stanceOf(c: ThemeSubject): Stance {
  if (c.hostile) return 'hostile'
  const tier = trustTier(c.trust)
  if (tier === 'hostile' || tier === 'distrustful') return 'wary'
  if (tier === 'friendly' || tier === 'devoted') return 'warm'
  return 'neutral'
}

const STANCE_WORDS: Record<Stance, string> = {
  hostile: 'hostile: let the phrase end on an unresolved, threatening note',
  wary: 'guarded and distrustful: let it end on a questioning, unresolved note',
  neutral: 'watchful, undecided: let it end on an open chord',
  warm: 'friendly: let it resolve warmly',
}

const STANCE_FEELS: Record<Stance, Partial<Record<FeelId, number>>> = {
  hostile: { menacing: 2, cold: 1, sly: 1 },
  wary: { sly: 1, cold: 1, nervous: 1 },
  neutral: {},
  warm: { warm: 1, playful: 1, noble: 1 },
}

// ---------------------------------------------------------------- the choice

/** Bytes of a stable hash of who the character is (name included: only a seed, never written). */
function seedOf(c: ThemeSubject): Buffer {
  const id = [c.name, c.description, c.attributes.personality, c.attributes.species, c.role].map((s) => s.trim().toLowerCase()).join('|')
  return createHash('sha256').update(id).digest()
}

const pick = <T,>(list: readonly T[], seed: Buffer, byte: number): T => list[seed.readUInt16BE(byte % 30) % list.length]!

/** Score each feel from the character's own words, role, hostility and attitude. */
export function scoreFeels(c: ThemeSubject): Record<FeelId, number> {
  const personality = c.attributes.personality.toLowerCase()
  const rest = [c.description, c.attributes.goal, c.attributes.species].join(' ').toLowerCase()
  const scores = Object.fromEntries(FEEL_IDS.map((f) => [f, 0])) as Record<FeelId, number>
  for (const f of FEEL_IDS) {
    for (const re of CUE_RES[f]) {
      if (re.test(personality)) scores[f] += 3
      if (re.test(rest)) scores[f] += 1
    }
  }
  for (const [f, w] of Object.entries(ROLE_FEELS[c.role])) scores[f as FeelId] += w
  for (const [f, w] of Object.entries(STANCE_FEELS[stanceOf(c)])) scores[f as FeelId] += w
  return scores
}

export interface ThemeChoice {
  feel: FeelId
  /** Second feel, as a hint, when the character's words point there too. */
  hint: FeelId | null
  lead: string
  bed: string
  bpm: number
  tonality: string
  shape: string
  stance: Stance
}

/**
 * The deterministic musical choice for one character in one setting (M14): the feel from who
 * they are, then lead instrument, accompaniment, tempo, tonality and phrase shape from the feel's
 * palette by hash.
 */
export function themeChoice(c: ThemeSubject, preset: Preset): ThemeChoice {
  const seed = seedOf(c)
  const scores = scoreFeels(c)
  const cueTotal = FEEL_IDS.reduce((sum, f) => sum + scores[f], 0)
  // Highest score wins; ties (and characters with no cues) are broken by the hash, so two
  // similar characters still differ.
  const ranked = [...FEEL_IDS].sort((a, b) => scores[b] - scores[a] || seed[FEEL_IDS.indexOf(a)]! - seed[FEEL_IDS.indexOf(b)]!)
  const feel: FeelId = cueTotal > 0 ? ranked[0]! : pick(FALLBACK_FEELS[c.role], seed, 0)
  const second = ranked.find((f) => f !== feel) ?? null
  const hint = second && scores[second] >= 2 ? second : null
  const f = FEELS[feel]
  // Synth leads only in the sci-fi setting (elsewhere they would break the world's sound).
  const leads = preset === 'scifi' ? f.leads : f.leads.filter((l) => !/synth/i.test(l))
  return {
    feel,
    hint,
    lead: pick(leads, seed, 2),
    bed: pick(BEDS, seed, 4),
    bpm: f.tempo[0] + (seed.readUInt16BE(6) % (f.tempo[1] - f.tempo[0] + 1)),
    tonality: pick(f.tonalities, seed, 8),
    shape: pick(f.shapes, seed, 10),
    stance: stanceOf(c),
  }
}

const ROLE_WORDS: Record<Character['role'], string> = {
  npc: 'a character the hero meets',
  merchant: 'a travelling merchant',
  enemy: 'a named adversary',
  ally: 'a companion of the hero',
  boss: 'the main villain',
}

export interface ThemePrompt {
  prompt: string
  /** The preset's (light) music colour line (also part of the cache key). */
  style: string
}

export function buildThemePrompt(c: ThemeSubject, preset: Preset): ThemePrompt {
  const style = PRESET_STYLES[preset].musicStyle
  const ch = themeChoice(c, preset)
  const who = [
    clean(withoutName(c.description, c.name), 200),
    c.attributes.species && `Species: ${clean(c.attributes.species, 40)}`,
    c.attributes.personality && `Personality: ${clean(withoutName(c.attributes.personality, c.name), 120)}`,
  ]
    .filter(Boolean)
    .join('. ')
  const prompt = [
    'Instrumental only, no vocals, no singing, no lyrics.',
    `A very short musical sting: a three-second signature phrase for ${ROLE_WORDS[c.role]} in a story-driven video game, played immediately at the very start with no intro and no silence before it.`,
    who ? `The character: ${who}.` : '',
    `Feel: ${FEELS[ch.feel].mood}${ch.hint ? `, with a hint of ${FEELS[ch.hint].mood.split(' and ')[0]}` : ''}. Toward the hero they are ${STANCE_WORDS[ch.stance]}.`,
    `Lead instrument: ${ch.lead}, over ${ch.bed}. Tempo: about ${ch.bpm} BPM. Tonality: ${ch.tonality}.`,
    `Shape of the phrase: ${ch.shape}.`,
    `Setting colour, kept subtle: ${style}.`,
    'The phrase must be distinctive and recognisable on its own, clear and not too loud.',
  ]
    .filter(Boolean)
    .join(' ')
  return { prompt, style }
}

/**
 * Theme id = `adventures/{adventureId}/themes/{id}` doc id and Storage file name: hash of (pipeline
 * version, model, normalised prompt, normalised preset style). Identical characters within one
 * adventure share one theme (M17: nothing is shared between adventures). The version (2 since M14) keeps every old 30-second loop out.
 */
export function themeIdFor(t: ThemePrompt, model: string = MODELS.music, version = MUSIC_PIPELINE_VERSION): string {
  return sha256('theme', JSON.stringify([version, model, normalisePrompt(t.prompt), normalisePrompt(t.style)])).slice(0, 40)
}

export const themePaths = { file: (uid: string, adventureId: string, id: string) => storagePaths.theme(uid, adventureId, id) }
