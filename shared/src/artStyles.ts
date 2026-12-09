import { z } from 'zod'

/**
 * Art styles offered on the new-adventure screen (M17). The first option, "Default", is not in
 * this list: it sends no style at all, and the preset's own art line is used exactly as before
 * (picture prompts stay byte-for-byte what they were). An explicit choice replaces the preset's
 * art line in every picture prompt of that adventure (backgrounds, sprites, icons) and is added to
 * its edit prompts (scars, looks). Described by technique and look only: no living artists, no
 * studios, no brands.
 */
export interface ArtStyle {
  id: string
  /** Shown in the dropdown. */
  label: string
  /** One short line for the dropdown's hint. */
  hint: string
  /** The art-style sentence sent to the image model. */
  prompt: string
}

export const ART_STYLES = [
  {
    id: 'painterly-oil',
    label: 'Painterly oil',
    hint: 'Thick brushstrokes, rich glazed colour',
    prompt: 'Painterly oil painting, thick visible brushstrokes, rich glazed colours, soft dramatic light',
  },
  {
    id: 'ink-watercolour',
    label: 'Ink and watercolour',
    hint: 'Loose ink lines, soft washes',
    prompt: 'Loose ink line drawing with transparent watercolour washes, soft bleeding edges, light and airy colour',
  },
  {
    id: 'pixel-art',
    label: 'Pixel art',
    hint: 'Crisp retro pixels, limited palette',
    prompt: 'Detailed retro pixel art, crisp square pixels, limited colour palette, no anti-aliasing, no blur',
  },
  {
    id: 'comic-line',
    label: 'Comic-book line art',
    hint: 'Bold inks, flat colour, halftone',
    prompt: 'Bold comic-book line art, confident black ink outlines, flat bright colours, halftone dot shading',
  },
  {
    id: 'gouache-storybook',
    label: 'Gouache storybook',
    hint: 'Matte painted shapes, gentle texture',
    prompt: "Matte gouache storybook painting, opaque flat colour shapes, soft edges, gentle hand-painted texture",
  },
  {
    id: 'low-poly',
    label: 'Low-poly 3D',
    hint: 'Faceted shapes, flat shading',
    prompt: 'Low-poly 3D render, faceted geometric shapes, flat-shaded polygons, soft ambient light, clean simple colours',
  },
  {
    id: 'charcoal-noir',
    label: 'Charcoal noir',
    hint: 'Smudged black and grey, deep shadow',
    prompt: 'Smudged charcoal drawing, rough black and grey tones, deep shadows, strong contrast, grainy texture',
  },
  {
    id: 'cel-shaded',
    label: 'Cel-shaded, anime-inspired',
    hint: 'Clean outlines, hard-edged shading',
    prompt: 'Cel-shaded anime-inspired illustration, clean outlines, flat colour with hard-edged shadows, bright expressive colours',
  },
  {
    id: 'woodcut',
    label: 'Woodcut print',
    hint: 'Carved lines, two or three inks',
    prompt: 'Woodcut relief print, bold carved lines, two or three ink colours, visible wood-grain texture',
  },
  {
    id: 'coloured-pencil',
    label: 'Coloured pencil',
    hint: 'Soft hatching, layered colour',
    prompt: 'Coloured pencil drawing, soft hatched strokes, gentle layered colour, light paper grain',
  },
] as const satisfies readonly ArtStyle[]

export type ArtStyleId = (typeof ART_STYLES)[number]['id']

export const ART_STYLE_IDS = ART_STYLES.map((s) => s.id) as [ArtStyleId, ...ArtStyleId[]]

/** An explicit art style id (the "Default" option is the absence of one). */
export const ArtStyleIdSchema = z.enum(ART_STYLE_IDS)

/** The style for an id, or null (unknown ids, null and undefined all mean "Default"). */
export function artStyleById(id: string | null | undefined): ArtStyle | null {
  return (id && ART_STYLES.find((s) => s.id === id)) || null
}

/**
 * The adventure's `artStyle` line (part of every picture prompt and the picture's cache key):
 * the preset's own line for "Default", the chosen style's prompt otherwise.
 */
export function adventureArtStyle(presetArtStyle: string, styleId: string | null | undefined): string {
  return artStyleById(styleId)?.prompt ?? presetArtStyle
}
