# M1 — rules-engine

Read `.planning/README.md` first for decisions, architecture and protocol.

## Scope

**M1 — Rules engine (pure code).** In `shared/`: state types, tool-call zod schemas, seeded dice,
item classes (weapon, tool, consumable, key, misc) with attributes and tags (`sharp`, `flammable`,
`heavy`…), stat budgets by act, skill-check resolution, turn-based combat, trust arithmetic,
tension counter and act progression, hotbar capacity. *Done when:* thorough unit tests pass,
including rejected and clamped tool calls.

## Handoff

**Status: done** (commit on `build/find-your-own-adventure`). `npm run build`, `npm run lint`, `npm test` pass
(engine: 8 test files / 66 tests; root vitest 76 incl. client + shared, functions 14).

**Module map** — `shared/src/game/`, all re-exported from `@adventure/shared` (`game/index.ts`):
| File | Contents |
|---|---|
| `state.ts` | zod schemas + types: `Adventure`, `Room`, `Character`, `Item`, `StatBlock`, `Player`, `CombatState`, `Checkpoint`, `World` (adventure + `rooms` + `characters` maps), `Orientation`, enums (`PRESETS`, `ITEM_CLASSES`, `ITEM_TAGS`, `STAT_NAMES`, `CHARACTER_ROLES`, `ENDING_OUTCOMES`), `PLAYER_ID = 'player'` |
| `events.ts` | `ResolvedEventSchema` (discriminated union on `type`, every event has a plain-English `summary`), `ImageRequest`, `AssetTarget`, `Clamp`, `CallOutcome`, `REJECTION_CODES`, `imageRequestsOf()` |
| `turn.ts` | `TurnRecordSchema` for `turns/{n}` |
| `tools.ts` | `TOOL_SCHEMAS`, `TOOL_NAMES`, `TOOL_DESCRIPTIONS`, `toolDeclarations(names?)`, `parseToolCall()`, `ItemProposalSchema`, `StatsProposalSchema` |
| `engine.ts` | `applyToolCalls`, `startTurn`, `runTurn`, `applyPlayerAction`, `PlayerActionSchema`, `mergeResolutions`, `outcomeToFunctionResponse` |
| `world.ts` | `createAdventure`, `AdventureSetupSchema`/`FirstRoomSchema`, `ensureOrientation`, asset helpers (`assetIdAt`, `withAssetId`, `currentBackgroundTarget`, `currentSpriteTarget`), lookups (`currentRoom`, `charactersInRoom`, `playerDefense`, …) |
| `balance.ts` | every tunable number (budgets, pacing, trust, skill DCs, capacities) |
| `budgets.ts` | `clampItem`, `clampStats`, `clampDice`, `budgetFor(act)` |
| `trust.ts` | `trustTier`, `trustEffects` (price modifier, willingness, tone hint), `priceFor`, `applyTrustDelta` |
| `pacing.ts` | `getPacing(adv)` (directive + can-advance/can-end with reasons), `checkAdvanceAct`, `checkEnd` |
| `crafting.ts` | `recipePairKey(nameA, nameB)` (sorted slugs, `a__b`), `RecipeSchema` for `recipes/{pairKey}` |
| `rng.ts`, `dice.ts` | `seedRng(seed)`, `Rng` (sfc32, state = 4 uint32 in `adventure.rng`), `rollD20`, `rollDamage`, `DiceRollSchema`, `parseDice` |
| `util.ts` | `assertFirestoreSafe(value)` (throws on undefined / NaN / class instances / nested arrays), `slugify`, `cloneJson` |
| internal | `context.ts` (Ctx, `RuleRejection`), `effects.ts` (shared state transitions), `combat.ts` |

