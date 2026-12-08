import { rulesFor } from './balance'
import { objectiveDebts, type Debt } from './objectives'
import type { Act, Adventure, Preset, World } from './state'
import type { ItemProposal, StatsProposal } from './tools'

/**
 * Everything the story owes the player (M13), on the M11 debt machinery: the things open quest
 * steps need (objectives.ts objectiveDebts), the act's fights (ENCOUNTERS) and a trader (TRADER).
 * Each has a due turn the storyteller is told; DEBT.graceTurns later the engine places it itself at
 * the start of a turn (engine.ts placeOverdueDebts). None of them can fail or block the player:
 * fights and the trader gate nothing, and an engine placement that is impossible simply waits.
 */

/** The next fight the current act still owes (the `index`-th of `of`, 0-based). */
export interface EncounterDebt {
  kind: 'encounter'
  dueTurn: number
  placeTurn: number
  index: number
  of: number
}

/** Nobody who buys and sells is in the story. */
export interface TraderDebt {
  kind: 'trader'
  dueTurn: number
  placeTurn: number
}

export type StoryDebt = Debt | EncounterDebt | TraderDebt

/** Fights that started in the current act. */
export function fightsThisAct(adv: Pick<Adventure, 'act' | 'encounters'>): number {
  return (adv.encounters ?? []).filter((e) => e.act === adv.act).length
}

export function encounterDebt(adv: Pick<Adventure, 'act' | 'actStartedTurn' | 'encounters' | 'pacingProfile' | 'status'>): EncounterDebt | null {
  const rules = rulesFor(adv)
  if (!rules.encounters || adv.status !== 'active') return null
  const due = rules.encounters.dueTurns[adv.act]
  const n = fightsThisAct(adv)
  if (n >= due.length) return null
  const dueTurn = adv.actStartedTurn + due[n]!
  return { kind: 'encounter', dueTurn, placeTurn: dueTurn + rules.debt.graceTurns, index: n, of: due.length }
}

/** Someone in the story who buys and sells: an active, non-hostile merchant anywhere. */
export function hasTrader(world: Pick<World, 'characters'>): boolean {
  return Object.values(world.characters).some((c) => c.role === 'merchant' && c.status === 'active' && !c.hostile)
}

export function traderDebt(world: World): TraderDebt | null {
  const adv = world.adventure
  const rules = rulesFor(adv)
  if (!rules.trader || adv.status !== 'active') return null
  const dueIn = rules.trader.dueTurns[adv.act]
  if (dueIn === null || hasTrader(world)) return null
  const dueTurn = adv.actStartedTurn + dueIn
  return { kind: 'trader', dueTurn, placeTurn: dueTurn + rules.debt.graceTurns }
}

/** Every outstanding debt: quest things first, then the trader, then the act's next fight. */
export function storyDebts(world: World): StoryDebt[] {
  const adv = world.adventure
  const out: StoryDebt[] = [...objectiveDebts(adv)]
  const trader = traderDebt(world)
  if (trader) out.push(trader)
  const fight = encounterDebt(adv)
  if (fight) out.push(fight)
  return out
}

// ---------------------------------------------------------------- what the engine places

/** Kinds of fight the engine stages in turn, so its foes vary (the storyteller is asked for the same variety). */
export const ENCOUNTER_KINDS = ['ambush', 'guard', 'beast', 'rival'] as const
export type EncounterKind = (typeof ENCOUNTER_KINDS)[number]

export interface FoeTemplate {
  name: string
  description: string
  spritePrompt: string
  species: string
  personality: string
  goal: string
  voiceStyle: string
}

/**
 * The engine's foes, per preset and kind. Fixed text on purpose: the sprite prompt is the image
 * cache key, so every adventure that needs the same foe shares one picture (free after the first).
 */
