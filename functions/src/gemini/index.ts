export * from './types'
export { MockGemini, type MockTextReply } from './mock'
export { MockKeyView, mockKeyBehaviour } from './mockKeys'
export { RealGemini, type GenAIClientLike } from './real'
// M18: the old owner-key getter is gone. Providers come only from the resolver (resolve.ts):
// geminiForPlayer / geminiForOwner / checkPlayerKey decide which key pays for every call.
export {
  FREE_TIER_RECHECK_MS,
  KEY_CHECK_TIMEOUT_MS,
  KeyProblemError,
  MODEL_SECRETS,
  checkPlayerKey,
  geminiForOwner,
  geminiForPlayer,
  getMockGemini,
  keyProblemOf,
  resolveProviderKind,
  setGeminiProvider,
  setGeminiTransport,
  setUidIdentityLookup,
  type Credential,
  type KeyCheck,
  type ProviderKind,
  type Transport,
  type UidIdentity,
  type UidIdentityLookup,
} from './resolve'