**Main API** (all pure; input world is never mutated; `opts = { orientation: 'portrait' | 'landscape' }` from the client):
```ts
createAdventure(setup: AdventureSetup, { ownerUid, preset, premise, artStyle, seed, nowMs, orientation, playerName? }) => { world, events }
startTurn(world, opts): Resolution                 // turn += 1, +3 tension, forces next act if overdue
applyToolCalls(world, calls: { name, args }[], opts): Resolution   // pass Gemini functionCalls as-is
runTurn(world, calls, opts): Resolution            // startTurn + applyToolCalls; outcome 0 = turn start
applyPlayerAction(world, action: PlayerAction, opts): Resolution   // drop | pick_up | swap_slots | consume | craft | combat_attack | combat_defend | combat_flee | combat_use_item
ensureOrientation(world, orientation) => { world, requests }       // device rotated outside a turn
interface Resolution { world; events: ResolvedEvent[]; rolls: DiceRoll[]; outcomes: CallOutcome[]; rejections: CallOutcome[];
                       changed: { adventure: boolean; rooms: string[]; characters: string[] } }
CallOutcome = { index, name, status: 'accepted'|'clamped'|'rejected', code, reason, clamps: Clamp[], eventIndices: number[] }
```
A rejected call has no effect (per-call snapshot/rollback). After the player dies or the story ends, the rest of the batch is
rejected with `superseded` / `adventure_over`. Unknown tools → `unknown_tool`, zod failures → `invalid_args` (unknown item tags
are dropped and reported as clamps rather than failing the call; `null` args are treated as omitted).

**Tools** (`toolDeclarations()` → `{ name, description, parameters }` ready for `GeminiProvider.generateText({ tools })`; `$schema`,
`additionalProperties` and safe-int bounds are stripped; all top-level objects, enums, no unions). From the plan: `move`,
`create_room`, `spawn_character`, `speak`, `give_item`, `take_item`, `use_item`, `attack`, `damage`, `scar_room`,
`alter_character_appearance`, `adjust_trust`, `advance_act`, `end_adventure`. **Added**: `skill_check` (attempt without an item),
`craft_item`, `heal`, `dismiss_character`, `update_character_memory` (M4), `adjust_tension`. Numeric args have loose shape bounds
only; the engine clamps instead of rejecting.

**Budgets by act** (`ACT_BUDGETS` in `balance.ts`; boss = role `boss`, act 2+, ×1.5 HP and +1 stat cap):
| | Act 1 | Act 2 | Act 3 |
|---|---|---|---|
| Character max HP | 12 | 22 | 34 (boss 51) |
| Character might/agility/wits | −2..2 | −2..3 | −2..4 |
| Character armour | 1 | 2 | 3 |
| Natural / weapon damage, max average | 4.5 (1d8) | 6.5 (1d12) | 8.5 (1d12+2) |
| Tool/consumable damage, max average | 2.5 | 2.5 | 3.5 |
| Weapon attack bonus | 1 | 2 | 3 |
| Item armour (misc/tool) | 1 | 2 | 3 |
| Consumable heal / uses | 6 / 3 | 10 / 3 | 15 / 3 |
| Item value | 25 | 60 | 150 |
| `damage` / failed-check damage | 4 | 6 | 9 |
| `heal` tool | 6 | 10 | 15 |
| Gold per call | 30 | 80 | 200 |
Player starts 20 HP, might/agility/wits +1, armour 0, unarmed 1d3, 10 gold; each act advance gives +4 max HP and a full heal.

**Rules summary**: attack = d20 + might (agility for `ranged`) + weapon bonus vs 10 + armour + agility (+best hotbar armour and +2
when defending for the player); damage = weapon dice + might (melee), crit doubles dice. Skill check = d20 + stat + 2 per helpful
tag the item has (max +4), −3 if helpful tags were named but the item has none, −2 per hindering tag, vs DC 5/8/12/15/18; nat 20/1
always succeed/fail; fragile items break on failing by 5+. Combat: initiative d20 + agility; between engine calls it is always the
player's turn (enemy turns run immediately); one player combat action per batch; max 3 enemies; flee = d20 + agility vs 10 + best
enemy agility, success moves back to the previous room. Death → restore checkpoint (taken on every room entry): position, HP =
max(checkpoint HP, half max), enemies of that fight heal fully, inventory kept; 3rd death ends the adventure (`defeat`). Pacing:
`advance_act` needs ≥7 (act 1) / ≥9 (act 2) turns in the act and tension ≥35/60, or ≥10/13 turns; forced after 13/16 turns;
`end_adventure` needs act 3, ≥4 turns in it and ≥25 turns total (any act from turn 50). Hotbar 8 fixed slots (`(Item|null)[]`),
overflow lands on the ground.

