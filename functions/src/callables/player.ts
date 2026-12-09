import { onCall, type CallableFunction, type CallableOptions, type CallableRequest } from 'firebase-functions/v2/https'
import { requirePlayer, type Player } from '../access/allowlist'

/**
 * A callable handler that runs only for a signed-in player the guard let in (on the guest list,
 * or M18: with their own valid Gemini key); gets the caller's uid and the Player, which is what
 * `geminiForPlayer` needs to pick the key that pays for any model call.
 */
export type PlayerHandler<Res> = (request: CallableRequest<unknown>, uid: string, player: Player) => Promise<Res>

/**
 * Declare a player callable: `onCall` with the guest-list guard (`requirePlayer`) run first, so a
 * callable declared this way cannot forget it. Every exported callable except `ping` (health
 * check), `getAccess` (which reports the guard's answer) and the M18 key callables
 * (`setGeminiKey`, `removeGeminiKey`: how someone not yet let in gets in) must be declared with this;
 * `src/callables/guard.test.ts` calls every export as a stranger and fails if one gets through.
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
