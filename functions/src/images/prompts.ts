import { ART_STYLES, type AssetDoc } from '@adventure/shared'
import { KEY_COLORS, type KeyColor } from './chroma'
import { normalisePrompt } from './hash'

/**
 * Prompts sent to the image model, built from the stored (normalised) asset doc. Changing any
 * wording here changes what new images look like but not their cache keys: bump
 * ASSET_PIPELINE_VERSION (config/limits.ts) if old cached images should be regenerated.
 */

function sentence(text: string): string {
  const t = text.trim()
  if (!t) return ''
  return /[.!?]$/.test(t) ? `${t} ` : `${t}. `
}

function keyBackground(key: KeyColor, subject: string): string {
  const { name, hex } = KEY_COLORS[key]
  return (
    `Background: one perfectly flat, uniform ${name} colour (${hex}) filling everything behind the ${subject}, like a chroma-key screen — ` +
    `no floor, no cast shadow, no gradient, no vignette, no texture, no scenery. ` +
    `Do not use ${name} or similar colours anywhere on the ${subject}. Crisp, clean outline. No text, no border.`
  )
}

export function backgroundPrompt(doc: Pick<AssetDoc, 'prompt' | 'artStyle' | 'orientation'>): string {
  const portrait = doc.orientation === 'portrait'
  return (
    sentence(doc.artStyle) +
    sentence(doc.prompt) +
    `A ${portrait ? 'tall 9:16 portrait' : 'wide 16:9 landscape'} full-bleed background for a point-and-click adventure game, seen from standing eye level. ` +
    (portrait
      ? 'Characters are added later, standing on open ground about 40–50% of the way down: keep that band clear, and keep the lower half simple floor or ground (the game text panel covers it). '
      : 'Characters are added later, standing on open ground in the lower part of the picture: keep the lower fifth clear and simple. ') +
    'Do not draw any people, creatures, characters, text, captions, logos, user interface, frames or borders.'
  )
}

/**
 * Model-written subject text sometimes names its own backdrop ("isolated on white", seen from the
 * real crafting call), which would fight the flat key colour. Drop such phrases.
 */
export function withoutBackdrop(text: string): string {
  const adj = '(?:plain|solid|pure|simple|clean|blank|neutral|flat)\\s+'
  const colour = '(?:white|black|grey|gray|transparent|neutral|plain|dark|light|clear)'
  return text
    .replace(new RegExp(`[,;]?\\s*isolated\\s+(?:on|against)\\s+(?:an?\\s+)?(?:${adj})?${colour}(?:\\s+(?:background|backdrop))?\\b`, 'gi'), '')
    .replace(new RegExp(`[,;]?\\s*(?:on|against|with)\\s+(?:an?\\s+)?(?:${adj})?${colour}\\s+(?:background|backdrop)\\b`, 'gi'), '')
    .replace(/\s{2,}/g, ' ')
    .trim()
}

export function spritePrompt(doc: Pick<AssetDoc, 'prompt' | 'artStyle'>, key: KeyColor): string {
  return (
    sentence(doc.artStyle) +
    `A single full-body game character: ${sentence(withoutBackdrop(doc.prompt))}` +
    'Standing pose, facing the viewer in a slight three-quarter view, the whole figure visible from the top of the head to the feet, ' +
    'centred, with a small empty margin on every side. ' +
    keyBackground(key, 'character')
  )
}

export function iconPrompt(doc: Pick<AssetDoc, 'prompt' | 'artStyle'>, key: KeyColor): string {
  return (
    sentence(doc.artStyle) +
    `A single inventory item icon for a game: ${sentence(withoutBackdrop(doc.prompt))}` +
    'One object only, shown whole at a slight angle, centred and filling about 80% of the square, no hands, no people. ' +
    keyBackground(key, 'object')
  )
}

/**
 * M17: an art style the player chose on the new-adventure screen (shared ART_STYLES) is named in
 * edit prompts too, so scars and new looks stay in it. The stored asset `artStyle` is normalised;
 * a preset's own art line (the "Default" option) matches no entry and adds nothing, so edits of
 * default-style adventures are exactly what they were before M17.
 */
const CHOSEN_STYLES = new Map<string, string>(ART_STYLES.map((s) => [normalisePrompt(s.prompt), s.prompt]))

export function chosenStyleLine(artStyle: string | undefined): string {
  const chosen = artStyle ? CHOSEN_STYLES.get(normalisePrompt(artStyle)) : undefined
  return chosen ? ` The art style is: ${sentence(chosen).trim()}` : ''
}

export function scarEditPrompt(doc: Pick<AssetDoc, 'prompt' | 'orientation' | 'aspectRatio'> & Partial<Pick<AssetDoc, 'artStyle'>>): string {
  return (
    `Edit this game background: ${sentence(doc.prompt)}` +
    'Keep the same scene, camera angle, composition, lighting, colours and art style; change only what the edit describes. ' +
    `Do not add people, characters or text. Keep the ${doc.orientation ?? ''} ${doc.aspectRatio} framing.`.replace(/\s+/g, ' ') +
    chosenStyleLine(doc.artStyle)
  )
}

export function variantEditPrompt(doc: Pick<AssetDoc, 'prompt'> & Partial<Pick<AssetDoc, 'artStyle'>>, key: KeyColor): string {
  const { name, hex } = KEY_COLORS[key]
  return (
    `Edit this game character sprite: ${sentence(doc.prompt)}` +
    'Keep the same character, pose, framing, proportions and art style; change only what the edit describes. ' +
    `Keep the background the same perfectly flat ${name} colour (${hex}) with no shadow, and do not use that colour on the character.` +
    chosenStyleLine(doc.artStyle)
  )
}
