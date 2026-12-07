import { describe, expect, it } from 'vitest'
import { iconPrompt, withoutBackdrop } from './prompts'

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
})
