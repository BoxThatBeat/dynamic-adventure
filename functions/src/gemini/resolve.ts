import { allowlistId, type KeyProblem } from '@adventure/shared'
import { getAuth } from 'firebase-admin/auth'
import { defineSecret } from 'firebase-functions/params'
import { allowlistMode, entryAdmits, freshEntry, notInvitedError, type Player } from '../access/allowlist'
import { BYOK_SECRET_NAME } from '../byok/crypto'
import { classifyCallError, redact } from '../byok/problems'
import { clearKeyProblem, loadKey, noteKeyTrouble, type KeyRecord } from '../byok/store'
import { adminApp } from '../firebase'
import { installDemoStoryteller } from '../game/demoStoryteller'
import { MockGemini } from './mock'
import { MockKeyView } from './mockKeys'
import { RealGemini } from './real'
import {
  GeminiError,
  type GeminiProvider,
  type ImageEditRequest,
  type ImageGenerateRequest,
  type ImageResponse,
  type ListModelsRequest,
  type ListModelsResponse,
  type MusicRequest,
  type MusicResponse,
  type TextRequest,
  type TextResponse,
  type TtsRequest,
  type TtsResponse,
} from './types'

/**
 * WHICH KEY PAYS (M18). The only way to get a Gemini provider in this codebase: every model call
 * — story turns (orchestrator, narrator, memories, the owed-cast call), new adventures, crafting,
 * storybooks, voices, pictures and themes — goes through one of
 *
 *   geminiForPlayer(player)    a callable, with the caller the guard let in (playerCallable);
 *   geminiForOwner(ownerUid)   background work for an adventure (picture and theme triggers):
 *                              decided by the adventure's owner, who is who it is made for;
 *   checkPlayerKey(apiKey)     the free list-models check of a key being submitted.
 *
 * The rule, the same everywhere (M19), decided from a FRESH read of the person's entry
 * (`fundingNow`, never the guard's cache, so a switch on the admin page changes who pays from the
 * very next model call): owner-funded → the owner's key (GEMINI_API_KEY; a stored key of theirs is
 * not used); approved for their own key → their stored, valid key and nothing else; anything else
 * (no entry, revoked since the guard ran) → nothing (an error, no call). A call already on its
 * way keeps the provider it was given: a switch never moves an own-key call onto the owner's key. The owner's key is read only in `ownerProvider()`
 * below, which is not exported: there is no other way to obtain a provider bound to it. A provider
 * bound to a player's key holds only that key, so its retries, the flash-lite fallback (both
 * inside RealGemini) and every error path stay on it: nothing here ever "falls back" to another
 * key. `src/gemini/resolve.test.ts` scans the sources so a second reader of GEMINI_API_KEY or a
 * `new RealGemini(` elsewhere fails the build's tests.
 *
 * Every provider handed out is wrapped (`BoundGemini`): errors are scrubbed of secrets and lose
 * their raw SDK cause before anyone can log or store them, and on a player's key they are read
 * (byok/problems.ts) into a KeyProblemError the callables turn into a friendly message.
 */

/** Secret names a function that makes model calls must declare (`secrets: MODEL_SECRETS`). */
export const MODEL_SECRETS = ['GEMINI_API_KEY', BYOK_SECRET_NAME]

/** Module-private on purpose: see the header. */
const ownerKey = defineSecret('GEMINI_API_KEY')

export type ProviderKind = 'real' | 'mock'

/**
 * GEMINI_PROVIDER=mock|real wins. Otherwise: mock inside the Functions emulator (no paid calls
 * during local development), real when deployed.
 */
export function resolveProviderKind(env: NodeJS.ProcessEnv = process.env): ProviderKind {
  const raw = env.GEMINI_PROVIDER?.trim().toLowerCase()
  if (raw === 'mock' || raw === 'real') return raw
  if (raw) throw new Error(`GEMINI_PROVIDER must be "mock" or "real", got "${raw}"`)
  return env.FUNCTIONS_EMULATOR === 'true' ? 'mock' : 'real'
}

