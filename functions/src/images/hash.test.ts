import type { ImageRequest } from '@adventure/shared'
import { describe, expect, it } from 'vitest'
import { assetHash, assetKeyFor, normalisePrompt } from './hash'

const request = (over: Partial<ImageRequest> = {}): ImageRequest => ({
  kind: 'background',
  target: { owner: 'room', ownerId: 'room-1-gate', slot: 'background', key: null, orientation: 'portrait' },
  prompt: 'A misty village gate at dusk.',
  artStyle: 'Painterly storybook illustration',
  parent: null,
  transparent: false,
  aspectRatio: '9:16',
  ...over,
})

describe('asset hashing', () => {
  it('normalises case, spacing, quotes, Unicode forms and trailing punctuation', () => {
    expect(normalisePrompt('  A  Misty\tVillage   gate.  ')).toBe('a misty village gate')
    expect(normalisePrompt('the “Old” mill’s wheel!!')).toBe('the "old" mill\'s wheel')
    expect(normalisePrompt('ｆｕｌｌ width')).toBe('full width')
  })

  it('gives the same id for the same drawing regardless of who or where', () => {
    const a = assetHash(assetKeyFor(request(), null))
    const b = assetHash(assetKeyFor(request({ target: { owner: 'room', ownerId: 'room-9-other', slot: 'background', key: null, orientation: 'portrait' }, prompt: 'a misty  village gate at dusk' }), null))
    expect(a).toBe(b)
    expect(a).toMatch(/^[a-f0-9]{40}$/)
  })

  it('changes with kind, prompt, art style, aspect/orientation, transparency, parent and version', () => {
    const base = assetHash(assetKeyFor(request(), null))
    const variants = [
      assetHash(assetKeyFor(request({ prompt: 'a sunny gate' }), null)),
      assetHash(assetKeyFor(request({ artStyle: 'noir ink' }), null)),
      assetHash(assetKeyFor(request({ aspectRatio: '16:9' }), null)),
      assetHash(assetKeyFor(request({ transparent: true }), null)),
      assetHash(assetKeyFor(request({ kind: 'room_scar' }), null)),
      assetHash(assetKeyFor(request({ kind: 'room_scar' }), 'parent-a')),
      assetHash(assetKeyFor(request({ kind: 'room_scar' }), 'parent-b')),
      assetHash(assetKeyFor(request(), null), 999),
    ]
    expect(new Set([base, ...variants]).size).toBe(variants.length + 1)
  })
})
