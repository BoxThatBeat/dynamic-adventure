# M5 — items

Read `.planning/README.md` first for decisions, architecture and protocol.

## Scope

**M5 — Items, hotbar, crafting.** Hotbar above the input with item sprites (transparent), inspect,
drop/throw away, select-to-use; open-ended item use rolled against tags; crafting by combining two
hotbar items with LLM result clamped to budgets and cached in `recipes/`.

## Handoff

**Status: done.** It is in two commits plus a fix-up commit on `build/find-your-own-adventure`. These all pass:

- `npm run build`, `npm run lint`
- `npm test`: root 172 tests, functions 96
- `npm run test:rules`: 8 tests
- `npm run test:integration`: 26 tests, 8 of them new in `crafting.int.test.ts`. It was run 3 times on the final code and passed every time.

I drove the game in headless Chromium against the emulators, using the demo storyteller, at 390×844 (touch) and 1920×1080 (mouse). The script is `pw/m5.mjs` in the session scratchpad. It went through these steps:

1. Pick up the Coil of Rope from the ground tray.
2. Inspect it.
3. Use it on the hidden lever: arm with one tap and play with a second tap on touch; hover and click on desktop. A dice card appears.
4. Combine the Old Hatchet and the Coil of Rope into a Rope-bound Hatchet, which gets a new icon.
5. Drop the Tinderbox, with a confirmation step.
6. Search the room by free text with nothing selected.

The script checks that the page never scrolls sideways or downwards, that the input and the item panel stay on screen, and that slots are ≥ 40 px (they are 42 px on a phone and 52 px on desktop). There were no console errors.

The screenshots showed several problems, which are now fixed:

- On a phone, a selected item pushed the input off screen.
- The Drop confirmation wrapped onto a second line.
- A crafted item opened its panel over the craft's log entry.
- The fallback narration listed every ingredient twice.
- The demo search found an item even when the roll failed.

**Hotbar UI** (`src/components/items/`, `src/lib/hotbarSelection.ts`)
- `HotbarSelection` has four states: `idle`, `use{itemId}`, `combine{itemId, secondId}` and `move{itemId}`.
  - `tapSlot` is a pure function. It handles: select, deselect, switch, pick the second item while combining, and swap while moving or dragging.
  - `pruneSelection` drops ids that have left the hotbar.
  - GameScreen holds the state, and a successful use turn deselects the item.
- `Hotbar`:
  - 8 equal columns, up to 34rem wide. Sprites come from `ItemIcon`, which uses `useAsset`; while drawing it shows a class glyph with a shimmer, and if drawing failed it shows only the glyph.
  - A uses badge, keys 1–8 and Esc, and HTML5 drag-and-drop to swap slots.
  - On touch, the panel's **Move** sets `move` mode and the next tapped slot swaps. Every move sends the `swap_slots` action.
- `ItemPanel` sits inline above the hotbar.
  - **Use mode:** name, class and numbers, tags, description, and the buttons Drink/Eat/Use (only when `heal > 0`), Combine…, Move and Drop… ("Drop it here?", then Keep/Drop).
  - **Combine and move modes:** the panel explains what to tap next.
  - It sits in a shrinkable scroll box, so on short screens the hotbar and input stay visible.
- `GroundItems`: a tray of chips that pick an item up. The chips are disabled when the hotbar is full and during combat.
- `TurnInput`:
  - With an item selected, the placeholder is "What do you do with it?" and the label is "What you do with the X".
  - The "Using X" chip is still available but turned off in GameScreen (`itemChip={false}`), because the panel already shows the selection.
- `PlayerPanel` is reduced to status plus "Ways out". `StoryLog` now shows `DiceResults` for every entry: skill-check cards (die face, modifier, total vs DC, outcome, modifiers list) plus "X broke." / "X is used up." lines.

**Select-to-use** works through a new `TurnVia` member: `{kind:'use', itemId, hotspotId?, characterId?, tap?}`.
- Each way of using an item sends this via:
  - Typed text with an item selected (with `characterId` if you are talking to someone).
  - A hotspot tap with an item selected: the label becomes "Use X on lever" and the text is "I use the X on the lever" (`itemUseText`).
  - The character card's **Use X on Name** button.
