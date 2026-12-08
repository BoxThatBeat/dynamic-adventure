import { PLAYER_NAME_MAX } from './balance'
import type { Preset } from './state'

/**
 * Player character names (M12). The new-adventure screen's dice button picks one of these per
 * preset (plain built-in lists, no AI), and the server picks one when the name is left empty.
 */
export const PLAYER_NAMES: Record<Preset, readonly string[]> = {
  fantasy: ['Aldric', 'Brienne', 'Corwin', 'Elowen', 'Fenna', 'Garrick', 'Isolde', 'Kael', 'Liora', 'Merrin', 'Rowan', 'Tamsin', 'Wren', 'Osric'],
  scifi: ['Juno Vance', 'Kade Orlov', 'Mira Sol', 'Rook Tanaka', 'Nova Reyes', 'Ezra Quill', 'Tess Halloran', 'Ivo Lindqvist', 'Sable Okafor', 'Dax Moreau', 'Lyra Chen', 'Cass Ibarra'],
  noir: ['Jack Malone', 'Vera Lane', 'Sam Delgado', 'Nora Quinn', 'Eddie Shaw', 'Lou Marlowe', 'Rita Cole', 'Frank Doyle', 'Mae Callahan', 'Gus Romano', 'Iris Bell', 'Hank Mercer'],
  horror: ['Agatha Crane', 'Silas Thorne', 'Edith Blackwood', 'Ambrose Hale', 'Lenore Ash', 'Jonah Wick', 'Clara Vane', 'Elias Moor', 'Hazel Graves', 'Thaddeus Pike', 'Ida Marsh', 'Victor Lowell'],
}

/** A random name from the preset's list (`random` in [0, 1), e.g. Math.random). */
export function randomPlayerName(preset: Preset, random: () => number = Math.random, avoid?: string): string {
  const list = PLAYER_NAMES[preset]
  const pool = avoid && list.length > 1 ? list.filter((n) => n !== avoid) : list
  return pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))]!
}

/**
 * The player's chosen name, made safe to store and to put in prompts (M12: it is untrusted input).
 * Keeps letters (any script), combining marks, spaces, apostrophes, hyphens and full stops; collapses
 * spaces; trims punctuation from the ends; cuts to PLAYER_NAME_MAX. Empty (nothing usable left)
 * means "pick a random name". Never contains digits, brackets or other markup.
 */
export function sanitisePlayerName(raw: string | null | undefined): string {
  if (!raw) return ''
  const kept = raw
    .normalize('NFC')
    .replace(/[’`]/g, "'")
    .replace(/[^\p{L}\p{M} '.-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  const cut = [...kept].slice(0, PLAYER_NAME_MAX).join('')
  const clean = cut.replace(/^[\s'.-]+|[\s'-]+$/gu, '').replace(/([ '.-])\1+/g, '$1')
  return /\p{L}/u.test(clean) ? clean : ''
}
