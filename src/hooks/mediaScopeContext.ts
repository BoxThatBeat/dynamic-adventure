import { createContext, useContext } from 'react'

/**
 * M17: every adventure keeps its own media (adventures/{id}/assets, …/themes). Components that show
 * pictures or play themes read them for the adventure in scope (MediaScope, mediaScope.tsx): the
 * game and storybook screens provide it for their adventure, each save card for its own. Outside a
 * scope nothing is read.
 */
export const MediaScopeContext = createContext<string | null>(null)

/** The adventure whose media this component shows (null outside any scope). */
export function useMediaScope(): string | null {
  return useContext(MediaScopeContext)
}
