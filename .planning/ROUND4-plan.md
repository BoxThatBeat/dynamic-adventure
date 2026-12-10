# Round 4 — playtest feedback (M20–M22)

Branch `feature/playtest-round-4` (from master f768b1f). No deploy, no merge to master. Three milestones, one Opus
subagent each, in sequence. Standing rules: MockGemini + emulators only (never the real Gemini API); no secrets or real
e-mail addresses in the repo; everything the rules decide is decided in code, not by the model; old saves must keep
loading (new fields optional with defaults). Each agent: implement, add tests, run build + lint + unit + rules +
integration + e2e, append an "M2x" section to `.planning/NOTES-FOR-USER.md`, append a handoff here, commit (no push).

## M20 — fixes and scene polish
1. Remove the "A turn is being played in another window" message and its spinner everywhere it shows. The normal
   waiting message is enough. (If a real second-window conflict must be reported, it is an error toast on submit, not a
   loading state.)
2. Show an enemy's **defense** stat wherever its health/attack is shown (fight panel and any character card).
3. "Ways out": an exit leading to a room the player has already visited gets a small icon beside its name (with an
   accessible label such as "visited").
4. Phone transcript page: a button in an easy-to-reach spot near the bottom that returns to the scene; remove the
   top-right dropdown/chevron button that did this. Pull-down gesture may stay.
5. Character/enemy/item sprite prompts must state: the subject alone, no background objects, no scenery, no ground,
   floor, terrain, platform, pedestal or cast shadow beneath it. In the one place prompts are built; covers edits too.
6. Sprite placement: sprites currently stand too high. Characters must stand in the lower three quarters of the scene
   with their feet on a ground line near the bottom (where backgrounds draw ground); check desktop and phone, and that
   speech bubbles/hotspots still fit. Find what moved them (M10 enlarged sprites) and fix the anchor, not just an offset.
7. Death: the player wakes in the **previous** room (the one they came from), not the room they died in. With no
   previous room (the first room) they wake where they are. Rule in code: whenever the player enters or wakes in a room
   holding a living hostile enemy that was in a fight with them (or is hostile), the fight begins at once — so walking
   back in restarts it, and waking in the same room never leaves a hostile enemy standing idle. Enemies recover as today.
   Objective-failure "deaths" follow the same flow.
8. Bug: an item is shown as on the ground; clicking it does nothing to the inventory; clicking again answers "that
   didn't work, the item is not on the ground here". Reproduce (likely the item leaves the ground but the hotbar add
   fails or is skipped — full hotbar, duplicate id, used-hotspot marking, or the model-turn path vs. the code path),
   fix the root cause so pick-up is atomic (either in the hotbar and off the ground, or still on the ground with a clear
   reason such as "your hands are full"), and add a regression test.

## M21 — trading without the model, and a self-tidying hotbar
1. Buying and selling is UI + code only. A trader in the room offers a **Trade** control opening a trade panel: their
   wares with prices, the player's sellable items with what the trader pays, the player's gold. Buy/sell are callables
   resolved by the rules engine in one transaction; no model call, no turn quota spent; a code-written line goes into
   the transcript and the usual gold/item notices fire. Prices come from item value and trust, in `balance.ts`.
   Quest-critical items cannot be sold. Full hotbar → cannot buy, with a clear reason.
2. The storyteller no longer sells or buys: remove price/payment trading from its tools and prompt (gifts and quest
   rewards stay); typed "buy X" gets an in-fiction nudge and the trade panel remains the way. Trader stock still comes
   from the cast call. Works on phone layout (panel reachable from scene and transcript).
3. Hotbar: remove the "Move" option on a selected item. Whenever an item leaves the hotbar (used up, dropped, sold,
   given, crafted, worn) the items to its right shift left so there is never a gap. Migrate saves with gaps on load.

## M22 — wearable equipment
1. Items may be wearable: each has exactly one `slot` of head, chest, hands, fingers, legs, feet, and stat
   bonuses/properties (clamped to act budgets in code). The storyteller, cast call (trader stock) and crafting can
   produce them; anything described as clothing, armour or an accessory must carry a slot.
2. A selected wearable shows its slot and stats and an **Equip** button. Equipping is code only (callable, no model):
   it leaves the hotbar and goes to that slot; one item per slot; equipping into an occupied slot swaps (old one back
   to the hotbar). Bonuses apply to the player's effective stats (combat, checks, max health) while worn.
