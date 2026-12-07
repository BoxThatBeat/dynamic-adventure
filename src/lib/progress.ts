import { getPacing, type Adventure } from '@adventure/shared'

/**
 * The header's progress cue (M7): act number and title and the finale flag. Tension is an
 * internal engine value and is never shown (M11 removed the tension meter).
 */

const ROMAN = ['I', 'II', 'III'] as const

export function progressLabel(adventure: Adventure): {
  act: string
  title: string
  finale: boolean
} {
  const act = adventure.outline.acts[adventure.act - 1]
  const ended = adventure.status === 'ended'
  const pacing = getPacing(adventure)
  return {
    act: ended ? 'The end' : `Act ${ROMAN[adventure.act - 1]}`,
    title: ended ? '' : (act?.title ?? ''),
    finale: !ended && (pacing.phase === 'resolution' || pacing.wrapUp),
  }
}