/** What a provider is being built for: whose key, and the key itself. */
export interface Credential {
  payer: 'owner' | 'player'
  apiKey: string
}

/** Builds the provider that calls Gemini with exactly `credential.apiKey`. Replaceable in tests. */
export type Transport = (credential: Credential) => GeminiProvider

let mock: MockGemini | null = null
let demoInstalled = false

/** The shared MockGemini used whenever the provider kind is "mock". */
export function getMockGemini(): MockGemini {
  mock ??= new MockGemini()
  // Inside the Functions emulator the mock tells the demo story, so the game is playable locally.
  if (!demoInstalled && process.env.FUNCTIONS_EMULATOR === 'true') {
    installDemoStoryteller(mock)
    demoInstalled = true
  }
  return mock
}

let ownerReal: { key: string; provider: RealGemini } | null = null
/** keyId → provider (keyIds are random per stored key, so a replaced key never reuses one). */
const playerReal = new Map<string, RealGemini>()
const PLAYER_PROVIDER_CACHE_MAX = 200

const defaultTransport: Transport = (credential) => {
  if (resolveProviderKind() === 'mock') return new MockKeyView(getMockGemini(), credential.apiKey)
  return new RealGemini({ apiKey: credential.apiKey })
}

let transport: Transport | null = null

/** Test hook: every provider is built by `fn` (null restores the env-based default). */
export function setGeminiTransport(fn: Transport | null): void {
  transport = fn
  ownerReal = null
  playerReal.clear()
}

/**
 * Test hook (older suites): answer every call, whatever the key, with this provider (a MockGemini
 * still applies the key markers of mockKeys.ts). Null restores the default.
 */
export function setGeminiProvider(provider: GeminiProvider | null): void {
  setGeminiTransport(provider ? (c) => (provider instanceof MockGemini ? new MockKeyView(provider, c.apiKey) : provider) : null)
}

function build(credential: Credential, cacheId: string | null): GeminiProvider {
  if (transport) return transport(credential)
  if (resolveProviderKind() === 'mock') return defaultTransport(credential)
  if (credential.payer === 'owner') {
    if (!ownerReal || ownerReal.key !== credential.apiKey) ownerReal = { key: credential.apiKey, provider: new RealGemini({ apiKey: credential.apiKey }) }
    return ownerReal.provider
  }
  if (!cacheId) return defaultTransport(credential)
  let provider = playerReal.get(cacheId)
  if (!provider) {
    if (playerReal.size >= PLAYER_PROVIDER_CACHE_MAX) playerReal.clear()
    provider = new RealGemini({ apiKey: credential.apiKey })
    playerReal.set(cacheId, provider)
  }
  return provider
}

/** THE owner-key provider. Not exported: reachable only through the resolvers below. */
function ownerProvider(): GeminiProvider {
  const apiKey = ownerKey.value()
  return new BoundGemini(build({ payer: 'owner', apiKey }, null), { payer: 'owner', secrets: [apiKey] })
}

/** A free-tier key gets no pictures or music: after one refusal, skip those calls for this long. */
export const FREE_TIER_RECHECK_MS = 30 * 60 * 1000

function playerProvider(uid: string, record: KeyRecord, apiKey: string): GeminiProvider {
  const mediaBlocked = record.problem === 'free_tier' && record.problemAtMs !== null && Date.now() - record.problemAtMs < FREE_TIER_RECHECK_MS
  return new BoundGemini(build({ payer: 'player', apiKey }, record.keyId), {
    payer: 'player',
    uid,
    keyId: record.keyId,
    secrets: [apiKey],
    mediaBlocked,
    hadProblem: record.problem !== null,
  })
}

/** A model call on a player's own key failed because of the key (see KEY_PROBLEMS). */
export class KeyProblemError extends GeminiError {
  override readonly name = 'KeyProblemError'
  constructor(
    readonly problem: KeyProblem,
    message: string,
    /** No key is stored at all (removed while a call was on its way). */
    readonly missing = false,
  ) {
    super(message, 'api_error')
  }
}