export const ENGINE_FOES: Record<Preset, Record<EncounterKind, FoeTemplate>> = {
  fantasy: {
    ambush: { name: 'Roadside Cutthroat', description: 'A lean cutthroat in a mud-stained hood who leaps from cover, knife first.', spritePrompt: 'a lean hooded cutthroat in a mud-stained cloak lunging with a curved knife, full figure', species: 'human', personality: 'quick, greedy', goal: 'take your purse', voiceStyle: 'low hoarse whisper' },
    guard: { name: 'Surly Gatewarden', description: 'A broad warden in dented mail who will let nobody pass.', spritePrompt: 'a broad surly gate warden in dented chainmail holding a spear across his body, full figure', species: 'human', personality: 'stubborn, dutiful', goal: 'let nobody through', voiceStyle: 'deep gruff man, slow' },
    beast: { name: 'Grey Ridge Wolf', description: 'A gaunt grey wolf, hackles up, defending its ground.', spritePrompt: 'a gaunt grey wolf with raised hackles and bared teeth, full body', species: 'wolf', personality: 'hungry, territorial', goal: 'drive you off its ground', voiceStyle: 'snarling growl' },
    rival: { name: 'Rival Treasure-Seeker', description: 'A sharp-eyed rival who wants the same prize and will fight for it.', spritePrompt: 'a sharp-eyed rival adventurer in a patched leather jerkin with a drawn shortsword, full figure', species: 'human', personality: 'proud, ruthless', goal: 'reach the prize first', voiceStyle: 'clipped confident woman' },
  },
  scifi: {
    ambush: { name: 'Scrap Raider', description: 'A raider in patched plating who drops from a vent, cutter blazing.', spritePrompt: 'a scrap raider in mismatched patched armour plating holding a plasma cutter, full figure', species: 'human', personality: 'desperate, reckless', goal: 'strip you for parts', voiceStyle: 'harsh distorted voice through a mask' },
    guard: { name: 'Security Drone', description: 'A boxy security drone that has decided you are a threat.', spritePrompt: 'a boxy hovering security drone with a red sensor eye and a stun prod arm', species: 'machine', personality: 'relentless, literal', goal: 'remove the intruder', voiceStyle: 'flat synthetic monotone' },
    beast: { name: 'Vent Crawler', description: 'A many-legged thing that nests in the ducts and hates light.', spritePrompt: 'a pale many-legged alien crawler with a chitin shell, full body', species: 'alien', personality: 'skittish, vicious', goal: 'defend its nest', voiceStyle: 'clicking hiss' },
    rival: { name: 'Rival Salvager', description: 'A salvager with a claim on this wreck and a pistol to prove it.', spritePrompt: 'a lean rival salvager in a scuffed flight suit aiming a stubby pistol, full figure', species: 'human', personality: 'cocky, mercenary', goal: 'keep the salvage', voiceStyle: 'drawling man, amused' },
  },
  noir: {
    ambush: { name: 'Back-Alley Thug', description: 'A thug in a wet overcoat who steps out of a doorway swinging.', spritePrompt: 'a heavyset 1940s thug in a wet overcoat and flat cap raising a cosh, full figure', species: 'human', personality: 'brutal, paid', goal: 'teach you a lesson', voiceStyle: 'gravelly tough-guy voice' },
    guard: { name: 'Club Bouncer', description: 'A bouncer the size of a door who does not like your questions.', spritePrompt: 'a huge 1940s nightclub bouncer in a tight suit cracking his knuckles, full figure', species: 'human', personality: 'loyal, short-tempered', goal: 'keep you out', voiceStyle: 'deep slow rumble' },
    beast: { name: 'Junkyard Dog', description: 'A scarred dog with a chain collar and no patience left.', spritePrompt: 'a scarred snarling junkyard dog with a broken chain collar, full body', species: 'dog', personality: 'mean, loyal', goal: 'guard the yard', voiceStyle: 'barking snarl' },
    rival: { name: 'Rival Gumshoe', description: 'A private eye working the same case for a richer client.', spritePrompt: 'a sharp 1940s private detective in a trench coat and fedora drawing a revolver, full figure', species: 'human', personality: 'smug, dangerous', goal: 'close the case first', voiceStyle: 'smooth sardonic man' },
  },
  horror: {
    ambush: { name: 'Pale Lurker', description: 'A pale, too-thin figure that unfolds from the shadows.', spritePrompt: 'a pale gaunt too-thin humanoid with long fingers and hollow eyes, full figure', species: 'something wrong', personality: 'silent, starving', goal: 'take you into the dark', voiceStyle: 'wet rasping breath' },
    guard: { name: 'Grave Warden', description: 'An old warden of the dead who will not let the living pass.', spritePrompt: 'a hunched cadaverous grave warden in a rotting cassock holding a rusted lantern and a spade, full figure', species: 'restless dead', personality: 'cold, unyielding', goal: 'keep the living out', voiceStyle: 'hollow whisper' },
    beast: { name: 'Black Hound', description: 'A black hound with ember eyes that pads out of the fog.', spritePrompt: 'a lean black hound with glowing ember eyes and smoky fur, full body', species: 'hound', personality: 'patient, hungry', goal: 'hunt the intruder', voiceStyle: 'low echoing growl' },
    rival: { name: 'Rival Occultist', description: 'An occultist after the same secret, who will not share it.', spritePrompt: 'a gaunt occultist in a dark hooded robe holding a ritual dagger and a bone charm, full figure', species: 'human', personality: 'zealous, cunning', goal: 'claim the secret first', voiceStyle: 'intense murmuring man' },
  },
}

/**
 * An engine foe's stats per act: small on purpose. Combat is swingy (a starting player at full health
 * loses about 1 fight in 25 to the act-3 foe, and more when hurt), and these fights are the engine's
 * filler, not the story's big fights: act 1 5 HP and 1d4, act 2 8 HP and a stronger arm, act 3 10 HP
 * with light armour. Tuned by simulation (m13.test.ts "stays winnable").
 */
const FOE_STATS: Record<Act, StatsProposal> = {
  1: { maxHp: 5, might: 0, agility: 0, wits: 0, armor: 0, damage: { count: 1, sides: 4 } },
  2: { maxHp: 8, might: 1, agility: 0, wits: 0, armor: 0, damage: { count: 1, sides: 4 } },
  3: { maxHp: 10, might: 1, agility: 0, wits: 0, armor: 1, damage: { count: 1, sides: 4 } },
}

