import { describe, expect, it } from 'vitest'
import { keyboardViewport } from '../hooks/useTranscript'
import { draftVia, keepDraft, type TapDraft } from './draft'
import { PHONE_MAX_SHORT_SIDE, PHONE_MAX_WIDTH, isPhoneViewport } from './phoneLayout'
import { sceneChange, sceneSignature, signatureKey, strongerCue } from './sceneCue'

describe('isPhoneViewport (M16: the one phone predicate)', () => {
  const phone = (width: number, height: number, coarse: boolean, screenShort?: number) => isPhoneViewport({ width, height, coarse, screenShort })

  it('any narrow window is a phone, finger or mouse', () => {
    expect(phone(390, 844, true)).toBe(true) // iPhone 14 upright
    expect(phone(360, 640, true)).toBe(true) // small Android
    expect(phone(320, 568, true)).toBe(true) // iPhone SE (1st)
    expect(phone(PHONE_MAX_WIDTH - 1, 900, false)).toBe(true) // narrow desktop window
    expect(phone(PHONE_MAX_WIDTH, 900, false)).toBe(false)
  })

  it('a phone held sideways is a phone when its screen is short and the pointer is a finger', () => {
    expect(phone(844, 390, true, 390)).toBe(true)
    expect(phone(932, 430, true, 430)).toBe(true) // the largest iPhones
    expect(phone(640, 360, true, 360)).toBe(true)
    expect(phone(844, 390, false, 390)).toBe(false) // a short desktop window keeps the wide layout
    expect(phone(1000, PHONE_MAX_SHORT_SIDE + 1, true, PHONE_MAX_SHORT_SIDE + 1)).toBe(false)
  })

  it('tablets and desktops are never phones, even when a keyboard makes the window short', () => {
    expect(phone(820, 1180, true, 820)).toBe(false) // iPad Air upright
    expect(phone(1180, 820, true, 820)).toBe(false) // and sideways
    expect(phone(744, 1133, true, 744)).toBe(false) // iPad mini
    expect(phone(1180, 420, true, 820)).toBe(false) // sideways with the on-screen keyboard shrinking the window
    expect(phone(1920, 1080, false, 1080)).toBe(false)
    expect(phone(1366, 768, true, 768)).toBe(false) // touch laptop
  })

  it('without screen information the window height decides; no size means no phone', () => {
    expect(phone(844, 390, true)).toBe(true)
    expect(phone(844, 390, true, 0)).toBe(true)
    expect(phone(0, 0, true)).toBe(false)
  })
})

describe('tap drafts (M16: a highlight puts its words in the input)', () => {
  const lever: TapDraft = { text: 'I examine the rusty lever', via: { kind: 'hotspot', hotspotId: 'lever' } }
  const rope: TapDraft = { text: 'I use the Rope on the rusty lever', via: { kind: 'use', itemId: 'item-1-rope', hotspotId: 'lever', tap: true } }

  it('sent as it was put in, the words are still the tap', () => {
    expect(draftVia(lever, 'I examine the rusty lever', null)).toEqual(lever.via)
    expect(draftVia(lever, '  I examine the rusty lever ', null)).toEqual(lever.via)
  })

  it('edited words are an ordinary typed turn', () => {
    expect(draftVia(lever, 'I examine the rusty lever closely', null)).toBeNull()
    expect(keepDraft(lever, 'I examine the rusty leve')).toBeNull()
    expect(keepDraft(lever, lever.text)).toBe(lever)
    expect(draftVia(null, 'anything', null)).toBeNull()
  })

  it('an item tap counts only while that item is still the one selected', () => {
    expect(draftVia(rope, rope.text, 'item-1-rope')).toEqual(rope.via)
    expect(draftVia(rope, rope.text, null)).toBeNull()
    expect(draftVia(rope, rope.text, 'item-2-torch')).toBeNull()
  })
})

describe('scene cue (M16: something worth a look happened behind the transcript)', () => {
  const at = (room: string, cast: string[], fight = false) => sceneSignature(room, cast, fight)

  it('a fight beats a new place beats an arrival; leaving and nothing are not cues', () => {
    expect(sceneChange(at('a', []), at('a', ['x']))).toBe('arrival')
    expect(sceneChange(at('a', []), at('b', []))).toBe('place')
    expect(sceneChange(at('a', []), at('b', ['x']))).toBe('place')
    expect(sceneChange(at('a', ['x']), at('a', ['x'], true))).toBe('fight')
    expect(sceneChange(at('a', []), at('b', ['x'], true))).toBe('fight')
    expect(sceneChange(at('a', ['x', 'y']), at('a', ['x']))).toBeNull()
    expect(sceneChange(at('a', ['x'], true), at('a', ['x'], false))).toBeNull()
    expect(sceneChange(at('a', ['y', 'x']), at('a', ['x', 'y']))).toBeNull()
  })

  it('the stronger cue is kept; signatures compare by content', () => {
    expect(strongerCue(null, 'arrival')).toBe('arrival')
    expect(strongerCue('arrival', 'place')).toBe('place')
    expect(strongerCue('fight', 'arrival')).toBe('fight')
    expect(strongerCue('place', null)).toBe('place')
    expect(signatureKey(at('a', ['y', 'x']))).toBe(signatureKey(at('a', ['x', 'y'])))
    expect(signatureKey(at('a', ['x']))).not.toBe(signatureKey(at('a', ['x'], true)))
  })
})

describe('keyboardViewport (M16: the transcript sits above the on-screen keyboard)', () => {
  it('follows a visual viewport shorter than the window (iOS keyboard), not one that fills it', () => {
    expect(keyboardViewport({ height: 844, offsetTop: 0 }, 844)).toBeNull()
    expect(keyboardViewport({ height: 500, offsetTop: 0 }, 844)).toEqual({ top: 0, height: 500 })
    expect(keyboardViewport({ height: 500.4, offsetTop: 120.6 }, 844)).toEqual({ top: 121, height: 500 })
  })

  it('leaves pinch zoom and missing support to the browser', () => {
    expect(keyboardViewport({ height: 400, offsetTop: 10, scale: 2 }, 844)).toBeNull()
    expect(keyboardViewport(null, 844)).toBeNull()
    expect(keyboardViewport({ height: 0, offsetTop: 0 }, 844)).toBeNull()
  })
})
