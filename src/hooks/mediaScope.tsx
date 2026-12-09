import type { ReactNode } from 'react'
import { MediaScopeContext } from './mediaScopeContext'

/** Show this adventure's own pictures and themes inside (M17; see mediaScopeContext.ts). */
export function MediaScope({ adventureId, children }: { adventureId: string; children: ReactNode }) {
  return <MediaScopeContext.Provider value={adventureId}>{children}</MediaScopeContext.Provider>
}