export function encounterFoeStats(act: Act): StatsProposal {
  const s = FOE_STATS[act]
  return { ...s, damage: { ...s.damage } }
}

export interface TraderTemplate {
  /** First name not yet in the story is used. */
  names: readonly [string, string]
  description: string
  spritePrompt: string
  species: string
  personality: string
  voiceStyle: string
  /** Healing, light or tool, weapon: values and numbers are clamped to the act budget anyway. */
  stock: readonly ItemProposal[]
}

const heal = (name: string, description: string, spritePrompt: string, tags: ItemProposal['tags']): ItemProposal => ({ name, description, class: 'consumable', tags: [...tags, 'healing'], spritePrompt, heal: 5, singleUse: true, value: 6 })

/** The engine's trader per preset (fixed text: one shared sprite per preset, see ENGINE_FOES). */
export const ENGINE_TRADERS: Record<Preset, TraderTemplate> = {
  fantasy: {
    names: ['Wandering Pedlar', 'Old Tinker Maud'],
    description: 'A cheerful pedlar with a pack of pots, rope and remedies, who buys almost anything.',
    spritePrompt: 'a cheerful wandering pedlar with an overloaded backpack of pots, ropes and trinkets, full figure',
    species: 'human',
    personality: 'chatty, shrewd',
    voiceStyle: 'bright sing-song voice, quick',
    stock: [
      heal('Healing Salve', 'A tin of green salve that closes cuts.', 'a small round tin of green healing salve', ['edible']),
      { name: 'Hooded Lantern', description: 'A sturdy lantern with a shutter.', class: 'tool', tags: ['light_source', 'metal'], spritePrompt: 'a hooded iron lantern with a shutter', value: 8 },
      { name: 'Iron Shortsword', description: 'Plain, well balanced, sharp.', class: 'weapon', tags: ['sharp', 'metal'], spritePrompt: 'a plain iron shortsword', damage: { count: 1, sides: 6 }, attackBonus: 1, value: 14 },
    ],
  },
  scifi: {
    names: ['Scrap Trader', 'Dock Broker Venn'],
    description: 'A trader with a hover-crate of salvage who buys anything that still works.',
    spritePrompt: 'a grizzled space scrap trader with a hovering crate of salvaged parts, full figure',
    species: 'human',
    personality: 'blunt, fair',
    voiceStyle: 'dry gravelly woman',
    stock: [
      heal('Med-Gel Patch', 'A cold patch that seals small wounds.', 'a translucent blue medical gel patch', []),
      { name: 'Glow Rod', description: 'A rod of steady chemical light.', class: 'tool', tags: ['light_source', 'tech'], spritePrompt: 'a glowing green chemical light rod', value: 8 },
      { name: 'Shock Baton', description: 'A baton that bites with a spark.', class: 'weapon', tags: ['blunt', 'electric', 'tech'], spritePrompt: 'a black shock baton with a sparking tip', damage: { count: 1, sides: 6 }, attackBonus: 1, value: 14 },
    ],
  },
  noir: {
    names: ['Pawnbroker', 'Fence Lou'],
    description: 'A pawnbroker who asks no questions and buys whatever you bring.',
    spritePrompt: 'a watchful 1940s pawnbroker in sleeve garters and a green visor behind a small counter case, full figure',
    species: 'human',
    personality: 'cagey, practical',
    voiceStyle: 'nasal fast-talking man',
    stock: [
      heal('Flask of Brandy', 'Takes the edge off a beating.', 'a dented silver hip flask', ['drinkable', 'liquid']),
      { name: 'Zippo Lighter', description: 'Lights cigarettes and dark corners.', class: 'tool', tags: ['fire', 'light_source', 'metal'], spritePrompt: 'a brass flip-top lighter', value: 8 },
      { name: 'Leather Blackjack', description: 'Short, heavy, quiet.', class: 'weapon', tags: ['blunt', 'heavy'], spritePrompt: 'a short leather blackjack cosh', damage: { count: 1, sides: 6 }, attackBonus: 1, value: 14 },
    ],
  },
  horror: {
    names: ['Lantern Seller', 'Widow Ashgrove'],
    description: 'A quiet seller of candles and charms who will buy what you found in the dark.',
    spritePrompt: 'a quiet old lantern seller in a shawl carrying a pole hung with small lanterns, full figure',
    species: 'human',
    personality: 'kind, unsettling',
    voiceStyle: 'soft old woman, slow',
    stock: [
      heal('Smelling Salts', 'Sharp enough to wake the dead. Almost.', 'a small corked bottle of smelling salts', ['drinkable']),
      { name: 'Blessed Candle', description: 'A white candle that burns steady in any draught.', class: 'tool', tags: ['light_source', 'holy', 'fire'], spritePrompt: 'a thick white blessed candle with a gold band', value: 8 },
      { name: 'Silver Knife', description: 'Small, bright and cold.', class: 'weapon', tags: ['sharp', 'metal', 'holy'], spritePrompt: 'a small silver knife with an engraved blade', damage: { count: 1, sides: 6 }, attackBonus: 1, value: 14 },
    ],
  },
}
