/**
 * Engine event summaries in story words (M10). The rules engine writes summaries for the log's
 * "What happened" list and for the narrator, full of game numbers ("attacks the Ghoul with Sword:
 * 14+1 = 15 vs 12 — hit for 4", "takes 3 damage from a trap (11/20)"). Wherever such a summary
 * becomes prose the player reads without a narrator (the fallback narration when the narrator
 * call fails, direct actions such as combat buttons, the emulator's demo storyteller), it goes
 * through `inFiction` first: the outcome stays, the numbers and mechanics go. The interface shows
 * health and dice on its own.
 */

type Rule = [RegExp, (...groups: string[]) => string | null]

const RULES: Rule[] = [
  // combat.ts attack: "A attacks B with W: 12+1 = 13 vs 11 — critical hit for 7."
  [/^(.+?) attacks (.+?) with (.+?): .+ — (critical hit|hit|miss)(?: for \d+)?\.$/, (a, b, w, r) =>
    r === 'miss' ? `${a} attacks ${b} with ${w} but misses.` : r === 'hit' ? `${a} attacks ${b} with ${w} and lands a blow.` : `${a} attacks ${b} with ${w} and lands a brutal blow.`],
  // combat.ts flee: "A tries to flee: 9 vs 12 — fails."
  [/^(.+?) tries to flee: .+ — (escapes|fails)\.$/, (a, r) => (r === 'escapes' ? `${a} tries to get away, and makes it.` : `${a} tries to get away, but cannot break free.`)],
  // engine skill_check / use_item: "A tries to X with I: 7+1 = 8 vs DC 12 (medium) — failure (natural 1)."
  [/^(.+?) tries to (.+?): [^:]+ — (success|failure)(?: \(natural \d+\))?\.$/, (a, x, r) => (r === 'success' ? `${a} tries to ${x}, and it works.` : `${a} tries to ${x}, but it does not work.`)],
  // combat.ts start: "Combat! A, B vs Traveller. Order: A (14), Traveller (9)."
  [/^Combat! (.+?) vs (.+?)\. Order: .*$/, (them) => `A fight breaks out with ${them}!`],
  [/^Round \d+\.$/, () => null],
  [/^Tension .*$/, () => null],
  // effects.ts damage / heal: "A takes 3 damage from a trap (11/20)."
  [/^(.+?) takes \d+ damage from (.+?) \(\d+\/\d+\)\.$/, (a, cause) => `${a} is hurt by ${cause}.`],
  [/^(.+?) recovers \d+ HP from (.+?) \(\d+\/\d+\)\.$/, (a, src) => `${a} feels better thanks to ${src}.`],
  // engine advance_act, records from before M12: "Act 2 begins (the story moves on): Title. Traveller is restored to 24 HP."
  [/^Act \d+ begins(?: \(the story moves on\))?: (.*?)\. (.+?) is restored to \d+ HP\.$/, (title, a) => `${title ? `A new chapter opens: ${title}. ` : 'A new chapter opens. '}${a} feels whole again.`],
  // engine advance_act since M12 (no healing): "Act 2 begins (the story moves on): Title."
  [/^Act \d+ begins(?: \(the story moves on\))?: ?(.*?)\.?$/, (title) => (title ? `A new chapter opens: ${title}.` : 'A new chapter opens.')],
  // effects.ts player_changed (M12; only growth reaches story prose): "+1 might: weeks of drills."
  [/^\+\d+ (?:might|agility|wits|max health): (.+?)\.?$/, (why) => `You grow stronger: ${why}.`],
  [/^[+−-]\d+ (?:health|max health|gold|might|agility|wits|armour): .*$/, () => null],
  // effects.ts death and checkpoint: "Traveller falls (cause). 2 lives left." / "Traveller wakes in X with 20 HP."
  [/^(.+?) falls \((.+?)\)\.(?: \d+ (?:life|lives) left\.)?$/, (a, cause) => `${a} falls: ${cause}.`],
  [/^(.+?) wakes in (.+?) with \d+ HP\.$/, (a, room) => `${a} wakes in ${room}.`],
  [/^(.+?) is defeated and drops \d+ item\(s\)\.$/, (a) => `${a} is defeated and drops what they carried.`],
  [/^Hotbar slots \d+ and \d+ swapped\.$/, () => 'You rearrange your belongings.'],
  [/^The adventure ends \([a-z]+\): (.*)$/s, (summary) => summary.trim() || null],
]

/** Parentheticals carrying game numbers: "(8 HP)", "(initiative 12)", "(+2 defence)", "(14/20)". */
const NUMERIC_ASIDE = /\s*\([^()]*\d[^()]*\)/g

/** A summary as story prose, or null when it is pure bookkeeping (a round number, tension). */
export function inFiction(summary: string): string | null {
  const text = summary.trim()
  for (const [re, write] of RULES) {
    const m = re.exec(text)
    if (m) return write(...m.slice(1))
  }
  return text.replace(NUMERIC_ASIDE, '').trim() || null
}

/** Several summaries as one paragraph (bookkeeping dropped). */
export function inFictionAll(summaries: readonly string[]): string[] {
  return summaries.flatMap((s) => {
    const t = inFiction(s)
    return t ? [t] : []
  })
}