/** The KeyProblemError behind `err` (directly or as a StorytellerError's cause), if any. */
export function keyProblemOf(err: unknown): KeyProblemError | null {
  for (let e: unknown = err, depth = 0; e && depth < 4; depth++) {
    if (e instanceof KeyProblemError) return e
    e = (e as { cause?: unknown }).cause
  }
  return null
}

/**
 * On whose key does this account play right now? Read fresh (uncached) from its entry: 'owner',
 * 'own', or null (no entry, or one tied to another account). Billing never trusts a cache.
 */
export async function fundingNow(uid: string, email: string): Promise<'owner' | 'own' | null> {
  const entry = await freshEntry(allowlistId(email))
  return entryAdmits(entry, uid) ? entry.funding : null
}

async function ownKeyProvider(uid: string, missing: string, refused: string): Promise<GeminiProvider> {
  const stored = await loadKey(uid)
  if (stored?.apiKey && stored.record.status === 'valid') return playerProvider(uid, stored.record, stored.apiKey)
  throw stored ? new KeyProblemError('invalid', refused) : new KeyProblemError('invalid', missing, true)
}

/**
 * The callable's player: owner-funded now → owner key; approved now → their own key only;
 * emulator bypass → their key if any, else the owner's (mock); access gone since the guard → refused.
 */
export async function geminiForPlayer(player: Player): Promise<GeminiProvider> {
  if (player.via === 'bypass') {
    const stored = await loadKey(player.uid)
    if (stored?.apiKey && stored.record.status === 'valid') return playerProvider(player.uid, stored.record, stored.apiKey)
    return ownerProvider()
  }
  const funding = player.email ? await fundingNow(player.uid, player.email) : null
  if (funding === 'owner') return ownerProvider()
  if (funding === 'own') return ownKeyProvider(player.uid, 'no Gemini key is stored for this player', 'the stored Gemini key was refused by Google')
  throw notInvitedError('not_invited', player.email)
}

/** Who a uid is, for background work that has no caller (the picture and theme triggers). */
export interface UidIdentity {
  email: string | null
  emailVerified: boolean
  google: boolean
}
export type UidIdentityLookup = (uid: string) => Promise<UidIdentity | null>

const authIdentity: UidIdentityLookup = async (uid) => {
  try {
    const user = await getAuth(adminApp()).getUser(uid)
    return { email: user.email ?? null, emailVerified: user.emailVerified, google: user.providerData.some((p) => p.providerId === 'google.com') }
  } catch (err) {
    console.warn('could not look up the adventure owner', { uid, error: err instanceof Error ? err.message.slice(0, 120) : 'unknown' })
    return null
  }
}

let uidIdentity: UidIdentityLookup = authIdentity

/** Test hook: replace the Firebase Auth lookup (null restores it). */
export function setUidIdentityLookup(fn: UidIdentityLookup | null): void {
  uidIdentity = fn ?? authIdentity
}

/**
 * Background work for an adventure: paid by its owner (`adventure.ownerUid`), looked up in Firebase
 * Auth (a verified Google address, as the guard requires) and decided like `geminiForPlayer`:
 * owner-funded now → owner's key; approved now → their own valid key; else (emulator bypass only)
 * the owner's mock; else a KeyProblemError and no call at all.
 */
export async function geminiForOwner(ownerUid: string): Promise<GeminiProvider> {
  const who = await uidIdentity(ownerUid)
  const funding = who?.email && who.emailVerified && who.google ? await fundingNow(ownerUid, who.email) : null
  if (funding === 'owner') return ownerProvider()
  if (funding === 'own') return ownKeyProvider(ownerUid, 'the adventure owner has no Gemini key stored', 'the player’s own Gemini key was refused by Google')
  if (allowlistMode() === 'bypass') {
    const stored = await loadKey(ownerUid)
    if (stored?.apiKey && stored.record.status === 'valid') return playerProvider(ownerUid, stored.record, stored.apiKey)
    return ownerProvider()
  }
  throw new KeyProblemError('invalid', 'the adventure owner no longer has access', true)
}

export type KeyCheck = 'ok' | 'invalid' | 'network'

