import type { GetAccessResponse } from '@adventure/shared'
import { createContext, useContext } from 'react'

/**
 * What <AccessGate> learned about the signed-in player (M18: how they got in, and a summary of
 * their own Gemini key, never the key itself), plus a way to ask again (after adding, replacing
 * or removing a key). Null outside the gate (tests that render screens on their own).
 */
export interface AccessInfo {
  access: GetAccessResponse
  recheck: () => void
}

export const AccessContext = createContext<AccessInfo | null>(null)

export function useAccess(): AccessInfo | null {
  return useContext(AccessContext)
}
