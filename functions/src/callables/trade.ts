import { TradeItemRequestSchema, tradeLine, type TradeItemResponse } from '@adventure/shared'
import { enforceRateLimit } from '../game/store'
import { playerCallable } from './player'
import { runCodeAction } from './turns'
import { parseInput } from './util'

/**
 * M21: buy from or sell to a trader in the room. Code only, like playerAction: the guard, a rate
 * limit (`trade`), the adventure's turn lock, then one transaction in which the rules engine
 * applies the trade (shared trade.ts: prices from balance.ts, gold through changeGold so the usual
 * notices and the M12 audit hold). No model call, no daily turn, and the story turn counter does not
 * move. A refused trade writes nothing and answers `status: 'rejected'` with the reason; a done one
 * writes one short log entry in code ("You buy Lamp Oil from Pedlar Quill for 6 gold.").
 */
export const tradeItem = playerCallable<TradeItemResponse>(async (request, uid) => {
  const input = parseInput(TradeItemRequestSchema, request.data)
  await enforceRateLimit(uid, 'trade')
  return runCodeAction(
    uid,
    input,
    input.action,
    (world) => {
      const line = tradeLine(input.action, world)
      return { text: line.input, narration: line.narration }
    },
    { themes: false },
  )
})
