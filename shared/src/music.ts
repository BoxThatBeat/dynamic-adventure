import { z } from 'zod'
import type { ResolvedEvent } from './game/events'
import { PLAYER_ID, type Character, type World } from './game/state'

/**
 * Character theme music (M9): which characters get a theme, decided by code (not by the
 * storyteller), and the global theme cache document both sides read.
 *
 * ## Who gets a theme (`themeEligibility`)
 * Only characters who are significant and likely to recur:
 *   - bosses: always (they are the act-3 antagonists);
 *   - merchants: always (you come back to trade);
 *   - npcs and allies: only with a proper name ("Mira", "Pedlar Quill", "Captain Vex"), never
 *     a description dressed up as a name ("Weary Traveller", "Old Fisherman", "Stranger");
 *   - ordinary enemies: only with a proper name AND once they have talked with the player
 *     (a named villain who taunts you); a "Giant Rat" or "Shadow Lurker" never gets one.
 * A proper name has at least one capitalised word that is not a title, a common descriptive word
 * (GENERIC_NAME_WORDS) or the character's species.
 *
 * ## When a theme is requested (`themeRequestCandidates`)
 * Not at spawn, but the first time the player actually deals with the character: they speak
 * (to the player or anyone), the player addresses or examines them, trust changes, they trade or
 * give something, or they fight. Bosses also qualify the moment they appear. So a named
 * character who only stands in the background of one scene costs nothing, while anyone the
 * player talks to has a theme ready (or generating) for the next meeting.
 */

/** Words that describe rather than name. A name made only of these (plus titles) is not proper. */
export const GENERIC_NAME_WORDS: ReadonlySet<string> = new Set(
  `a an the of and in on at from to with by
  old young elder little big great giant huge tiny small tall short fat thin lean scrawny wiry burly hulking
  weary tired sleepy hungry angry grumpy cheerful friendly kind cruel mad crazy wild feral rabid savage fierce
  dark shadow shadowy pale grey gray black white red blue green golden silver iron stone bone blood night
  hooded masked cloaked armoured armored scarred one-eyed blind lame lost lonely wandering travelling traveling
  strange mysterious nameless unknown hidden ancient rusty broken ragged filthy sly shifty nervous drunk drunken
  lesser greater lower upper first second third chief head
  man woman boy girl child kid lad lass person figure stranger someone somebody fellow folk people crowd mob
  traveller traveler wanderer pilgrim beggar peasant villager farmer fisherman fisher hunter trapper miner woodcutter
  merchant trader pedlar peddler vendor shopkeeper innkeeper barkeep bartender barmaid cook baker butcher smith
  blacksmith tailor clerk scribe librarian sage scholar priest priestess monk nun cleric healer doctor nurse
  guard guardsman watchman sentry soldier knight squire warrior fighter champion gladiator brawler mercenary sellsword
  captain sergeant officer commander general lieutenant private cadet recruit
  thief bandit brigand robber outlaw pirate raider smuggler thug goon henchman minion grunt mook cutthroat assassin
  cultist acolyte zealot witch wizard mage sorcerer sorceress warlock necromancer shaman druid hermit oracle seer
  king queen prince princess lord lady duke duchess baron baroness count countess emperor empress noble noblewoman
  sir dame master mistress madam madame mister mr mrs ms miss dr professor father mother brother sister uncle aunt
  grandma grandpa granny gramps
  detective inspector cop policeman policewoman agent informant reporter journalist singer dancer gambler boss
  driver pilot mechanic engineer technician scientist medic android robot droid drone cyborg bot unit ai computer
  alien creature beast monster thing horror spirit ghost ghoul phantom spectre specter wraith shade lurker stalker
  rat rats wolf wolves dog hound cat bat spider snake serpent crow raven bird bear boar spider insect bug beetle
  worm slime ooze goblin hobgoblin orc troll ogre giantess kobold gnoll imp demon devil fiend skeleton zombie
  mummy vampire werewolf golem elemental dragon wyrm drake lizard toad frog crab eel shark fish swarm pack
  keeper warden jailer gatekeeper ferryman boatman porter servant maid butler steward page messenger courier
  apprentice student novice recruit veteran hero villain rogue scout ranger archer spearman swordsman
  survivor refugee prisoner captive slave orphan widow widower
  pit cave forest wood woods swamp bog marsh sewer tower gate bridge road river sea harbour harbor dock docks
  tavern inn market street alley crypt tomb mine mountain hill desert ship station deck dungeon castle keep
  temple church chapel village town city camp fort ruin ruins well lake shore coast island`
    .split(/\s+/)
    .filter(Boolean),
)