/** Give the free list-models call this long before calling it network trouble. */
export const KEY_CHECK_TIMEOUT_MS = 10_000

/**
 * Check a submitted key with the free list-models call, on that key only (never a generation
 * call, never the owner's key). `invalid`: Google refused the key; `network`: Google could not be
 * asked properly (try again). Nothing about the key is logged.
 */
export async function checkPlayerKey(apiKey: string): Promise<KeyCheck> {
  try {
    await build({ payer: 'player', apiKey }, null).listModels({ timeoutMs: KEY_CHECK_TIMEOUT_MS })
    return 'ok'
  } catch (err) {
    const raw = err instanceof GeminiError && err.cause ? err.cause : err
    const trouble = classifyCallError(raw) === 'other' ? classifyCallError(err) : classifyCallError(raw)
    console.info('Gemini key check refused', { trouble })
    return trouble === 'invalid' || trouble === 'denied' || trouble === 'billing' ? 'invalid' : 'network'
  }
}

type Bill =
  | { payer: 'owner'; secrets: string[] }
  | { payer: 'player'; uid: string; keyId: string; secrets: string[]; mediaBlocked: boolean; hadProblem: boolean }

/**
 * Every provider handed out is one of these. On any error: a fresh GeminiError with a scrubbed
 * message and no `cause` (the raw SDK error may hold request details), keeping `code` and
 * `transient`; on a player's key, a KeyProblemError when the error was about the key, recorded on
 * the key record (an invalid key takes access away at once).
 */
class BoundGemini implements GeminiProvider {
  readonly kind: 'real' | 'mock'

  constructor(
    private readonly inner: GeminiProvider,
    private readonly bill: Bill,
  ) {
    this.kind = inner.kind
  }

  generateText(request: TextRequest): Promise<TextResponse> {
    return this.run('text', () => this.inner.generateText(request))
  }
  generateImage(request: ImageGenerateRequest): Promise<ImageResponse> {
    return this.run('media', () => this.inner.generateImage(request))
  }
  editImage(request: ImageEditRequest): Promise<ImageResponse> {
    return this.run('media', () => this.inner.editImage(request))
  }
  textToSpeech(request: TtsRequest): Promise<TtsResponse> {
    return this.run('text', () => this.inner.textToSpeech(request))
  }
  generateMusic(request: MusicRequest): Promise<MusicResponse> {
    return this.run('media', () => this.inner.generateMusic(request))
  }
  listModels(request?: ListModelsRequest): Promise<ListModelsResponse> {
    return this.run('text', () => this.inner.listModels(request))
  }

  private async run<T>(kind: 'text' | 'media', call: () => Promise<T>): Promise<T> {
    const bill = this.bill
    if (bill.payer === 'player' && kind === 'media' && bill.mediaBlocked) {
      throw new KeyProblemError('free_tier', 'pictures and music are not available on this key’s free tier (skipped; refused recently)')
    }
    let result: T
    try {
      result = await call()
    } catch (err) {
      throw await this.sanitise(err)
    }
    if (bill.payer === 'player' && kind === 'media' && bill.hadProblem) {
      bill.hadProblem = false
      await clearKeyProblem(bill.uid, bill.keyId)
    }
    return result
  }

  private async sanitise(err: unknown): Promise<GeminiError> {
    const bill = this.bill
    const message = redact(err instanceof Error ? err.message : String(err), bill.secrets).slice(0, 600)
    if (bill.payer === 'player') {
      const raw = err instanceof GeminiError && err.cause ? err.cause : err
      const fromRaw = classifyCallError(raw)
      const trouble = fromRaw === 'other' ? classifyCallError(err) : fromRaw
      if (trouble !== 'network' && trouble !== 'other') {
        await noteKeyTrouble(bill.uid, bill.keyId, trouble)
        return new KeyProblemError(trouble, message)
      }
    }
    const code = err instanceof GeminiError ? err.code : 'api_error'
    const transient = err instanceof GeminiError ? err.transient : false
    return new GeminiError(message, code, undefined, transient)
  }
}
