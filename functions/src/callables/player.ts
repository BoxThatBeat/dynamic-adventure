import { onCall, type CallableFunction, type CallableOptions, type CallableRequest } from 'firebase-functions/v2/https'
import { requirePlayer } from '../access/allowlist'

/** A callable handler that runs only for an invited, signed-in player; gets the caller's uid. */
export type PlayerHandler<Res> = (request: CallableRequest<unknown>, uid: string) => Promise<Res>

/**
 * Declare a player callable: `onCall` with the guest-list guard (`requirePlayer`) run first, so a
 * callable declared this way cannot forget it. Every exported callable except `ping` (health
 * check) and `getAccess` (which reports the guard's answer) must be declared with this;
 * `src/callables/guard.test.ts` calls every export as a stranger and fails if one gets through.
 */
export function playerCallable<Res>(handler: PlayerHandler<Res>): CallableFunction<unknown, Promise<Res>>
export function playerCallable<Res>(opts: CallableOptions, handler: PlayerHandler<Res>): CallableFunction<unknown, Promise<Res>>
export function playerCallable<Res>(a: CallableOptions | PlayerHandler<Res>, b?: PlayerHandler<Res>): CallableFunction<unknown, Promise<Res>> {
  const opts = typeof a === 'function' ? {} : a
  const handler = typeof a === 'function' ? a : b!
  return onCall<unknown, Promise<Res>>(opts, async (request) => handler(request, await requirePlayer(request)))
}
