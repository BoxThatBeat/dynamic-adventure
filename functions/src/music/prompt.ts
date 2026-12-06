import { trustTier, type Character, type Preset } from '@adventure/shared'
import { MUSIC_PIPELINE_VERSION } from '../config/limits'
import { MODELS } from '../config/models'
import { PRESET_STYLES } from '../game/prompts'
import { sha256 } from '../gemini/media'
import { normalisePrompt } from '../images/hash'

/**
 * Theme prompts (M9) are built by code from the character's stored description, personality,
 * role and attitude plus the preset's fixed music style line. The storyteller never writes a
 * music prompt. The character's name is left out on purpose: names can collide with real
 * artists (which Lyria's filters block), and leaving it out lets two adventures with a similar
 * character share one cached theme.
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

/** Mood, tempo and key from role and attitude (deterministic, so equal characters share a theme). */
function musicalBrief(c: ThemeSubject): { mood: string; tempo: string } {
  if (c.role === 'boss') return { mood: 'menacing, grand and ominous', tempo: 'slow, about 70 BPM, minor key' }
  if (c.hostile) return { mood: 'tense and threatening', tempo: 'moderate, about 96 BPM, minor key' }
  const tier = trustTier(c.trust)
  const warm = tier === 'friendly' || tier === 'devoted'
  const wary = tier === 'hostile' || tier === 'distrustful'
  if (c.role === 'merchant') return { mood: wary ? 'sly and shrewd' : 'jaunty and playful', tempo: 'lively, about 112 BPM, major key' }
  if (c.role === 'ally') return { mood: 'brave and warm', tempo: 'steady, about 100 BPM, major key' }
  if (warm) return { mood: 'warm and gentle', tempo: 'relaxed, about 88 BPM, major key' }
  if (wary) return { mood: 'guarded and mysterious', tempo: 'slow, about 80 BPM, modal' }
  return { mood: 'curious and characterful', tempo: 'moderate, about 92 BPM, modal' }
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
  /** The preset's music style line (also part of the cache key). */
  style: string
}

export function buildThemePrompt(c: ThemeSubject, preset: Preset): ThemePrompt {
  const style = PRESET_STYLES[preset].musicStyle
  const { mood, tempo } = musicalBrief(c)
  const who = [clean(withoutName(c.description, c.name), 240), c.attributes.species && `Species: ${clean(c.attributes.species, 40)}`, c.attributes.personality && `Personality: ${clean(withoutName(c.attributes.personality, c.name), 120)}`]
    .filter(Boolean)
    .join('. ')
  const prompt = [
    'Instrumental only, no vocals, no singing, no lyrics.',
    `A short, loopable leitmotif for ${ROLE_WORDS[c.role]} in a story-driven video game.`,
    `Style: ${style}.`,
    who ? `The character: ${who}.` : '',
    `Mood: ${mood}. Tempo: ${tempo}.`,
    'One clear, memorable melody over a light accompaniment, steady and not too loud so it can sit under dialogue; no sudden ending, so it can loop back to the start.',
  ]
    .filter(Boolean)
    .join(' ')
  return { prompt, style }
}

/**
 * Theme id = `themes/{id}` doc id and Storage file name: hash of (pipeline version, model,
 * normalised prompt, normalised preset style). Never of who asked, so identical characters in
 * any adventure share one theme.
 */
export function themeIdFor(t: ThemePrompt, model: string = MODELS.music, version = MUSIC_PIPELINE_VERSION): string {
  return sha256('theme', JSON.stringify([version, model, normalisePrompt(t.prompt), normalisePrompt(t.style)])).slice(0, 40)
}

export const themePaths = { file: (id: string) => `assets/themes/${id}.mp3` }
