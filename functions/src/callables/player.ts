import { onCall, type CallableFunction, type CallableOptions, type CallableRequest } from 'firebase-functions/v2/https'
import { requireAdmin, requirePlayer, type Admin, type Player } from '../access/allowlist'

/**
 * A callable handler that runs only for a signed-in player the guard let in (on the guest list,
 * or M18: with their own valid Gemini key); gets the caller's uid and the Player, which is what
 * `geminiForPlayer` needs to pick the key that pays for any model call.
 */
export type PlayerHandler<Res> = (request: CallableRequest<unknown>, uid: string, player: Player) => Promise<Res>

/**
 * Declare a player callable: `onCall` with the guard (`requirePlayer`) run first, so a callable
 * declared this way cannot forget it. M19: every exported callable must be declared with this,
 * except `getAccess` (reports the guard's answer) and `requestAccess` (how an unapproved account
 * asks to be let in), the key callables (`requireMember`: an approved person adds their first key)
 * and the admin callables (`adminCallable`). `src/callables/guard.test.ts` and
 * `test/integration/allowlist.int.test.ts` call every export as an unapproved account and fail if
 * one gets through.
 */
export function playerCallable<Res>(handler: PlayerHandler<Res>): CallableFunction<unknown, Promise<Res>>
export function playerCallable<Res>(opts: CallableOptions, handler: PlayerHandler<Res>): CallableFunction<unknown, Promise<Res>>
export function playerCallable<Res>(a: CallableOptions | PlayerHandler<Res>, b?: PlayerHandler<Res>): CallableFunction<unknown, Promise<Res>> {
  const opts = typeof a === 'function' ? {} : a
  const handler = typeof a === 'function' ? a : b!
  return onCall<unknown, Promise<Res>>(opts, async (request) => {
    const player = await requirePlayer(request)
    return handler(request, player.uid, player)
  })
}

/** An admin callable's handler: runs only for the admin (re-checked from Firestore on every call). */
export type AdminHandler<Res> = (request: CallableRequest<unknown>, admin: Admin) => Promise<Res>

/**
 * Declare an admin callable (M19): `onCall` with `requireAdmin` run first (an `admin: true` entry
 * for the caller's verified address, read fresh on every call; never cached).
 */
export function adminCallable<Res>(handler: AdminHandler<Res>): CallableFunction<unknown, Promise<Res>> {
  return onCall<unknown, Promise<Res>>(async (request) => handler(request, await requireAdmin(request)))
}