3. The "You" page shows a faded character figure with the six slots on it, what is worn in each, its stats, and
   **Remove** (back to the hotbar; refused with a reason when the hotbar is full). Effective stats show base + worn.
4. Worn items appear in the storyteller's context; they can be lost/taken only through engine rules. Old saves start
   with nothing worn.

## Handoffs

### M20 handoff (2026-12-09)

Built by the build agent; tested against MockGemini and the emulators only (no real Gemini call, no deploy, no push).

**What was built.**
1. "Another window" state removed (`src/screens/GameScreen.tsx`): no `otherTabBusy`, no message/spinner, input never
   disabled by a fresh lock (a lock older than the TTL still shows the abandoned note). Root cause: the callable answers
   before the listeners deliver its writes, and the scene gate holds the old snapshot through a scene load, so the
   client's own lock read as another window. A step now stays pending until `adventure.logSeq` passes the entry it
   wrote (`awaitSeq`, cap `SAVE_WAIT_MS` 10 s). `turn_in_progress` from any callable → warn toast, text kept.
2. Defence = `characterDefense` (10 + armour + agility) via `src/components/combat/DefenceBadge.tsx` on target cards
   (`CombatControls`), HP plates (`CombatOverlay`, aria-label "…, defence N"; plate 100–140 px), hostile name plates
   (`Scene.tsx`) and hostile character cards (`CharacterCard.tsx`).
3. `visitedRoomIds(adv)` (shared `world.ts`: firstVisits ∪ current/previous/checkpoint rooms); `PlayerPanel` adds a
   footprints `role="img" aria-label="visited"` to exit chips whose target is visited.
