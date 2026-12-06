import { geminiApiKey } from '../config/secrets'
import { MockGemini } from './mock'
import { RealGemini } from './real'
import type { GeminiProvider } from './types'

export * from './types'
export { MockGemini, type MockTextReply } from './mock'
export { RealGemini, type GenAIClientLike } from './real'

export type ProviderKind = 'real' | 'mock'

/**
 * GEMINI_PROVIDER=mock|real wins. Otherwise: mock inside the Functions emulator (no paid
 * calls during local development), real when deployed.
 */
export function resolveProviderKind(env: NodeJS.ProcessEnv = process.env): ProviderKind {
  const raw = env.GEMINI_PROVIDER?.trim().toLowerCase()
  if (raw === 'mock' || raw === 'real') return raw
  if (raw) throw new Error(`GEMINI_PROVIDER must be "mock" or "real", got "${raw}"`)
  return env.FUNCTIONS_EMULATOR === 'true' ? 'mock' : 'real'
}

let override: GeminiProvider | null = null
let mock: MockGemini | null = null
let real: { key: string; provider: RealGemini } | null = null

/** The shared MockGemini instance used whenever the provider resolves to "mock". */
export function getMockGemini(): MockGemini {
  mock ??= new MockGemini()
  return mock
}

/**
 * The provider for this invocation. Call inside a function handler (not at module load):
 * the real provider reads the GEMINI_API_KEY secret, which only exists at runtime for
 * functions declared with `secrets: GEMINI_SECRETS`.
 */
export function getGemini(): GeminiProvider {
  if (override) return override
  if (resolveProviderKind() === 'mock') return getMockGemini()
  const key = geminiApiKey.value()
  if (!real || real.key !== key) real = { key, provider: new RealGemini({ apiKey: key }) }
  return real.provider
}

/** Test hook: force a provider (pass null to restore env-based selection). */
export function setGeminiProvider(provider: GeminiProvider | null): void {
  override = provider
}