**Orientation** (coordinator change during M1): `Room.background = { prompt, scars: RoomScar[] (orientation-independent),
variants: { portrait: { assetId, scars: [{scarId, assetId}] } | null, landscape: … } }`. Hotspots carry `portrait` and
`landscape` rects (proposed coordinates apply to the client's orientation and are copied to the other); slots carry a position per
orientation with shared occupancy (portrait default: two front, two smaller behind). Only the client's orientation is generated;
any resolution whose current room lacks that variant emits `background` + replayed `room_scar` requests (chained parents).
`scar_room` emits one edit request per already-generated orientation. Background/scar requests carry `target.orientation` and
aspect `9:16`/`16:9`; sprites/icons have `orientation: null`. No resolution logic in shared.

**What M2 needs to know**
- Load the whole world (adventure doc + all rooms + all characters; capped at 40 rooms) into a `World`, call `runTurn` inside the
  transaction, write `adventure` and the docs listed in `changed`, and write a `TurnRecord` with `events`, `rolls`, `outcomes`.
  Run `assertFirestoreSafe` in tests. Firestore cannot update one array element, so rewrite whole docs.
- Seed: generate a random string server-side for `createAdventure`; the RNG state then lives in `adventure.rng`. Never roll elsewhere.
- Context for the prompt: `getPacing(adv)` (directive + why advance/end is blocked), `budgetFor(adv.act)`, `trustEffects(c.trust,
  c.hostile)` per present character, entity ids (`room-3-old-mill`, `char-7-guard`, `item-12-torch` — engine-generated).
- Multi-step calling: feed `outcomeToFunctionResponse(outcome, events)` back as the `functionResponse` (it includes new
  `roomId`/`characterId`/`itemId`), so the model can e.g. `create_room` then `spawn_character`. `spawn_character` always targets
  the current room, so create → move → spawn works in one batch.
- Narration: give the narrator only `events[].summary` (minus `image_requested`) plus rejected reasons; it must not invent results.
- Spawning a hostile character does not start combat; the model must call `attack` (ambush) or the player attacks.
- M3: consume `imageRequestsOf(events)`; compute the hash from kind/prompt/artStyle/orientation/parent asset id
  (`assetIdAt(world, request.parent)`), then `withAssetId(world, request.target, hash)` and persist.
- Saves (plan commit c52e4d3): `MAX_SAVES = 5` is exported from `shared/src/config.ts`. A save slot can show `adventure.title`,
  `preset`, `act`, `turn`, `updatedAtMs` (the engine never sets timestamps; M2 sets `updatedAtMs` on each write) and the current
  room's `currentBackgroundTarget(room, orientation)` asset as thumbnail. Every engine call returns the full new world, so
  auto-saving after each turn/craft/drop/combat action is one write of `adventure` + `changed` docs.
- M5: `applyPlayerAction({ kind: 'craft', itemIdA, itemIdB, result })` with the LLM's (or cached `Recipe`'s) result; key the cache
  with `recipePairKey` (also present on the `item_crafted` event).
- M6: combat UI drives `applyPlayerAction` combat kinds; `adventure.combat.order/turnIndex/round` and `attack` / `damaged` events
  with embedded `DiceRoll`s are the dice log. First drop to ≤50% HP auto-adds a `wounded` sprite variant.