/** Lower-case words of a name (letters, digits, apostrophes and hyphens). */
function nameWords(name: string): string[] {
  return name.match(/[\p{L}\p{N}'’-]+/gu) ?? []
}

/**
 * True when `name` contains a real personal name: a capitalised word (2+ letters) that is not a
 * generic descriptive word or title and not part of the species ("Mira", "Pedlar Quill",
 * "Captain Vex", "Grizzle the Rat King"). False for "Giant Rat", "Weary Traveller", "the guard".
 */
export function hasProperName(name: string, species = ''): boolean {
  const speciesWords = new Set(nameWords(species.toLowerCase()))
  return nameWords(name.trim()).some((word) => {
    if (!/^\p{Lu}/u.test(word)) return false
    const lower = word.toLowerCase().replace(/['’]s$/, '')
    if (lower.length < 2) return false
    if (GENERIC_NAME_WORDS.has(lower) || speciesWords.has(lower)) return false
    // Plurals / possessives of generic words ("Rats", "Wolves'").
    if (GENERIC_NAME_WORDS.has(lower.replace(/e?s$/, ''))) return false
    return true
  })
}

export type ThemeEligibility =
  | { eligible: true; needsConversation: boolean; reason: string }
  | { eligible: false; needsConversation: false; reason: string }

/** Static part of the rule: may this character ever get a theme (and does it need a conversation first)? */
export function themeEligibility(c: Pick<Character, 'name' | 'role' | 'attributes'>): ThemeEligibility {
  const proper = hasProperName(c.name, c.attributes.species)
  switch (c.role) {
    case 'boss':
      return { eligible: true, needsConversation: false, reason: 'boss' }
    case 'merchant':
      return { eligible: true, needsConversation: false, reason: 'merchant' }
    case 'npc':
    case 'ally':
      return proper ? { eligible: true, needsConversation: false, reason: `named ${c.role}` } : { eligible: false, needsConversation: false, reason: 'no proper name' }
    case 'enemy':
      return proper ? { eligible: true, needsConversation: true, reason: 'named enemy who talks' } : { eligible: false, needsConversation: false, reason: 'minor enemy' }
    default:
      return { eligible: false, needsConversation: false, reason: 'unknown role' }
  }
}

export interface Involvement {
  /** Talked, was talked to or examined, traded, trust changed. */
  talk: Set<string>
  /** Fought the player. */
  fight: Set<string>
  /** Appeared this turn. */
  spawned: Set<string>
}

/** Who the player dealt with in these events (plus the addressed / examined character). */
export function involvementOf(events: readonly ResolvedEvent[], direct: { to?: string | null; examined?: string | null } = {}): Involvement {
  const inv: Involvement = { talk: new Set(), fight: new Set(), spawned: new Set() }
  const talk = (id: string | null | undefined) => id && id !== PLAYER_ID && inv.talk.add(id)
  talk(direct.to)
  talk(direct.examined)
  for (const e of events) {
    switch (e.type) {
      case 'character_spoke':
        talk(e.characterId)
        if (e.to && e.to !== PLAYER_ID) talk(e.to)
        break
      case 'trust_changed':
        talk(e.characterId)
        break
      case 'item_received':
        if (e.from === 'character') talk(e.fromId)
        break
      case 'item_removed':
        talk(e.toCharacterId)
        break
      case 'attack':
        if (e.attackerId !== PLAYER_ID) inv.fight.add(e.attackerId)
        if (e.targetId !== PLAYER_ID) inv.fight.add(e.targetId)
        break
      case 'character_spawned':
        inv.spawned.add(e.characterId)
        break
      default:
        break
    }
  }
  return inv
}

/**
 * Characters that should get a theme requested now: active, eligible, no current theme yet (none,
 * or only one from before M14), and dealt with this turn (see the module comment). In stable order (first spawned first).
 */
export function themeRequestCandidates(world: World, events: readonly ResolvedEvent[], direct: { to?: string | null; examined?: string | null } = {}): Character[] {
  const inv = involvementOf(events, direct)
  return Object.values(world.characters)
    .filter((c) => {
      // A theme from before M14 (a long loop) counts as none: the character gets a new one.
      if (c.status !== 'active' || themeIsCurrent(c)) return false
      const rule = themeEligibility(c)
      if (!rule.eligible) return false
      if (rule.needsConversation) return inv.talk.has(c.id)
      if (c.role === 'boss' && inv.spawned.has(c.id)) return true
      return inv.talk.has(c.id) || inv.fight.has(c.id)
    })
    .sort((a, b) => a.createdTurn - b.createdTurn || a.id.localeCompare(b.id))
}

// ---------------------------------------------------------------- theme versions (M14)

/**
 * Version of the theme pipeline (part of every theme's cache key). 1: M9's 30-second loops built
 * mostly from the preset's style. 2 (M14): a ~3-second sting that plays once, built around the
 * character (lead instrument, tempo and tonality picked per character) and trimmed server-side.
 */
export const THEME_PIPELINE_VERSION = 2

/** The character's theme was made by the current pipeline (older ones are never played again). */
export function themeIsCurrent(c: Pick<Character, 'themeId' | 'themeVersion'>): boolean {
  return !!c.themeId && (c.themeVersion ?? 1) >= THEME_PIPELINE_VERSION
}

// ---------------------------------------------------------------- global theme cache

/**
 * `themes/{themeId}`: one generated theme, shared by every adventure whose character produces
 * the same prompt (Functions write; signed-in clients read). Same lifecycle discipline as
 * `assets/{id}`:
 *   pending ──claim──▶ generating ──▶ ready
 *                          └────────▶ failed ──(a later request, bounded attempts)──▶ pending
 * `ready` is final; the MP3 at `file.path` never changes (immutable cache headers).
 */
export const THEME_STATUSES = ['pending', 'generating', 'ready', 'failed'] as const

export const ThemeDocSchema = z.object({
  id: z.string(),
  status: z.enum(THEME_STATUSES),
  /** Exactly what the music model is asked for (built by code, never by the storyteller). */
  prompt: z.string(),
  /** The adventure preset's musical style line (part of the cache key). */
  style: z.string(),
  model: z.string(),
  version: z.int(),
  /** Public MP3 once ready. */
  file: z
    .object({ path: z.string(), url: z.string(), bytes: z.int(), durationMs: z.int(), mimeType: z.string() })
    .nullable(),
  attempts: z.int().min(0),
  error: z.string().nullable(),
  claim: z.object({ token: z.string(), atMs: z.number() }).nullable(),
  createdAtMs: z.number(),
  updatedAtMs: z.number(),
})
export type ThemeDoc = z.infer<typeof ThemeDocSchema>
