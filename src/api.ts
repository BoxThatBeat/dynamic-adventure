import {
  CALLABLES,
  CraftItemsResponseSchema,
  CreateAdventureResponseSchema,
  EnsureOrientationResponseSchema,
  OkResponseSchema,
  PingResponseSchema,
  PlayerActionResponseSchema,
  RetryAssetResponseSchema,
  SpeakLineResponseSchema,
  TakeTurnResponseSchema,
  TradeItemResponseSchema,
  UpdateSettingsResponseSchema,
  GetAllowancesResponseSchema,
  GetAccessResponseSchema,
  GetStorybookResponseSchema,
  RemoveGeminiKeyResponseSchema,
  SetGeminiKeyResponseSchema,
  RequestAccessResponseSchema,
  AdminListAccessResponseSchema,
  AdminDecideResponseSchema,
  AdminOkResponseSchema,
  AdminRevokeAccessResponseSchema,
  type AdminDecision,
  type AdminDecideResponse,
  type AdminListAccessResponse,
  type AdminOkResponse,
  type AdminRevokeAccessResponse,
  type Funding,
  type RequestAccessResponse,
  type RemoveGeminiKeyResponse,
  type SetGeminiKeyResponse,
  type GetStorybookRequest,
  type GetStorybookResponse,
  type GetAccessResponse,
  type GetAllowancesResponse,
  type CallableName,
  type CraftItemsRequest,
  type CraftItemsResponse,
  type CreateAdventureRequest,
  type CreateAdventureResponse,
  type DeleteAdventureRequest,
  type EnsureOrientationRequest,
  type EnsureOrientationResponse,
  type OkResponse,
  type PingRequest,
  type PingResponse,
  type PlayerActionRequest,
  type PlayerActionResponse,
  type RenameAdventureRequest,
  type RetryAssetRequest,
  type RetryAssetResponse,
  type TakeTurnRequest,
  type TakeTurnResponse,
  type TradeItemRequest,
  type TradeItemResponse,
  type SpeakLineRequest,
  type SpeakLineResponse,
  type UpdateSettingsRequest,
  type UpdateSettingsResponse,
} from '@adventure/shared'
import { httpsCallable } from 'firebase/functions'
import { reportIfNotInvited } from './access/notInvited'
import { functions } from './firebase'

/**
 * Typed wrappers around Cloud Functions callables. Responses are validated with the
 * shared zod schemas so a client/server contract drift fails loudly. A `not_invited` refusal
 * (the player was taken off the guest list mid-session) is also reported to <AccessGate>,
 * which then shows the not-invited screen; the error is still thrown to the caller.
 */
async function invoke<Req, Res>(name: CallableName, schema: { parse(data: unknown): Res }, request: Req, timeoutMs?: number): Promise<Res> {
  const call = httpsCallable<Req, unknown>(functions, name, timeoutMs ? { timeout: timeoutMs } : undefined)
  let result
  try {
    result = await call(request)
  } catch (err) {
    reportIfNotInvited(err)
    throw err
  }
  return schema.parse(result.data)
}

/** Story calls wait on the LLM; give them more than the SDK's 70 s default. */
const LLM_TIMEOUT_MS = 130_000

export const ping = (request: PingRequest = {}): Promise<PingResponse> => invoke(CALLABLES.ping, PingResponseSchema, request)

export const createAdventure = (request: CreateAdventureRequest): Promise<CreateAdventureResponse> =>
  invoke(CALLABLES.createAdventure, CreateAdventureResponseSchema, request, LLM_TIMEOUT_MS)

export const takeTurn = (request: TakeTurnRequest): Promise<TakeTurnResponse> =>
  invoke(CALLABLES.takeTurn, TakeTurnResponseSchema, request, LLM_TIMEOUT_MS)

export const playerAction = (request: PlayerActionRequest): Promise<PlayerActionResponse> =>
  invoke(CALLABLES.playerAction, PlayerActionResponseSchema, request)

/** M21: buy from or sell to a trader (code only: no model call, no daily turn). */
export const tradeItem = (request: TradeItemRequest): Promise<TradeItemResponse> => invoke(CALLABLES.tradeItem, TradeItemResponseSchema, request)