4. `TranscriptTopBar` lost its chevron (pull-down kept); new `SceneReturnButton` (`data-testid="scene-button"`,
   `data-cue`, label "Back to the scene[: cue]") rendered via a new `TurnInput` `leading` slot on phones (and beside
   the ended card's buttons).
5. `subjectAlone(subject)` in `functions/src/images/prompts.ts`, used by `spritePrompt`, `iconPrompt`,
   `variantEditPrompt`. Portrait `backgroundPrompt` asks for ground near the bottom (~85%). Asset ids/hashes unchanged;
   `ASSET_PIPELINE_VERSION` not bumped.
6. Portrait `DEFAULT_SLOTS` feet 0.5/0.5/0.46/0.44 → 0.86/0.86/0.82/0.80 (landscape unchanged); `CharacterSlotSchema`
   transform migrates stored default slots with portrait y ≤ 0.5 (`LEGACY_PORTRAIT_FEET_MAX`). `spriteBox` keeps feet
   ≤ 97% of the scene and above a bottom overlay (`layout.stage` = obscured insets, passed to `<Scene insets>`); a lifted
   group moves together and is shortened to ≥ 60% to clear the header (upright tablet). Hotspot guidance text updated
   (bands unchanged). Root cause: the portrait slots were tuned for the pre-M16 phone sheet covering the lower half;
   M16 made the picture full-screen, M10 grew sprites up from the same feet; ground/shadow drawn into sprites (5)
   added height.
7. `playerDies` wakes in `checkpoint.previousRoomId ?? adv.previousRoomId` (if it exists and differs), else in place;
   checkpoint reset to the wake room, `previousRoomId` cleared; `confrontHostiles(ctx, 'enter'|'wake')` in `combat.ts`
   called at the end of `enterRoom` and after waking (wake: player first, not a new encounter). Objective loss uses the
   same path.
8. Reproduced as the client race of item 1 (second tap on the stale room → "not on the ground here");
   fixed by the await-save. Engine hardening (`engine.ts`, `effects.ts`, `world.ts`, `functions/src/game/context.ts`):
   `HANDS_FULL` rejection before anything moves (code and model paths), "you are already carrying that", duplicate id
   re-id in `giveToPlayer`, `hotspotUsable` hides item hotspots whose item is gone (`[taken]` in model context).

**Deviations.** `closeJournal`/`closePlayer` `useCallback` deps now list their setters (the React Compiler lint
otherwise refused the bigger component); e2e `emptyScenePoint` now needs 16 px clear around the point (with sprites
lower, the first "empty" point was a 2 px gap between hotspots that Chromium's touch adjustment snapped onto a hotspot);
artStyle GOLDEN kept, the test strips exactly the M20 sentences before hashing; commit trailer uses the session's
attribution line.

**Tests updated legitimately.** shared `combat.test.ts` (wake in previous room), functions `m12.test.ts` (input order:
the playthrough fought instead of growing), integration `combat.int.test.ts` (wake in previous room, walking back
restarts the fight) and `crafting.int.test.ts` (HANDS_FULL reason), e2e `combat.spec.ts` (Pit Champion in the first
room: fight resumes after Get up), `GameScreen.test.tsx`/`GameScreen.phone.test.tsx` (mocks answer with an entry
already on screen), `Scene.test.tsx` (feet 0.86), `combat.test.tsx` (defence in card/plate text).
**New:** `shared/src/game/__tests__/m20.test.ts` (15), `src/screens/GameScreen.m20.test.tsx` (4), defence/visited/
scene-button/sceneLayout/prompts tests, e2e "M20: characters stand in the lower three quarters…" and "M20: a way
out back…" (both projects).

**Counts.** `npm test`: 545 / 59 files (root) + 380 / 33 (functions); `test:rules` 33; `test:integration` 121 / 14;
`test:e2e` 83 passed, 5 skipped (desktop runs of phone-only specs), no flakes on the final run. The M16 phone look test
failed 3/3 before the `emptyScenePoint` fix, passed after.

**Not verified.** Real Gemini images obeying the "alone, no ground" wording; how characters look over backgrounds made
before M20 (their drawn ground is around half-way); a real second window racing; real devices (tablet placement was
checked by unit maths and the e2e tablet viewport only).

### M21 handoff (2026-12-09)

Built by the build agent; tested against MockGemini and the emulators only (no real Gemini call, no deploy, no push).

**What was built.**
1. Code-only trading. `shared/src/game/trade.ts` (new): `TradeActionSchema` (buy/sell), `isTrader`, `tradeRefusal`,
   `buyRefusal`, `sellRefusal`, `tradeOffer` (what the panel shows, the same rules the engine applies), `buyFrom` /
   `sellTo` (gold through `changeGold` with kind `trade`; items through `giveToPlayer` / `removeFromHotbar` with the new
   `item_removed` cause `sold`; sold goods join the trader's inventory, capped by `MAX_CHARACTER_INVENTORY`) and
   `tradeLine` (the transcript line). Engine `PlayerActionSchema` gains buy/sell. Prices in `balance.ts` `TRADE`,
   `buyPercent`/`sellPercent`/`buyPrice`/`sellPrice`; `trust.ts` `priceFor`/`priceModifier` now delegate to them.
   Callable `tradeItem` (`functions/src/callables/trade.ts`, rate bucket `trade` 12/0.5 s) shares the new
   `runCodeAction` transaction helper with `playerAction` (`turns.ts`): owner/status/lock checks, rules, `TurnRecord`
   (input kind `action`, ref `buy`/`sell`), `logSeq + 1`, no turn counter change, no quota, no themes, no model call.
   `ClientPlayerActionSchema` refuses buy/sell (they go through `tradeItem` only).
   Client: `src/components/items/TradePanel.tsx` (modal z-40, above the phone transcript), shared
   `src/components/items/ItemDetails.tsx` (icon, name, class, `itemStats`, tags, description; also used by `ItemPanel`;
   M22 should add worn stats to `itemStats` and they show in both), a Trade button on `CharacterCard` and a Trade chip
   row in `PlayerPanel` (story sheet / phone transcript), `submitTrade` in `GameScreen` (pending until the saved entry
   arrives, like every step; refusals shown inside the panel).
2. The storyteller no longer trades. `give_item.price` and `take_item.payment` removed from the tool schemas;
   `RETIRED_TRADE_ARGS` in `tools.ts` makes `parseToolCall` refuse a call still sending one above 0. The engine refuses
   `give_item` of a peaceful trader's ware and `take_item` to a peaceful trader (unless a quest `deliver_item` names
   them). `TRADE_RULE` in `prompts.ts` (both profiles); `context.ts` lists a trader's wares as "bought only in the trade
   panel; never hand them over" with the buy price. Demo storyteller answers buy/sell/haggle to a merchant with
   `TRADE_NUDGE`; trader stock still comes from `spawn_character` (the cast).
3. Self-tidying hotbar: `compactHotbar` (`state.ts`), applied at the end of every engine step in `runOne` (so every
   way out of the hotbar is covered) and as a transform on `PlayerSchema.hotbar` (old saves with gaps are tidied on
   every read, client and server). Move button, move mode, `startMove` and `TapResult.swap` removed from the client.

**Deviations.** `swap_slots` kept: mouse drag-and-drop still swaps two items (drop onto an empty slot no longer offered;
an old client's Move still works and is then compacted). `HANDS_FULL` moved from `engine.ts` to `world.ts` (still
exported from the package). Old price/payment args refuse the whole call rather than being ignored. Selling for 0 is
refused. Trading does not change trust. A bought item without an icon still queues an icon picture job (not a model
text call). No extra client toast after a typed "buy" (the in-character answer and the visible Trade button do it).

**Tests updated legitimately.** shared `engine-tools.test.ts` (gifts carry no price; compaction slot positions),
`m12.test.ts` (trades through `applyPlayerAction`; long playthrough), `m13.test.ts` and `characters.test.ts` (buy/sell
through the code path; `buyPrice`/`sellPrice`); functions `characters.test.ts` (wares line), `m12.test.ts` (no `trade`
tool kind from the storyteller); client `items.test.tsx` (no Move; drag only onto an item), `interactions.test.tsx`
(card buttons now × Trade Talk Examine); e2e `player.spec.ts` (typed buy is a nudge, no gold moves), `items.spec.ts`
(no gap after a drop, no Move); integration `allowlist.int.test.ts` (`tradeItem` stranger input).
**New:** `shared/src/game/__tests__/m21.test.ts` (13), `functions/src/game/m21.test.ts` (3),
`src/components/items/trade.test.tsx` (4), `src/screens/GameScreen.m21.test.tsx` (2),
`functions/test/integration/trade.int.test.ts` (4), `e2e/trade.spec.ts` (1 test, both projects).

**Counts.** `npm test`: 564 / 62 files (root) + 389 / 34 (functions); `test:rules` 33; `test:integration` 125 / 15;
`test:e2e` 85 passed, 5 skipped (desktop runs of phone-only specs), no failures or flakes. Along the way: lint flagged 3
conditional expects and 3 untyped `vi.fn()` in new/updated tests (fixed); first integration run had 3 wrong test
expectations (entry number is the old `logSeq`, the lock answers `aborted`, the gold event is `player_changed`), fixed
in the test.

**Not verified.** The real model obeying `TRADE_RULE` (only MockGemini); real phones; the live `tradeitem` Cloud Run
invoker binding (nothing deployed).

### M22 handoff (2026-12-09)

Built by the build agent and tested against MockGemini and the emulators only (no real Gemini call, no deploy, no push).

**What was built.**
1. Wearable items. In `state.ts`, `ITEM_CLASSES` gains `armor`, `clothing` and `accessory` (`WEARABLE_CLASSES`).
   It also adds `WEAR_SLOTS` (head, chest, hands, fingers, legs, feet), an optional `Item.wear`
   `{ slot, armor, might, agility, wits, maxHp }` and an optional `Player.equipment` (six nullable slots; an absent one
   reads as nothing worn). `shared/src/game/wear.ts` (new, pure) holds `slotFor` (the slot word in the name before
   " of ", else the description, else the class default), `wornItems`, `carriedItems`, `itemBonus`, `wornBonus`
   (capped at `WORN_MAX`) and **`effectiveStats`**, the one base + worn function. It is used by combat (attack,
   initiative, flee), `skillCheck`, `playerDefense`, healing, `readPlayerStat`, the "You fell" restore, encounters, the
   storyteller context, the top HP bar and the You page.
   `balance.ts` adds `ActBudget.wear` and `WORN_MAX`. `budgets.ts` `clampItem` clamps the slot and bonuses (`clampWear`):
   it drops them from non-wearables, assigns a missing slot, reclassifies armour-tagged tool/misc items as `armor`,
   moves a wearable's armour from `attributes` into `wear`, and stops wearables from being single-use.
   The flat proposal fields are `slot` and `armor`, plus `mightBonus`, `agilityBonus`, `witsBonus` and `maxHpBonus`,
   on `ItemProposalSchema`, the trader `WareReplySchema` and the recipe result.
2. Equip/Remove as code actions. `shared/src/game/equipment.ts` (new) holds `equipItem` / `unequipSlot` (new event
   `item_worn`), `equipRefusal` / `unequipRefusal` (`HANDS_FULL`) and `wearLine`. Every changed number gets a
   `player_changed` event with the new kind `equipment`. After that, hp is capped at the effective maximum, so
   `auditPlayer` stays quiet. Engine `PlayerActionSchema` gains `equip { itemId }` and `unequip { slot }`, which run
   through the existing `playerAction` → `runCodeAction` (no model call, no quota, `logSeq + 1`, the turn counter does
   not change). `describeAction` uses `wearLine`. `requireHotbarItem` refuses worn items, so the story tools cannot
   take, use, give, sell or drop them. `has_item` gates and `findItemAnywhere` count worn items.
3. Model-facing. `WEAR_RULE` in `prompts.ts` covers both profiles. `context.ts` gets a "Worn" section, effective numbers
   with "(Worn things add: …)", a wearables act-limit line, and "The player wears: …" for the narrator. The trader prompt
   and parser in `cast.ts` and the crafting prompt in `crafting.ts` now handle wearables. In the demo storyteller,
   "wardrobe"/"clothes" gives a Leather Cap, a Felt Hat and a Copper Ring, the demo trader adds Padded Gloves, and the
   lurker drops a Shadow Hood.
4. Client. In `ItemPanel`, a selected wearable shows "Worn: head · Armour +1", a note on what it replaces, and an
   **Equip** button. `src/components/game/WornFigure.tsx` (new) draws a faded inline-SVG figure with six labelled,
   `aria-pressed` slot buttons, a detail panel (`ItemDetails` + **Remove**, disabled with the reason) and a hint for
   empty slots. It is rendered in `PlayerSheet`. `playerView` rows show base and worn ("Armour 1 (+1)"). In
   `GameScreen`, `submitWear` keeps the step pending until the save arrives (refusals show in the sheet), and the HP bar
   uses `effectiveStats`. `ItemIcon` gets armour, clothing and accessory glyphs.

**Bonus budgets.** Per item (`ActBudget.wear`; a point is 1 armour/might/agility/wits, or 2 max health):

| Act | Armour | Stat (each) | Max health | Points |
|-----|--------|-------------|------------|--------|
| 1   | 1      | 1           | 2          | 2      |
| 2   | 2      | 1           | 4          | 3      |
| 3   | 2      | 2           | 6          | 4      |

When an item is over its points, bonuses give way in this order: max health, wits, agility, might, armour. Everything
worn together is capped at `WORN_MAX` (armour 3, might/agility/wits 2 each, max health 8), which does not depend on the
act.

**Deviations.** No new callable: equip/unequip are `playerAction` kinds (the brief allowed this), so there is no
allowlist, NOTES access-table or invoker change. Equipping in a fight is allowed and free in the engine. The Equip
button itself appears outside fights, because the item panel gives way to the fight controls; Remove works in a fight.
Equipping never raises current hp (no heal exploit); removing caps it. Growth caps (`improvePlayer`) count the player's
own numbers, and the stat moves by delta so worn bonuses are untouched. Worn armour stacks with the best carried hotbar
armour. Items saved before M22 are not migrated: they stay non-wearable, and their carried armour still counts. An
armour-tagged tool/misc proposal is reclassified as `armor`, recorded as a clamp. An assigned slot is not recorded as a
clamp. `WORN_MAX` is not tied to the act (so an act change cannot silently shift numbers). Equipping into an occupied
slot puts the old item into the same hotbar slot, which works even with a full hotbar.

**Tests updated legitimately.** functions `cast.test.ts`: the demo trader now has 4 wares (Padded Gloves), plus a wear
assertion.
**New.**
- `shared/src/game/__tests__/m22.test.ts` (21)
- `functions/src/game/m22.test.ts` (8)
- `src/components/game/wear.test.tsx` (9)
- `src/screens/GameScreen.m22.test.tsx` (2)
- `functions/test/integration/wear.int.test.ts` (2)
- `e2e/equipment.spec.ts` (1 test, both projects)

**Counts.**
- `npm run build`: clean.
- `npm run lint`: clean.
- `npm test`: 596 / 65 files (root) + 397 / 35 (functions).
- `test:rules`: 33.
- `test:integration`: 127 / 16.
- `test:e2e`: 87 passed, 5 skipped (desktop runs of phone-only specs).

There were no failures or flakes in the full runs. Along the way, two test-only fixes:
- A too-strict regex in the new functions test (the prompt has "(also cloaks and amulets)" between slot names).
- A conditional early return in the fight test, rewritten so the enemy starts the fight.

The equipment and combat e2e specs also passed on their own before the full run.

**Not verified.**
- The real model obeying `WEAR_RULE`, giving sensible slots and bonuses, and not narrating around worn items (only
  MockGemini).
- Real phones and a real screen reader (only Playwright's phone project and the a11y names).
- Nothing was deployed.
