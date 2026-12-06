import { getPacing, tensionBand, type Adventure, type TensionBand } from '@adventure/shared'

/** The header's progress cue (M7): act number and title, tension in words, the finale flag. */

const ROMAN = ['I', 'II', 'III'] as const

export const TENSION: Record<TensionBand, { bars: number; colour: string; word: string }> = {
  calm: { bars: 1, colour: 'bg-sky-300', word: 'calm' },
  uneasy: { bars: 2, colour: 'bg-amber-300', word: 'uneasy' },
  tense: { bars: 3, colour: 'bg-orange-400', word: 'tense' },
  dire: { bars: 4, colour: 'bg-red-500', word: 'dire' },
}

export function progressLabel(adventure: Adventure): {
  act: string
  title: string
  tension: TensionBand
  finale: boolean
} {
  const act = adventure.outline.acts[adventure.act - 1]
  const ended = adventure.status === 'ended'
  const pacing = getPacing(adventure)
  return {
    act: ended ? 'The end' : `Act ${ROMAN[adventure.act - 1]}`,
    title: ended ? '' : (act?.title ?? ''),
    tension: tensionBand(adventure.tension),
    finale: !ended && (pacing.phase === 'resolution' || pacing.wrapUp),
  }
}