export const renameAdventure = (request: RenameAdventureRequest): Promise<OkResponse> =>
  invoke(CALLABLES.renameAdventure, OkResponseSchema, request)

export const deleteAdventure = (request: DeleteAdventureRequest): Promise<OkResponse> =>
  invoke(CALLABLES.deleteAdventure, OkResponseSchema, request)

export const ensureOrientation = (request: EnsureOrientationRequest): Promise<EnsureOrientationResponse> =>
  invoke(CALLABLES.ensureOrientation, EnsureOrientationResponseSchema, request)

export const retryAsset = (request: RetryAssetRequest): Promise<RetryAssetResponse> => invoke(CALLABLES.retryAsset, RetryAssetResponseSchema, request)

/** Crafting may ask the model on a recipe-cache miss: same timeout as story calls. */
export const craftItems = (request: CraftItemsRequest): Promise<CraftItemsResponse> =>
  invoke(CALLABLES.craftItems, CraftItemsResponseSchema, request, LLM_TIMEOUT_MS)

/** Voice clip for a line or narration already in the log (M8). */
export const speakLine = (request: SpeakLineRequest): Promise<SpeakLineResponse> => invoke(CALLABLES.speakLine, SpeakLineResponseSchema, request, 60_000)

/** Change player settings (M8); returns the complete stored settings. */
export const updateSettings = (request: UpdateSettingsRequest): Promise<UpdateSettingsResponse> =>
  invoke(CALLABLES.updateSettings, UpdateSettingsResponseSchema, request)

/** Today's allowances, read-only (M9 settings screen). */
export const getAllowances = (): Promise<GetAllowancesResponse> => invoke(CALLABLES.getAllowances, GetAllowancesResponseSchema, {})

/** Is the signed-in account on the guest list? Never throws for strangers (`allowed: false`). */
export const getAccess = (): Promise<GetAccessResponse> => invoke(CALLABLES.getAccess, GetAccessResponseSchema, {})

/**
 * M18: store (or replace) the player's own Gemini key. The key goes only into this one request
 * body (HTTPS); callers must not keep it anywhere afterwards. The answer never contains it.
 */
export const setGeminiKey = (key: string): Promise<SetGeminiKeyResponse> => invoke(CALLABLES.setGeminiKey, SetGeminiKeyResponseSchema, { key })

/** M18: delete the player's own Gemini key (they are then locked out unless on the guest list). */
export const removeGeminiKey = (): Promise<RemoveGeminiKeyResponse> => invoke(CALLABLES.removeGeminiKey, RemoveGeminiKeyResponseSchema, {})

/** M19: ask the owner for access (an optional note, shown to the admin as plain text). */
export const requestAccess = (note: string): Promise<RequestAccessResponse> =>
  invoke(CALLABLES.requestAccess, RequestAccessResponseSchema, note.trim() ? { note } : {})

/** M19, admin only (the server re-checks): pending requests and everyone with access. */
export const adminListAccess = (): Promise<AdminListAccessResponse> => invoke(CALLABLES.adminListAccess, AdminListAccessResponseSchema, {})

/** M19, admin only: approve (own key / owner's key) or decline a pending request. */
export const adminDecideRequest = (uid: string, decision: AdminDecision): Promise<AdminDecideResponse> =>
  invoke(CALLABLES.adminDecideRequest, AdminDecideResponseSchema, { uid, decision })

/** M19, admin only: "Plays on their own key" ↔ "Plays on my key (I pay)". */
export const adminSetFunding = (email: string, funding: Funding): Promise<AdminOkResponse> =>
  invoke(CALLABLES.adminSetFunding, AdminOkResponseSchema, { email, funding })

/** M19, admin only: take someone's access away (their stored key is deleted; adventures stay). */
export const adminRevokeAccess = (email: string): Promise<AdminRevokeAccessResponse> => invoke(CALLABLES.adminRevokeAccess, AdminRevokeAccessResponseSchema, { email })

/**
 * The finished adventure's storybook (M15). The first request has it written by the model (up to
 * a minute; a second request meanwhile waits for the same book), later ones return it at once.
 */
export const getStorybook = (request: GetStorybookRequest): Promise<GetStorybookResponse> =>
  invoke(CALLABLES.getStorybook, GetStorybookResponseSchema, request, LLM_TIMEOUT_MS)
