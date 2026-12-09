import type { GeminiProvider } from './types'

/**
 * Where a job gets its provider (M18): a fixed provider (unit tests), or a resolver called with
 * the adventure owner's uid once the job knows it (production: `geminiForOwner`, so the owner of
 * the adventure decides whose key pays). Resolved only right before the model call.
 */
export type GeminiSource = GeminiProvider | ((ownerUid: string) => Promise<GeminiProvider>)

export function providerFrom(source: GeminiSource, ownerUid: string): Promise<GeminiProvider> {
  return typeof source === 'function' ? source(ownerUid) : Promise.resolve(source)
}