- `resolveVia` returns null if the item has left the hotbar, so the turn plays as plain text. If the target is gone, the item is kept. A character beats a hotspot.
- The context's input section gets a line: `Using item: <id> "Name" (hotbar slot N) on hotspot …/on character …`. It asks for `use_item` "unless the input clearly asks for something else".
- `turnInputOf` records `input.item` (a new TurnRecord field, default null). A tap with a target records `kind:'hotspot'` with the target id in `ref`.
- Free text without a selection is unchanged.

**Open-ended use:**
- The orchestrator prompt has a "Using items" section covering: the DC table, helpful tags (+2 each, at most +4, −3 if improvised), hindering tags (−2), what fragile and consumable mean, which stat to pick, targets, and that improbable uses are rated hard or very hard rather than refused.
- The hotbar block in the context lists, for every item: class, tags, numbers and (truncated) description.
- The roll is the engine's existing `use_item` / `skill_check`. It reaches the narration through the events, and the client through `DiceResults`.

**Crafting** (`craftItems` callable, `functions/src/callables/crafting.ts`; model side in `functions/src/game/crafting.ts`)
1. **Claim transaction.** It checks owner, active status and the lock, that both items are in the hotbar, and that there is no combat. Then it reads `recipes/{recipePairKey(a, b)}`.
   - A cached result or refusal is applied right away, free: no quota and no model call.
   - On a miss, it takes 1 turn quota (`consumeQuotaTx`) and the turn lock (`kind 'action'`, input "Combine A and B").
2. **Model call**, outside any transaction: `proposeRecipe`, using the cheap text model with JSON schema, temperature 0.7 and one retry with the validation error.
   - On failure: release the lock, refund the quota, and throw `unavailable` with reason `storyteller_unavailable`. Nothing is written, so the ingredients are safe.
3. **Commit transaction.** It checks the lock token, reloads the world and reads the recipe again.
   - If a recipe exists now, it wins, which makes concurrent crafts deterministic.
   - Otherwise the new recipe is stored, then `applyPlayerAction({kind:'craft'})` runs.
   - Icons go through `prepareImageRequests`.
   - A TurnRecord is written: `kind 'action'`, `ref 'craft'`.
   - The lock is released.
   - Refusals and rejections (such as a full hotbar) store the recipe if it is new, write no log entry, and return `refused` / `rejected` with a narration line for a notice.
   - A best-effort `uses` increment follows.

A story-turn `craft_item` (typed "combine X and Y") follows the same cache through `CraftResolver` in the pipeline:
- A cached result replaces the model's proposal.
- A cached refusal rejects the call.
- A new pair returns `newRecipes`; `takeTurn`'s commit stores each one only if the doc is still missing.

**Recipe doc** (`RecipeSchema`, shared `game/crafting.ts`): `{pairKey, inputs[2], result: ItemProposal | null, refusal, source 'llm'|'turn', version, createdAtMs, uses}`. `usableRecipe` ignores docs with a different `RECIPE_VERSION`; bump it to invalidate every recipe. Clients can read recipes but not write them.

**Budget/caching rule:**
- The stored result is the **unclamped**, shape-checked proposal, minus the exit-unlock fields; `cacheableProposal` strips `unlocksExitId` / `unlocksRoomId`.
- Every use clamps it to the current act's `budgetFor(act)`, so one recipe gives a weaker item in act 1 than in act 3, and a cached act-3 result can never break act-1 budgets.
- Recipes are global per pair of *names* (slugs, sorted). The icon is shared through the asset cache, whose hash includes the art style, so the icon is shared only within a preset.
- Items received any other way (a gift, `give_item`, loot, finds) get an `item_icon` request whenever they have none. The same description and style hit the same asset.

**What M6 needs to know**
- In combat, the panel's Drink/Eat/Use sends `combat_use_item`; Combine and Drop are hidden or disabled; the ground tray is disabled. Weapons are already listed with damage and attack in the context and the panel.
- `DiceResults` only renders `skill_check` events. Attack and damage events carry `DiceRoll`s, so add cards for them there.
- The turn lock is shared with crafting (`kind 'action'`), so nothing new is needed for mid-combat races.
- `TurnRecord.input.item` exists for typed item use. Combat item use goes through `playerAction` and is not a turn.
