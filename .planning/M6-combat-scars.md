# M6 — combat-scars

Read `.planning/README.md` first for decisions, architecture and protocol.

## Scope

**M6 — Combat, visible character state, scarred world.** Combat UI (turn order, HP, actions, dice
log) on top of the M1 engine; enemy stats generated at spawn within budgets; sprite edit variants
for wounds/armour/ageing; `scar_room` background edits that persist in the room's asset chain.

## Handoff

Done on `build/find-your-own-adventure` (commits b431926 engine/server, d87b071 + 98d88c5 integration tests,
f09c610 client, ff6243e browser-drive fixes). Build, lint, unit, rules and integration (3 runs) pass; browser drive at
390×844 and 1920×1080 against the emulators passed (also once with reduced motion).

### Combat rules (engine, `shared/src/game/combat.ts`, `engine.ts`)

- Between server calls it is always the player's turn. One player combat action per batch: `attack`, `defend`, `flee`,
  `use_item` (healing) or a `skill_check` for a creative move. A story turn in a fight with **no** combat action gets
  `applyCombatPass` (event `combat_passed`): the turn passes and the enemies swing anyway (`pipeline.ts`,
  `isPlayerCombatAction`). Free text can never stall a fight.
- Fights start only with an `attack` (orchestrator or player); spawning a hostile character does not start one.
- `attack` events carry `modifiers` (stat, weapon bonus) for the dice log.
- `make_peace {characterId, reason}`: hostile, non-boss, and only when a skill check succeeded this story turn
  (`adventure.checkSucceededTurn`). Sets hostile false, trust up to -40, removes them from the fight; last enemy → `combat_ended`
  outcome `truce`.
- Death: `player_died` + `checkpoint_restored` (room and HP from the checkpoint taken at the start of the story turn). After
  `MAX_DEATHS` (3) the adventure ends: `status: 'ended'`, `ending.outcome: 'defeat'`; further actions are `failed-precondition`.
- Defeated characters keep `slotId` but free the room slot (`freeSlot(…, keepPlace)`); the client draws them where they fell.

### Combat UI (client)

- `src/components/combat/CombatControls.tsx` (replaces M2's CombatPanel, in the story sheet): round, "Your turn" /
  "Enemies act…", player HP, turn order, target cards (radio group), "Attack X with Y" line, 4 big buttons. All buttons are
  direct `playerAction` calls (`combat_attack | combat_defend | combat_use_item | combat_flee`), no LLM call.
- `src/components/combat/CombatOverlay.tsx` (child of `<Scene>`): enemy HP plates above heads via `slotBox()`, clamped to the
  obscured insets; tap a plate (or the sprite, `targeting` mode in Scene) to target. Hit / crit / miss marks for the newest log
  entry, only for entries that arrive after the log loaded (`hooks/useFreshEntry.ts`, 1.6 s); sprite `hit-shake`. CSS in
  `index.css` (`.hit-float/.hit-flash/.hit-shake`, toned down under `prefers-reduced-motion`). Speech bubbles take
  `headLift={HP_PLATE_LIFT}` in a fight so they clear the plates.
- Pure helpers in `src/lib/combat.ts`: `activeEnemies`, `pickTarget` (chosen, else first), `attackWeapon` (selected hotbar item
  unless it heals → best weapon by average damage + bonus → bare hands), `healingItems`, `turnOrder`, `hitFeedback`,
  `deathNotice`, `combatEnding`, `spriteChain`, `firstReady`.
- Dice log (`components/game/DiceResults.tsx`): attack rows (d20, each modifier, total vs defence, Miss / Hit / Critical hit,
  damage dice "(dice doubled)", HP left), initiative, defend, pass, defeat + drops, stand down, flee roll, victory / got away,
  death, checkpoint. Names via `makeNameOf` (`lib/dialogue.ts`), "You" for the player.
- GameScreen state: `targetId`, selection is cleared whenever a fight starts or ends, the item detail panel is hidden during a
  fight for use-selections (the controls show what it does). Header: HP pill always, fight badge from `sm` up. GroundItems and
  PlayerPanel are replaced by the controls in a fight.
- After a fight: `FightOverCard` (victory / got away / they stand down, loot still on the ground with Take buttons),
  dismissed per log entry. Death with lives left: `DeathScreen` modal (room, HP, lives left).

### Variants and scars (rules and caps, `shared/src/game/balance.ts`)

- Recorded caps (unchanged): `MAX_SCARS_PER_ROOM = 6`, `MAX_VARIANTS_PER_CHARACTER = 6`.
- Paid (drawn) caps: `MAX_DRAWN_SCARS_PER_ROOM = 3`, `MAX_DRAWN_SCARS_PER_ADVENTURE = 8`,
  `MAX_DRAWN_VARIANTS_PER_CHARACTER = 3` (includes the automatic wounded variant; also bounds chain depth),
  `MAX_DRAWN_VARIANTS_PER_ADVENTURE = 12`. Past a paid cap the change is still recorded as text (`drawn: false`, no image
  request, clamp reason `drawn`), goes into the context, and the picture stays as it was. The auto wounded variant silently
  skips at the cap.
- **Base vs previous editing:** a new variant is an edit of the character's *current* sprite (parent = active variant, or
  the base), so changes accumulate (armoured, then wounded keeps the armour). Drift is bounded by the cap of 3. Variant key
  `base` switches back to the base sprite for free (no image). Asset hash includes the parent id, so caching stays correct.
- Scars: each drawn scar is an edit of the previous link of that orientation's chain; the other orientation replays the
  drawn scars lazily when first needed (`ensureOrientation`). The context shows "Room picture edits left (scar_room): N" and
  "appearance picture edits left: N"; prompts reserve scar_room for big permanent changes.
- Client: `Scene` follows the sprite chain (`spriteChain` → first ready link), and backgrounds/sprites cross-fade
  (`components/scene/CrossfadeImage.tsx`, reducer `lib/crossfade.ts`): the old picture stays until the new one has loaded.
  Fallen characters get `.sprite-fallen` (CSS only, `data-state="defeated"`, not tappable).

### What M7 needs

- **End screen hook:** `EndScreen` in `src/components/combat/CombatOutcome.tsx`, rendered by GameScreen when
  `adventure.status === 'ended'` (props: the ended `AdventureDoc`, `onReadStory`). Replace or extend it with the postcards /
  ending screen; `adventure.ending` has `outcome` (`victory | bittersweet | tragedy | defeat`), `summary`, `turn`. The sheet
  keeps a small "ended" card (`data-testid="ended-card"`) after the modal is closed.
- **Death / defeat states:** `player_died` (+ `checkpoint_restored` unless final) in the log entry; final defeat →
  `adventure_ended` event with outcome `defeat`. `deathNotice()` / `combatEnding()` in `lib/combat.ts` read them.
- **Key scenes for postcards** (all visible in the log as events with turn numbers): `combat_started` / `combat_ended`
  (victory, fled, truce), `character_defeated` (with drops), `peace_made`, `room_scarred` (drawn scars have a background asset
  per orientation in `room.background.variants[o].scars`), `appearance_altered` (variant asset in `character.sprite.variants`),
  `act_advanced`, `player_died`. Room background assets and sprite variant assets are reusable as postcard art without new
  generation.
- Not done: allies fighting alongside the player; enemies with their own items in hand beyond their stat damage; a separate
  enemy-turn animation (enemy attacks resolve in the same call and show as log rows plus marks).
