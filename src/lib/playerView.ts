import { MAX_DEATHS, bestCarriedArmor, effectiveStats, wornBonus, type Adventure, type Growth } from '@adventure/shared'
import { attackWeapon } from './combat'
import { IDLE } from './hotbarSelection'

/**
 * The player view (M12): the character's name and every number that matters, each with one plain
 * line on what it does. Interface, so numbers are fine here (the story text stays number-free).
 */

export interface PlayerRow {
  id: 'health' | 'might' | 'agility' | 'wits' | 'armour' | 'weapon' | 'gold' | 'lives'
  label: string
  value: string
  /** Where the value comes from, when it is not plain (armour from an item, the weapon's name). */
  detail: string | null
  /** M22: what worn things add to it ("+1"), shown after the value: "Armour 2 (+1)". Null: nothing. */
  worn: string | null
  explain: string
}

export interface PlayerView {
  name: string
  hp: number
  maxHp: number
  rows: PlayerRow[]
  /** Earned growths, newest first ("+1 might: weeks of drills"). */
  growth: string[]
}

const signed = (n: number) => (n > 0 ? `+${n}` : `${n}`)

export const STAT_EXPLAIN: Record<PlayerRow['id'], string> = {
  health: 'How much harm you can take. At zero you fall and lose a life.',
  might: 'Strength. Added to close-combat attacks and their damage, and to feats of force.',
  agility: 'Speed and aim. Added to ranged attacks, fleeing and going first, and makes you harder to hit.',
  wits: 'Cleverness. Added to checks for noticing, persuading, tinkering and outwitting.',
  armour: 'Makes you harder to hit. What you wear and your best armour in the hotbar add to your own.',
  weapon: 'Dice rolled when you land a blow: your best weapon, or bare hands.',
  gold: 'Coin to buy from traders and pay your way.',
  lives: 'Falls you can still wake up from. Losing the last one ends the story.',
}

const GROWTH_WORDS: Record<Growth['stat'], string> = { might: 'might', agility: 'agility', wits: 'wits', maxHp: 'max health' }

/**
 * M22: every number is as the player has it, with what they wear (shared effectiveStats, the same
 * function the rules roll with); `worn` says how much of it the worn things add.
 */
export function playerView(adv: Pick<Adventure, 'player'>): PlayerView {
  const p = adv.player
  const own = p.stats
  const s = effectiveStats(p)
  const bonus = wornBonus(p)
  const armourItem = bestCarriedArmor(p.hotbar)
  const itemArmour = armourItem?.attributes.armor ?? 0
  const weapon = attackWeapon(p.hotbar, IDLE, s.damage)
  const lives = Math.max(0, MAX_DEATHS - p.deaths)
  const worn = (n: number) => (n > 0 ? `+${n}` : null)
  const armourParts = [`${own.armor} your own`, ...(bonus.armor ? [`${bonus.armor} worn`] : []), ...(armourItem && itemArmour > 0 ? [`${itemArmour} from ${armourItem.name}`] : [])]
  const rows: PlayerRow[] = [
    { id: 'health', label: 'Health', value: `${s.hp} / ${s.maxHp}`, worn: worn(bonus.maxHp), detail: bonus.maxHp ? `max ${own.maxHp} your own, ${worn(bonus.maxHp)} worn` : null, explain: STAT_EXPLAIN.health },
    { id: 'might', label: 'Might', value: signed(s.might), worn: worn(bonus.might), detail: bonus.might ? `${signed(own.might)} your own, ${worn(bonus.might)} worn` : null, explain: STAT_EXPLAIN.might },
    { id: 'agility', label: 'Agility', value: signed(s.agility), worn: worn(bonus.agility), detail: bonus.agility ? `${signed(own.agility)} your own, ${worn(bonus.agility)} worn` : null, explain: STAT_EXPLAIN.agility },
    { id: 'wits', label: 'Wits', value: signed(s.wits), worn: worn(bonus.wits), detail: bonus.wits ? `${signed(own.wits)} your own, ${worn(bonus.wits)} worn` : null, explain: STAT_EXPLAIN.wits },
    {
      id: 'armour',
      label: 'Armour',
      value: String(s.armor + itemArmour),
      worn: worn(bonus.armor),
      detail: armourParts.length > 1 ? armourParts.join(' + ') : null,
      explain: STAT_EXPLAIN.armour,
    },
    { id: 'weapon', label: 'Weapon damage', value: weapon.detail, worn: null, detail: weapon.item ? weapon.label : 'bare hands', explain: STAT_EXPLAIN.weapon },
    { id: 'gold', label: 'Gold', value: String(p.gold), worn: null, detail: null, explain: STAT_EXPLAIN.gold },
    { id: 'lives', label: 'Lives', value: `${lives} / ${MAX_DEATHS}`, worn: null, detail: null, explain: STAT_EXPLAIN.lives },
  ]
  const growth = [...(p.growth ?? [])].reverse().map((g) => `+${g.amount} ${GROWTH_WORDS[g.stat]}: ${g.reason}`)
  return { name: p.name, hp: s.hp, maxHp: s.maxHp, rows, growth }
}
