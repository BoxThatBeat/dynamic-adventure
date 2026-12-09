import { describe, expect, it } from 'vitest'
import { backgroundPrompt, iconPrompt, spritePrompt, variantEditPrompt, withoutBackdrop } from './prompts'

describe('image prompts', () => {
  it('drop backdrops the subject text names, so the flat key colour wins', () => {
    // From the real crafting call (2026-12-06).
    expect(withoutBackdrop('A heavy iron three-pronged hook attached to a coiled hemp rope, isolated on white')).toBe(
      'A heavy iron three-pronged hook attached to a coiled hemp rope',
    )
    expect(withoutBackdrop('A red potion bottle on a plain white background')).toBe('A red potion bottle')
    expect(withoutBackdrop('A lantern with a transparent background, glowing')).toBe('A lantern, glowing')
    expect(withoutBackdrop('A white wolf on black rocks')).toBe('A white wolf on black rocks') // not a backdrop
    const prompt = iconPrompt({ prompt: 'A brass key, isolated on white', artStyle: 'Painterly' }, 'magenta')
    expect(prompt).not.toMatch(/white/i)
    expect(prompt).toContain('#FF00FF')
  })

  it('M20: every sprite, icon and sprite-edit prompt asks for the subject alone (no scenery, ground, platform or shadow under it)', () => {
    const prompts = [
      spritePrompt({ prompt: 'A grizzled ferryman with a lantern', artStyle: 'Painterly' }, 'green'),
      iconPrompt({ prompt: 'A brass key', artStyle: 'Painterly' }, 'magenta'),
      variantEditPrompt({ prompt: 'his coat is torn and muddy' }, 'green'),
    ]
    for (const p of prompts) {
      expect(p).toMatch(/alone: no background objects, no scenery, no ground, floor, terrain, platform or pedestal, and no cast shadow beneath it/)
    }
    expect(prompts[0]).toContain('Only the character itself')
    expect(prompts[1]).toContain('Only the object itself')
    expect(prompts[2]).toContain('Only the character itself')
  })

  it('M20: a portrait background keeps open ground near the bottom, where the characters stand', () => {
    const p = backgroundPrompt({ prompt: 'A village gate', artStyle: 'Painterly', orientation: 'portrait' })
    expect(p).toContain('near the bottom of the picture (about 85% of the way down)')
    expect(p).not.toMatch(/40–50%|text panel/)
  })
})
