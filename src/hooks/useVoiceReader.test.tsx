import { DEFAULT_SETTINGS, applySettingsPatch, type ResolvedEvent, type SettingsPatch, type TurnRecord } from '@adventure/shared'
import { act, renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { resetClipCache } from '../lib/audio/clipCache'
import { SettingsContext } from '../settings/settingsContext'
import { turnRecord } from '../test/fixtures'
import { useVoiceReader } from './useVoiceReader'

type SpeakReq = { kind: string; n: number; characterId?: string }
const speakLine = vi.fn<(req: SpeakReq) => Promise<unknown>>(async () => ({ status: 'ready', url: 'clip.mp3', cached: true, resetsAtMs: null }))
vi.mock('../api', () => ({ speakLine: (req: SpeakReq) => speakLine(req) }))

const spoke = (characterId: string, line: string): ResolvedEvent =>
  ({ type: 'character_spoke', summary: '', characterId, name: characterId, line, emotion: null, toneHint: '', to: 'player', toName: null }) as ResolvedEvent
const entry = (n: number, speakers: string[], over: Partial<TurnRecord> = {}) => turnRecord(n, { events: speakers.map((s) => spoke(s, `hi from ${s}`)), ...over })

function wrapper(patch: SettingsPatch = {}) {
  const settings = applySettingsPatch(DEFAULT_SETTINGS, patch)
  return ({ children }: { children: ReactNode }) => <SettingsContext.Provider value={{ settings, ready: true, error: null, update: async () => {} }}>{children}</SettingsContext.Provider>
}

type Props = { turns: TurnRecord[]; roomId: string; readOpening?: boolean }
function setup(initial: TurnRecord[], patch: SettingsPatch = {}, readOpening = false) {
  return renderHook((p: Props) => useVoiceReader({ adventureId: 'adv-1', turns: p.turns, ready: true, roomId: p.roomId, readOpening: p.readOpening }), {
    initialProps: { turns: initial, roomId: 'r1', readOpening },
    wrapper: wrapper(patch),
  })
}

beforeEach(() => {
  speakLine.mockClear()
  resetClipCache()
})

describe('useVoiceReader (M8 character voices)', () => {
  it('reads new lines in order, never the ones on screen when the save opened', async () => {
    const opening = entry(0, ['char-a'])
    const { rerender, result } = setup([opening])
    expect(result.current.enabled).toBe(true)
    await act(async () => {})
    expect(speakLine).not.toHaveBeenCalled()
    rerender({ turns: [opening, entry(1, ['char-a', 'char-b'])], roomId: 'r1', readOpening: false })
    await waitFor(() => expect(speakLine).toHaveBeenCalledTimes(2))
    expect(speakLine.mock.calls.map((c) => [c[0].kind, c[0].n, c[0].characterId])).toEqual([
      ['line', 1, 'char-a'],
      ['line', 1, 'char-b'],
    ])
  })

  it('direct actions are not read; narration only with its setting (and before the lines)', async () => {
    const { rerender } = setup([entry(0, [])], { voice: { narration: true } })
    await act(async () => {})
    rerender({ turns: [entry(0, []), entry(1, ['char-a'], { input: { kind: 'action', text: 'Drop', ref: 'drop', to: null, item: null } })], roomId: 'r1', readOpening: false })
    await act(async () => {})
    expect(speakLine).not.toHaveBeenCalled()
    rerender({ turns: [entry(0, []), entry(1, []), entry(2, ['char-a'])], roomId: 'r1', readOpening: false })
    await waitFor(() => expect(speakLine).toHaveBeenCalledTimes(2))
    expect(speakLine.mock.calls.map((c) => c[0].kind)).toEqual(['narration', 'line'])
  })

  it('muted or switched off: silent, no clips fetched', async () => {
    for (const patch of [{ audio: { muted: true } }, { voice: { characters: false } }] satisfies SettingsPatch[]) {
      const { rerender, result, unmount } = setup([entry(0, [])], patch)
      await act(async () => {})
      rerender({ turns: [entry(0, []), entry(1, ['char-a'])], roomId: 'r1', readOpening: false })
      await act(async () => {})
      expect(result.current.enabled).toBe(false)
      unmount()
    }
    expect(speakLine).not.toHaveBeenCalled()
  })

  it('over the daily cap: one calm note, and later lines are not fetched', async () => {
    speakLine.mockResolvedValueOnce({ status: 'daily_limit', url: null, cached: false, resetsAtMs: Date.UTC(2026, 11, 7) })
    const { rerender, result } = setup([entry(0, [])])
    await act(async () => {})
    rerender({ turns: [entry(0, []), entry(1, ['char-a'])], roomId: 'r1', readOpening: false })
    await waitFor(() => expect(result.current.limitNote).toMatch(/resting for today/))
    rerender({ turns: [entry(0, []), entry(1, ['char-a']), entry(2, ['char-b'])], roomId: 'r1', readOpening: false })
    await act(async () => {})
    expect(speakLine).toHaveBeenCalledTimes(1)
  })

  it('a brand-new adventure reads its opening; a bubble can play a line on demand', async () => {
    const { result } = setup([entry(0, ['char-a'])], {}, true)
    await waitFor(() => expect(speakLine).toHaveBeenCalledWith(expect.objectContaining({ n: 0, characterId: 'char-a' })))
    speakLine.mockClear()
    act(() => result.current.play({ key: '0:char-b', n: 0, characterId: 'char-b', name: 'B', text: 'x', emotion: null, toName: null }))
    await waitFor(() => expect(speakLine).toHaveBeenCalledWith(expect.objectContaining({ n: 0, characterId: 'char-b' })))
  })
})
