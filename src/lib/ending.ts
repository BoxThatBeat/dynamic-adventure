import type { AdventureStats, EndingOutcome } from '@adventure/shared'

/**
 * Ending presentation shared by the end screen (M7) and the storybook's title page (M15): each
 * outcome's colours and one-line tone, and the end screen's numbers.
 */
export const ENDING_TONE: Record<EndingOutcome, { ring: string; title: string; line: string }> = {
  victory: { ring: 'border-amber-400/60', title: 'text-amber-200', line: 'You did it.' },
  bittersweet: { ring: 'border-violet-400/60', title: 'text-violet-200', line: 'It is over, and it cost something.' },
  tragedy: { ring: 'border-sky-400/50', title: 'text-sky-200', line: 'Not every story ends well.' },
  defeat: { ring: 'border-red-500/60', title: 'text-red-300', line: 'You fell for the last time.' },
}

/** The end screen's numbers, labelled (singular/plural). */
export function statItems(stats: AdventureStats): { value: number; label: string }[] {
  const plural = (n: number, one: string, many: string) => (n === 1 ? one : many)
  return [
    { value: stats.turns, label: plural(stats.turns, 'turn', 'turns') },
    { value: stats.rooms, label: plural(stats.rooms, 'place', 'places') },
    { value: stats.characters, label: 'met' },
    { value: stats.fights, label: plural(stats.fights, 'fight', 'fights') },
    { value: stats.crafts, label: plural(stats.crafts, 'craft', 'crafts') },
    { value: stats.deaths, label: plural(stats.deaths, 'death', 'deaths') },
  ]
}
