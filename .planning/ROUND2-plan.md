# Playtest round 2 — M12 to M15

Source: owner's feedback after playing two live adventures (2026-12-07). Branch
`feature/playtest-round-2` (off `master`). **No deploy, no push, no real Gemini calls** — the owner
will decide when this ships. Four milestones, run in order, one subagent each, each committed
separately. Standing principles: the model proposes and the code decides; all player-visible text
is in-fiction (M10 rule); mobile-first (390×844) plus desktop (1920×1080); old saves must still load.

Every milestone is done when `npm run build`, `npm run lint`, `npm test`, `npm run test:rules`,
`npm run test:integration` and `npm run test:e2e` pass with new tests for each item, a section is
appended to `.planning/NOTES-FOR-USER.md`, the handoff at the bottom of this file is filled in,
and the work is committed.

---

## M12 — Fair rules and the player character

1. **No silent changes to health, max health or gold.** The owner saw current *and* max health,
   and gold, change "randomly with no notice". First find every code path that changes
   `player.stats.hp`, `maxHp`, `gold` (known: act advance adds max HP and heals fully — **remove
   that**; also checkpoint restore, damage/heal tools, trades, quest rewards, consumables, stall
   easing…). Then enforce in the engine: (a) max HP and stats change **only** through item 2's
   tool or an equipped/used item effect with a stated reason; (b) every change to hp, max hp, gold
   or a stat emits an event the client shows as a short, clear notice with the cause ("−3 health:
   the falling beam", "+5 gold: the traveller's reward") — these notices are interface, so numbers
   are fine there; narration stays number-free. Add an engine invariant test: across a long mock
   playthrough, any turn-to-turn difference in these values is matched by a notice-bearing event.
2. **Earned stat growth.** New orchestrator tool (e.g. `improve_player`) to raise might / agility /
   wits / max health when the story earns it (training, a hard-won victory, a boon), with a
   required in-fiction reason; code clamps amount and frequency by act budget (constants in
   `balance.ts`). Nothing changes merely because the act changed. Shows a distinct "you grew
   stronger" notification.
3. **Player view.** A sheet (same accessibility standard as the journal) showing the character's
   name, health, might, agility, wits, armour, weapon damage, gold, lives, and a one-line plain
   explanation of what each stat does.
4. **Player name.** New-adventure screen gets a name input with a dice-icon button that picks a
   random name from built-in per-preset lists (no AI). Validated/sanitised server-side (length,
   characters), passed into the prompts as data, used wherever the player is named. Default if
   empty: a random one.
5. **Single-use items are used up.** When an item that is sensibly single-use is used (consumables
   already; also keys that stay in locks, thrown things, potions, food, a torch burnt out…), it
   leaves the hotbar. Decide the mechanism from the existing item model (e.g. an item `singleUse`
   flag set at creation by the storyteller and clamped by class, consumed by the engine on a
   successful — or any — use; pick and document). Quest-protected items (M11) stay protected until
   their step is done. Notice shown ("the vial is spent").
6. **Rejecting out-of-bounds input.** If the player's text is not a reply to a character or an
   action their character attempts — e.g. it declares the *result* of an action ("I pick the lock
   and find 100 gold"), narrates the world, or gives orders to the storyteller — the orchestrator
   calls a new tool (e.g. `reject_input`); the turn then changes nothing (no turn consumed, no
   tension, not counted against the daily turn quota if practical) and the client shows the toast
   **"Input rejected — please allow the storyteller to direct the story."** The orchestrator makes
   the call; the code guarantees a rejected turn has no other effects (other tool calls in the same
   reply are discarded). Attempts ("I try to pick the lock") must *not* be rejected — put clear
   examples of both in the prompt, and tests for the no-side-effects guarantee.
7. **Header layout.** Gold and lives move to the left of the health bar in the header; the Look
   button moves beside the Journal button; the player-view button lives with them.

## M13 — Longer, fuller adventures

1. **Twice as long, twice as many rooms.** Double the pacing targets (currently ~25–45 turns) and
   everything derived from them (act lengths, tension deltas so the arc still lands, quest debt
   deadlines, stall/rush thresholds, steps per act if appropriate), and make the story actually
   visit about twice as many distinct rooms (prompt guidance + whatever the engine can enforce,
   e.g. minimum rooms visited before an act can advance). Review daily caps and per-adventure image
   caps in `functions/src/config/limits.ts` so a full long adventure cannot hit them mid-story;
   report the new expected image count and cost per adventure in the notes.
2. **More options.** The owner wants more things to choose from each turn. Find what exists
   (hotspots, exit chips, reply button) and extend: more hotspots per room (aim 3–5 meaningful
   ones) and 2–3 exits where the fiction allows. **No suggested actions after turns** — the owner
   ruled them out explicitly: the player must keep creative freedom, so the game never proposes
   what to type. Options come only from what is *in the world* (things to interact with, ways to
   go, people to talk to). Must fit the phone layout without covering sprites.
3. **More enemies.** Two full games showed one merely threatening neutral. Add an engine-backed
   encounter budget per act (minimum hostile encounters, scaled by the act budgets, as a debt the
   storyteller owes just like quest debts, with engine fallback placement), and prompt guidance for
   variety (ambush, guard, beast, rival). Combat must stay winnable by the existing budgets.
4. **A trader in every adventure.** Guarantee at least one character who sells and buys (again as
   a debt with a deadline and engine fallback), with stock clamped to act budgets, so gold always
   has a use. Check the buy/sell flow is discoverable in the UI.

## M14 — Nothing half-loaded; dialogue, voice and music

1. **Story intro while the first scene loads.** The M10 loading screen shows the adventure's title
   and opening text (already produced by setup, before any image exists) for the player to read
   while pictures generate; then the game appears complete.
2. **Never a half-loaded state.** Audit every surface against the M10 scene gate. Known gap: the
   Fight controls appear before the scene and the enemy are rendered — combat UI must wait for the
   gate. Fix any other case found (journal/toasts over an unrevealed scene, ending screen, resume).
3. **Bubble waits for the voice.** With voice enabled, a character's speech bubble appears at the
   moment its audio starts (not before); if the clip fails or times out, the bubble appears
   anyway. With voice off, unchanged.
4. **No "More" on dialogue.** Speech text is always fully visible; the bubble grows upward as
   needed (scroll only as a last resort when it would exceed the scene), on phone and desktop.
5. **Themes: short, never looping, distinct.** Character themes play **once**, about **3 seconds**
   (a sting), with a clean fade — never loop. Make them specific to the character rather than the
   genre: build the Lyria prompt from the character's personality, role, mood and trust stance,
   choosing a distinct lead instrument / tempo / key feel per character (deterministic from the
   character so it is cacheable), and only lightly from the preset. Check Lyria's current docs for
   clip-length control; if it cannot produce 3 s, trim server-side and store only the short clip.
   Version the theme cache key so old long themes are not reused. Remove any now-pointless loop
   settings.
6. **Stale-chunk error.** "Failed to fetch dynamically imported module …/EndingFlow-….js" happens
   when a tab opened before a deploy requests a chunk that no longer exists. Handle
   `vite:preloadError` / failed lazy imports with one automatic reload (guarded against loops) and
   a friendly retry screen; make sure `index.html` is served `no-cache` and hashed assets immutable
   in `firebase.json`.

## M15 — Storybook replaces the postcard

1. **Remove the postcard feature** entirely: UI, canvas code, tests, docs, settings. (The bucket
   CORS config can stay if the storybook needs images cross-origin; otherwise note it is unused.)
2. **Storybook.** A button on the ending screen (and on finished saves in the saves list) that
   opens the adventure as a storybook: the LLM retells the adventure in prose, split into
   passages, with **every scene the player saw** (each visited room's picture, in visit order, in
   its final scarred state; current orientation) placed between the passages. New callable:
   builds the retelling from the turn log (chunked if long), returns structured passages keyed to
   rooms; validated; **generated once and cached** on the adventure, with a daily cap; in-fiction
   rule applies; no new image generation. Loading state follows the M14 no-half-loaded rule.
   Readable on a phone (vertical scroll, pictures full-width) and on desktop.

---

## Handoffs
(each implementer appends: what was built, constants, deviations, exact test counts)

### M12 handoff (2026-12-07)

Built on `feature/playtest-round-2` with the emulators, MockGemini and the demo storyteller only (no deploy, no push, no
real model). Owner-facing summary: `.planning/NOTES-FOR-USER.md`, section "M12".

**Bug hunt (item 1): causes of the unexplained changes**
1. `advanceAct` added `ACT_ADVANCE_MAX_HP_GAIN` (4) to max HP and healed fully, on chosen and forced act changes. Removed.
2. `giveReward` added quest gold with no event.
3. Trade gold (`give_item` price, `take_item` payment) appeared only in summaries.
4. The checkpoint restore set hp = max(checkpoint hp, ½ max). After an `objective_lost` death this can lower hp.
5. Failure damage and the `damage`/`heal` tools appeared only in the collapsed list; dice cards never showed failure damage.
6. Enemy blows on a combat pass appeared only in dice cards (hidden with dice off).
7. The header shows live numbers while the scene gate holds the entry back.
No client or functions code writes player numbers (checked with grep).

**What was built, per item**
1. *No silent changes*:
   - `player_changed` event `{stat, before, after, delta, cause, kind}` in `shared/src/game/events.ts`.
   - `setPlayerStat` / `changeGold` in `effects.ts`. All hp/gold/stat writes go through them: damage, heal, items, trade, rewards, restore and growth.
   - The engine audits every call (`engine.ts` `auditPlayer`):
     - an unannounced hp or gold change is announced with kind `story`;
     - an unannounced change to max HP or a stat is undone.
   - Client side:
     - `src/lib/notices.ts` turns the events into notice text, adding up repeats.
     - `useGameToasts` shows them as toasts.
     - `StoryLog` shows them as lines under each entry, always (not only with dice on).
     - The `combat-restore` and `item-lost` dice rows were replaced by notices.
   - Invariant tests:
     - `shared/src/game/__tests__/m12.test.ts`: 3 seeds × 150 random turns of tool calls plus combat passes.
     - `functions/src/game/m12.test.ts`: a demo playthrough through `runStoryTurn`.
     - Both check that every difference in hp, maxHp, gold, might, agility, wits and armor is matched by `player_changed` deltas, and that kind `story` never appears.
2. *Growth*:
   - The `improve_player` tool takes `{stat, amount?, reason}`; constants are in `GROWTH`.
   - Checks, in order:
     - a reason of at least 3 characters;
     - not in a fight;
     - the per-act count;
     - `minTurnsBetween`;
     - the amount clamped to the step;
     - refused at the cap, clamped to it below.
   - A max-HP growth also raises hp.
   - `player.growth[]` is stored, with a schema default of `[]` for old saves.
   - The context shows a `growthLine` saying what is still allowed. The narrator gets only growth changes ("You grow stronger: …").
   - The client shows a violet "You grew stronger" toast.
3. *Player view*:
   - `src/components/game/PlayerSheet.tsx` (dialog, focus trap, Escape, focus return) and `src/lib/playerView.ts`. The rows and explanations are in `STAT_EXPLAIN`.
   - It also shows the growth history.
4. *Name*:
   - `shared/src/game/names.ts` holds `PLAYER_NAMES`, `randomPlayerName` and `sanitisePlayerName`.
   - The sanitiser keeps letters, combining marks, space, `'`, `.` and `-`, and cuts to 24 characters.
   - The request accepts at most 60 characters (`MAX_PLAYER_NAME_INPUT`).
   - The callable sanitises the name. `createAdventure` uses the typed name, else the setup's name, else a random name seeded from its own RNG stream.
   - Prompts fence the name as `<player_name>` via `playerNameData`, which sanitises it again. `UNTRUSTED_INPUT_RULES` covers it.
   - `NewGameScreen` has a name field plus an icon-only dice button ("Pick a random name") that never repeats the current name.
5. *Single-use*:
   - `ItemProposal.singleUse` maps to `attributes.uses = 1` (`budgets.ts`). Weapons qualify only with the throwable or explosive tag.
   - `use_item` spends a use on every use for any limited-use item. A single-use key is spent when it unlocks.
   - `spendUse` never spends a quest-protected item, and protected healing items are refused.
   - Notice: "X is spent".
6. *reject_input*:
   - The engine handler always refuses the call; `pipeline.ts` handles it.
   - A valid `reject_input` in any round returns `rejectedTurn`: an empty resolution on the original world (earlier rounds are voided too), no narrator, no memory, no recipes.
   - Taps (hotspot, examine) and an invalid `reject_input` are answered "rejected" and the turn goes on.
   - `takeTurn` on a rejected result:
     - `releaseTurn(token, null)`;
     - refunds the quota;
     - writes nothing else;
     - returns `{n: null, turn, rejected: true}`.
   - `expectedTurn` stays valid for the next try.
   - The client toast says exactly "Input rejected — please allow the storyteller to direct the story." The text is kept, and a tapped hotspot is un-hidden.
   - The prompt bullet "Out-of-bounds input (reject_input)" has examples to reject and to allow.
   - The demo storyteller rejects `... and find ...`, `storyteller ...`, `skip to the ...` and `make me ...`.
7. *Header*:
   - The `player-status` cluster (gold, lives pips, heart and hp) sits in the header.
   - Look, Journal and You form one `tools` row in `PlayerPanel` (`sheet-tools`), and in `CombatControls` during a fight.

**Constants**:
- `GROWTH = { perAct {1:1,2:2,3:1}, minTurnsBetween 4, statStep 1, maxHpStep 4, statCap {1:2,2:3,3:4}, maxHpCap {1:24,2:30,3:34} }`.
- `PLAYER_NAME_MAX = 24`.
- `MAX_PLAYER_NAME_INPUT = 60`.
- Removed `ACT_ADVANCE_MAX_HP_GAIN`.
- `act_advanced.maxHpGain` is kept, defaulting to 0, for old records.

**Deviations / assumptions**:
- The setup's own `playerName` is still used before a random name.
- Taps are never rejected.
- A rejected turn keeps its rate-limit token spent, and the claim clears `lastError`.
- The checkpoint restore can still lower hp after a lost quest (announced).
- Rejected turns write no log entry.
- In tests, the functions fixture `demoWorld` passes `playerName: 'Traveller'` to keep the existing expectations.
- On a phone the header title truncates more ("The La…").

**Test counts (final run, all passing)**:
- `npm run build`: OK.
- `npm run lint`: clean.
- `npm test`:
  - client + shared: 430 tests in 49 files (was 405 in 47);
  - functions: 232 in 26 (was 222 in 25).
- `npm run test:rules`: 20.
- `npm run test:integration` ×3: 70 in 10 each time (was 68).
- `npm run test:e2e`: 60 (was 58; new `e2e/player.spec.ts` on phone and desktop).

### M13 handoff (2026-12-08)

Built on `feature/playtest-round-2` with the emulators, MockGemini and the demo storyteller only (no deploy, no push, no
real model). Owner-facing summary: `.planning/NOTES-FOR-USER.md`, section "M13".

**Approach: pacing profiles.**
- `adventure.pacingProfile` is `'long'` for new adventures (`createAdventure`). It is `'legacy'` for saves without the field (the zod default).
- `rulesFor(adv)` in `balance.ts` returns that profile's `pacing`, `debt`, `stall`, `growth`, `rooms`, `encounters` and `trader`.
- Every rule reads the profile through it: pacing, objectives, debts, growth, context and prompt.
- Legacy keeps the M12 numbers exactly and stages nothing new, so old saves finish on their old schedule.
- New adventure fields:
  - `encounters[]` (`{turn, act, by: story|engine}`, at most `MAX_ENCOUNTER_LOG` 60);
  - `firstVisits[]` (`{roomId, turn, act}`, at most 80).
  Both default to `[]`.

**What was built, per item**
1. *Twice as long, twice the places*:
   - Act lengths, forced changes, the ending window, tension per turn and the tension deltas were all halved or doubled together (`PACING`, below), so the tension arc lands at the same act boundaries over twice the turns.
   - Tension rises by a fractional rate: `tensionRise` adds floor(t·r) − floor((t−1)·r).
   - Places rule (`pacing.ts`):
     - `placesThisAct` counts the act's first visits;
     - `placesNeeded` is `ROOMS.minPerAct` (5 / 5 / 0), lapsing at `MAX_ROOMS`;
     - `checkAdvanceAct` refuses a chosen `advance_act` with a reason until the places are reached;
     - the forced act change ignores it (the M11 never-strand rule).
   - `openWayIfStuck` (engine `startTurn`): after `ROOMS.openWayAfter` (6) turns with no new place and too few places, the engine adds an unexplored exit to the current room ("A way onward you had not noticed before"; event `story_placed` what `way`).
   - The context shows "Places reached in act N: X of at least Y" and an EXPLORE nudge after `nudgeAfter` (4) turns.
   - The setup and orchestrator prompts get `pacingPrompt(profile)` (act ranges from the rules) and `LONG_STORY_GUIDANCE` (journey, danger variety, trade).
   - Growth spacing, debt deadlines and stall thresholds were re-derived (below).
2. *More options*:
   - The prompts ask for 3–5 hotspots per room (legacy: 2–4) and "2-3 ways out in all, the way back included". They also say "never push them with menus or lists of options". `MAX_HOTSPOTS_PER_ROOM` is 10 → 5 (the schema maximum).
   - `arrangeHotspots` (`world.ts`) lays out every created room's hotspots:
     - inside the tappable band and the new `HOTSPOT_SIDE_MARGIN` (x 0.1–0.9; phones and the desktop scene with the log open crop about 9–10 % per side of the picture);
     - at least `HOTSPOT_GAP` apart (a hard rule: any clear spot beats any clashing one, and a hotspot shrinks towards `HOTSPOT_MIN_SIZE` if no clear spot fits its size);
     - then nearest to the proposal, lightly pushed off the front sprite zones.
   - Sprites draw above hotspots (as before).
   - Look mode (`HotspotLayer.tsx`) puts each short label inside its own box at the top, so stacked hotspots on a phone can no longer collide.
   - No suggested actions were added anywhere.
3. *More enemies*:
   - `ENCOUNTERS.dueTurns` (act 1: turns 6, 12; act 2: 5, 11, 16; act 3: 4, counted into the act) is a fight debt in `debts.ts`.
   - Any started fight pays it (`recordEncounter` in `combat.ts`, also for a first blow that kills outside combat).
   - The context lists it under "## Story debts" with a variety hint (ambush, guard, beast, rival; one suggested kind per fight) and the rule "not someone a quest needs".
   - Once overdue by the grace turns, `placeOverdueDebts` → `stageEncounter` starts a fight itself (by `engine`):
     - with a hostile already present, or else a fixed per-preset foe (`ENGINE_FOES[preset][kind]`, cache-friendly prompts);
     - stats from a small table (act 1: 5 HP, 1d4; act 2: 8 HP, might 1; act 3: 10 HP, armour 1).
   - It waits while:
     - the player is below 75 % health;
     - the player is on the last life;
     - the story is at or past the soft limit;
     - a hostile character a quest needs is present.
   - M11 quest protection holds: the engine never makes a needed character the foe, and fights gate nothing.
   - Winnability is a test: 60 seeds × 3 acts against a starting player with a short sword, ≥ 95 % wins, ≤ 5 % deaths.
4. *A trader*:
   - `TRADER.dueTurns` (act 1 turn 8, act 2 turn 6, none in act 3) is a debt paid by any merchant character.
   - Overdue, the engine places a fixed per-preset pedlar whose stock is clamped to the act budget.
   - Client:
     - `CharacterCard` shows a merchant's wares ("Wares · buys goods too", up to 5 items with `priceFor` prices, "and N more"). It is information only; there are no buy buttons.
     - Buying and selling stay typed or spoken.
     - The M12 gold notices show (e2e checks the sell notice).
   - The exit chips gained `data-testid="exit-chip"`.
5. *Cost*: see below and the NOTES.
6. *Old saves*:
   - A save without the M13 fields parses as legacy with empty logs.
   - It plays and ends on the old schedule with nothing staged (shared test and an integration test that deletes the fields in Firestore).
7. *Schemas*: no tool schema changed shape (the `story_placed` event is new; the tools stay flat). All new state is zod-validated.

**Constants (old → new; old values kept as `LEGACY_*` for old saves)**
- `PACING` acts (minTurns / relaxAfter / forceAfter):
  - act 1: 7 / 10 / 13 → 14 / 20 / 26;
  - act 2: 9 / 13 / 16 → 18 / 26 / 32;
  - act 3: minTurns 4 → 8.
- `PACING` story length and tension:
  - `minTotalTurnsToEnd` 25 → 50; `softTurnLimit` 40 → 80; `forceEndTurn` 45 → 90; `hardTurnLimit` 50 → 100;
  - `tensionPerTurn` 3 → 1.5;
  - deltas (combat started / enemy defeated / fled / skill failure / skill success / died / per hp lost): 8 / −6 / 4 / 3 / −2 / 5 / 0.5 → 4 / −3 / 2 / 1.5 / −1 / 3 / 0.25.
- Quests and growth:
  - `DEBT` primary 5 / 6 / 3 → 10 / 12 / 6, secondary 4 → 6, grace 2 → 3;
  - `STALL` 4 / 7 → 7 / 12;
  - `GROWTH.perAct` 1 / 2 / 1 → 2 / 3 / 2, `minTurnsBetween` 4 → 6;
  - `PRIMARY_GATES_PER_ACT` 2 → 3.
- New: `ROOMS` {minPerAct 5 / 5 / 0, nudgeAfter 4, openWayAfter 6}; `ENCOUNTERS`; `TRADER`; `MAX_ENCOUNTER_LOG` 60; `HOTSPOT_SIDE_MARGIN` 0.1.
- Hotspots and drawn edits: `MAX_HOTSPOTS_PER_ROOM` 10 → 5; `MAX_DRAWN_SCARS_PER_ADVENTURE` 8 → 12; `MAX_DRAWN_VARIANTS_PER_ADVENTURE` 12 → 16.
- `limits.ts`: `DAILY_IMAGE_LIMIT` 60 → 100; `DAILY_TTS_LIMIT` 200 → 300; `MAX_THEMES_PER_ADVENTURE` 5 → 8. `DAILY_TURN_LIMIT` (300) and `DAILY_MUSIC_LIMIT` (10) are unchanged.

**Measured** (demo storyteller through `runStoryTurn`, `functions/src/game/longAdventure.test.ts`, about 3 s):

| Player | Long profile | Legacy profile |
|---|---|---|
| Mixed (look, walk, talk, search, trade, push) | 56 turns, 12 places; 3 story fights + 2 engine fights; victory | 32 turns, 7 places |
| "finish" every turn | 50 turns, 11 places, 6 fights | 25 turns, 4 places |

- A storyteller that never calls a tool: the trader is placed; 6 engine fights; acts forced; a bittersweet end at turn 90.
- A player who never leaves the first room is offered ways on; the story still ends.
- Earlier, 4 presets × 3 seeds all gave 56 turns and 15–16 rooms (vs 32 / 8).
- Integration full playthrough (`endings.int.test.ts`): turn 50–80, ≥ 10 rooms, ≥ 3 fights, a merchant.

**Cost** (at ~$0.034 per picture):
- A typical long adventure makes about 72 new pictures (~16 backgrounds, ~16 sprites, ~25 icons, ~3 scars, ~12 looks), ≈ $2.45.
- A heavy one makes about 98, ≈ $3.33.
- An M12-length one made about 36, ≈ $1.22.
- The demo playthrough requested 21 distinct pictures in 56 turns, but the demo reuses prompts.
- The engine's foes and pedlar use fixed prompts per preset, so they are usually cache hits.
- The 100-picture daily cap fits one heavy long adventure (≈ $3.40 a day worst case per player).

**Deviations / assumptions**
- The demo's mixed player reaches about 1.7× the old places, not 2×; the eager player reaches 2.75×.
  - The engine guarantees at least 10 places across acts 1–2 (5 + 5), not a doubling for every player style.
  - Act 3 has no places minimum, so the finale is not held up.
- Engine fights wait while the player is hurt or on the last life, so a player who never heals may meet fewer engine fights than are owed. The debt is then simply dropped at the act's end, and nothing is gated on it.
- The trader and fights are debts with fallbacks, but neither gates an act or the ending.
- The wares list on the character card is information only (no buy button), to avoid anything that reads like a suggested action.
- The portrait tappable band still runs partly under the story sheet (pre-existing).
- A forced act change still waives a step already true (pre-existing M11 behaviour).

**Test counts (final run, all passing)**
- `npm run build`: OK.
- `npm run lint`: clean (0 warnings, 0 errors).
- `npm test`:
  - client + shared: 454 tests in 50 files (was 430 in 49);
  - functions: 240 in 27 (was 232 in 26).
- `npm run test:rules`: 20.
- `npm run test:integration` ×3: 71 in 10 each time (was 70).
  - An earlier set of three runs failed once: `objectives.int.test.ts` gave act 1 only 12 "onward" turns, and a dice fight made act 1 run longer than that.
  - The loop is now bounded by the forced act change; the three runs after the fix all passed.
- `npm run test:e2e`: 62 (was 60; new M13 scene test on phone and desktop).
  - One earlier full run failed on the phone: in `player.spec.ts` the pedlar's speech bubble covered his figure. The test now dismisses the bubble first; the next full run gave 62 passed.
- Screenshots looked at (5 hotspots, 3 exits):
  - phone 390×844: all outlines whole, apart, labels inside;
  - desktop 1920×1080 with the log open: apart and labelled, but the two outer boxes touch the picture's edge (about 10.4 % cropped per side against the 10 % margin).

### M14 handoff (2026-12-08)

Built on `feature/playtest-round-2` with the emulators, MockGemini and the demo storyteller only (no deploy, no push, no
real model; Lyria's public documentation was read). Owner-facing summary and the full audit table:
`.planning/NOTES-FOR-USER.md`, section "M14".

**What was built, per item**
1. *Intro on the loading screen* (`LoadingScreen.tsx`, `GameScreen.tsx`, `src/lib/newGame.ts`):
   - The loading screen takes `intro` (turn 0's narration, shown for a fresh adventure: made in this tab, or `readOpening`) and `onStart`.
   - `useSceneGate` gained `holdFirst`: the first snapshot is not taken while it is set, and `firstReady` reports "complete, held". GameScreen sets it only for an adventure created in this tab (`isNewAdventure`) until **Start playing** is tapped; the tap calls `forgetNewAdventure`, so coming back (settings, saves list, ending) never asks again. A reload or resume reveals by itself.
   - The opening stays log entry 0 (shown once on the game screen, unit-tested).
2. *Never half-loaded* (`useSceneGate.ts`, `GameScreen.tsx`, `EndingFlow.tsx`):
   - The gate's snapshot now includes the `adventure` doc; GameScreen reads `adventure`, `room`, `characters`, `fallen`, `turns` from the gate, so combat controls/badge/plates, header numbers, hotbar, journal, ended card and EndingFlow follow the scene on screen. `liveAdventure` is used only for the loading screen and orientation.
   - The theme player gets no characters until `gate.revealed`.
   - EndingFlow: `useEndingReady` waits for the recap (ready or error) and the thumbnail's decode (or its failure/absence), `ENDING_REVEAL_TIMEOUT_MS` 20 s; `EndingVeil` meanwhile; the lazy chunk's Suspense fallback is the same veil (`ending-veil`).
   - Audit list: NOTES "M14". Accepted exceptions: mid-game item icons (M10 decision), saves-list thumbnails.
3. *Bubble waits for the voice* (`engine.ts`, `speechQueue.ts`, `useVoiceReader.ts`, `GameScreen.tsx`):
   - The engine's `play(url, {onStart})` fires when `el.play()` resolves (playback really started); a refused play resolves `'error'`, and before the first gesture `'stopped'`.
   - `SpeechQueue` holds each enqueued key and emits `onReveal(key)` on clip start, no clip, play failure/refusal, limit, stop/retain, `CLIP_START_TIMEOUT_MS` (6 s) from becoming current, or `HOLD_MAX_MS` (45 s) in the queue. `confirm(keys)` releases keys it is not holding.
   - `useVoiceReader` decides the batch to enqueue during render (adjust-state-during-render; `queuedN`, `held`, `batch` state) so a new line's bubble waits from its very first frame; `waiting(line)` is false with character voices off or at the limit. GameScreen filters `speech` through it.
4. *No "More"* (`SpeechBubbles.tsx`, `bubbleLayout.ts`, `CharacterCard.tsx`): expand/clamp removed; text `max-height` = visible scene height minus the bubble chrome (independent of placement, so measuring cannot oscillate), scroll only past that. `bubbleWidth(count, W, longestChars)`: a single line of 140+ characters may use the scene width on phones (440 px desktop). `maxOpenBubbles` is 3 everywhere (a fourth speaker is a chip). The character card shows its whole description.
5. *Themes* (`functions/src/music/prompt.ts`, `encode.ts`, `prepare.ts`, `config/models.ts`, `config/limits.ts`, `game/prompts.ts`, `shared/src/music.ts`, `shared/src/game/state.ts`, `src/lib/audio/themePlayer.ts`, `useThemeMusic.ts`, `sceneGate.ts`):
   - Lyria: https://aistudio.google.com/docs/music-generation (2026-12-08): "The Lyria 3 Clip model always generates a 30-second clip"; no duration/seed/BPM field. So `encodeTheme` → `trimSting` cuts `MUSIC_OUTPUT.clipMs` 3000 from the first frame above 12 % of the loudest 20 ms frame, 12 ms linear fade-in, 700 ms cosine fade-out, peak 0.9 (gain ≤ 4×); undecodable audio now fails the job instead of storing the original.
   - Prompt: 12 feels scored from personality/description/role/mood cues (whole-word for short cues) plus stance (trust/hostile); a sha256 seed of the character picks lead, BPM in the feel's range, tonality and shape; the preset's `musicStyle` is a faint colour line; synth leads only in sci-fi.
   - Versioning: `THEME_PIPELINE_VERSION` 2 (shared) = `MUSIC_PIPELINE_VERSION`, in the theme id hash; `Character.themeVersion` (optional) set by `prepare.apply`; `themeIsCurrent(c)` gates requests and client playback, so pre-M14 themes are never played and are re-made when the character is dealt with again.
   - Client: one play per meeting (`plays` counter), `loop` removed from the engine, 60 ms fade-in, 400 ms end fade, `THEME_MAX_MS` 3.6 s cap, `MEETING_GRACE_MS` 600 (a presence blip is the same meeting; a leave counts as heard). This is also the fix aimed at the flaky "4 plays instead of 2" phone e2e.
6. *Stale chunks* (`src/lib/chunkReload.ts`, `App.tsx`, `main.tsx`, `ErrorBoundary.tsx`, `firebase.json`): `lazyWithReload` for every lazy screen and EndingFlow; `installPreloadErrorReload` (preventDefault when reloading); one reload per `RELOAD_GUARD_MS` 60 s via sessionStorage `fyoa.chunkReloadAt` (no storage → no auto reload); ErrorBoundary shows `update-screen` ("A new version is ready", Reload). Hosting: `^/[^.]*$` no-cache added; icon rule narrowed to `/*.@(png|svg|ico)` so it no longer overlaps `/assets/**` (immutable).

**Deviations / assumptions**
- Start playing instead of an automatic switch (nobody is pulled away mid-sentence); only for adventures made in this tab.
- The sting is trimmed server-side from the 30 s clip (the docs allow nothing else); cost per theme unchanged.
- Old themes are not regenerated in bulk; old characters are quiet until dealt with again.
- e2e no longer checks ducking (a 3 s sting is usually over before a voice); unit tests do.
- Three bubbles on a 390 px phone are checked by the layout unit test only (jsdom has no layout); the e2e phone check covers one long line and two bubbles.
- Not changed, seen in screenshots: on the phone, the fight enemy's HP plate can overlap the room-name label; narrow bubbles truncate the speaker's name ("We…") next to the play/reply buttons (the line itself is whole).

**Test counts (final runs, all passing)**
- `npm run build`: OK. `npm run lint`: clean (0 warnings, 0 errors).
- `npm test`: client + shared 477 in 51 files (was 454 in 50); functions 245 in 27 (was 240).
- `npm run test:rules`: 20. `npm run test:integration`: 71 in 10 (run before the last client-only change: Start playing only for adventures made in this tab).
- `npm run test:e2e` twice: 64 passed both times (was 62; new: the fight probe in `loading.spec.ts` on both projects; the long-dialogue checks went into the existing `scene.spec.ts` bubble test).
  - The first full run had 10 failures: every reopening (saves list, settings, reload, View ending) waited for Start playing. Fixed by asking only for adventures made in this tab and forgetting them once started.
  - The phone theme test with `--repeat-each=5` then failed 4 of 5 times. A warm emulator brought the player back to Quill's room less than 600 ms after leaving, which is inside `MEETING_GRACE_MS`, so it counted as the same meeting. The test now waits 1 s in the other room. `--repeat-each=6` afterwards gave 12 of 12 passing, and the old "4 plays instead of 2" was not seen again.
- Screenshots looked at (E2E_SHOTS_DIR), at 390×844 and 1920×1080:
  - the loading screen with the opening and Start playing;
  - Quill's 212-character pitch, whole (on the phone, below his face);
  - two bubbles, whole;
  - the start of the fight with the champion drawn and the controls.

### M15 handoff (2026-12-08)

**Removed**
- `src/lib/postcard/` (build, layout, render, share, source, text, postcard.test) and `src/components/ending/PostcardDialog.tsx`.
- From `shared/src/recap.ts`: `selectKeyScenes`, `KeyScene`, `KEY_SCENE_PRIORITY`, `MAX_KEY_SCENES`, `backgroundChainAt`, `spriteChainAt`, `scenePlacements`, `logIsComplete` (only `OUTCOME_TITLES`, `adventureStats`, `endingEntry` remain; the end-screen stats are unchanged).
- The play route's `postcard` flag; `#/play/<id>/postcard` now parses to the storybook (from saves).
- Docs: README intro, e2e table, deploy step 4 (CORS now "no longer required"; `cors.json` kept), smoke test step 8, never-verified list; NOTES (a) step 4, (b), (c) row, M7 marked obsolete for postcards. The live bucket was not touched.

**Built**
1. *Shared* (`shared/src/storybook.ts`, exported from the index):
   - `storyVisits(adventure, turns, rooms)`: visited rooms in first-visit order with the log entry `n` and turn. Log first (start room at entry 0, `moved`, `checkpoint_restored`); then `firstVisits` and rooms with `visits > 0` the log missed are inserted by turn (old saves, damaged logs); rooms that no longer exist are dropped.
   - `storyChapters(...)`: one chapter per visited place, holding the log entries from its first visit until the next new place (returns stay chronological; the ending entry is in the last chapter).
   - `roomPictures(room)`: background asset ids per orientation, newest scar first down to the base.
   - Schemas: `StorybookDocSchema` (stored), `StorybookPassageSchema`, `StorybookPicturesSchema`, `GetStorybookRequestSchema`/`ResponseSchema`; constants `STORYBOOK_VERSION` 1, `STORYBOOK_DOC_ID` 'book', `MAX_STORYBOOK_PASSAGES` 80, `MAX_PASSAGE_CHARS` 2400.
   - `CALLABLES.getStorybook`; reasons `adventure_not_ended`, `storybook_busy`; `ADVENTURE_SUBCOLLECTIONS.storybook`.
   - Test fixtures `Story`, `scar`, `fullStory` moved to `shared/src/game/__tests__/story.ts` (now also `narrate`).
2. *Generation* (`functions/src/storybook/storybook.ts`):
   - `buildStorybookInput`: per-entry budget = `STORYBOOK_INPUT_BUDGET_CHARS` 36,000 / entries, clamped to `STORYBOOK_MIN_ENTRY_CHARS` 160 … `STORYBOOK_MAX_ENTRY_CHARS` 1,200, cut at sentence ends; epilogue `STORYBOOK_EPILOGUE_CHARS` 2,000; typed input in `<player_input>` fences; the name in `<player_name>` (sanitised); facts like met / overcame / "THE STORY ENDED here (victory)". Words per passage 2400 / chapters, clamped 60–180.
   - System prompt: storybook voice per preset, third person past tense, the hero's name, `IN_FICTION_RULE`, everything inside tags is data, never instructions; no numbers or game terms.
   - Reply: flat `{passages: [{chapter: int, text}]}` (`STORYBOOK_JSON_SCHEMA`, bounds stripped by the provider as usual), zod-checked; `cleanPassage` trims tags/markdown and length; `hasMechanics` rejects HP/dice/stat talk.
   - `assemblePassages`: by chapter number (zero-based replies shifted; duplicates and unknown numbers dropped); by position only when the count matches and fewer than 2 distinct valid numbers were given; any gap filled with `fallbackPassageText` (the chapter's stored narration, second person) and `filled: true`.
   - `generateStorybook`: one call; a second (with the parse error or "only k of n chapters usable") when the first is unparseable or under half usable; blocked/empty → whole-book fallback (`source: 'fallback'`); network/quota/timeout → throws (nothing stored, refund). `MAX_OUTPUT_TOKENS` 12,000, temperature 0.8, tag `TAGS.storybook`.
3. *Callable* (`functions/src/callables/storybook.ts`, exported as `getStorybook`): `playerCallable` (guest list), `GEMINI_SECRETS`, `LLM_CALLABLE_TIMEOUT_SECONDS`; rate limit `storybook` (4 burst, 1 per 10 s).
   - Claim transaction: owner check, status must be `ended` (`failed-precondition adventure_not_ended`), a ready book is returned (`cached: true`); a fresh claim → wait; else allocate the daily quota (`users/{uid}.quota.storybooks`, `DAILY_STORYBOOK_LIMIT` 5, `resource-exhausted daily_quota` with `resetsAtMs`) and write `status: generating` with a random token.
   - Waiting request polls (`STORYBOOK_POLL_MS` 750) up to `STORYBOOK_WAIT_MS` 100 s (then `unavailable storybook_busy`, retryable); a claim older than `STORYBOOK_CLAIM_TTL_MS` 150 s is taken over.
   - Write transaction keeps an existing ready book and refuses a deleted adventure; on failure the claim is released and the quota refunded (`refundStorybook`).
   - The response adds pictures per passage from the current room docs (not stored).
   - `deleteAdventure` already removes subcollections, so the book goes with the save (integration-tested).
4. *Demo storyteller / MockGemini*: `TAGS.storybook` → `demoStorybook(prompt)`, one passage per `## Chapter N:` header ("<hero>'s tale began in …", "Then <hero> came to …", met/overcame lines, the last ends "And there the story closed, in <ending>.").
5. *Client*:
   - Route `storybook` `{adventureId, from: 'saves' | 'ending'}`: `#/story/<id>`, `#/story/<id>/from-ending`. `StorybookScreen` lazy via `lazyWithReload` (own chunk, ~9.6 kB).
   - Buttons: end screen (primary, `BookIcon`), the ended card in GameScreen, finished saves (`aria-label="Storybook of <title>"`). `EndingFlow` lost the dialog and orientation code. Shared `ENDING_TONE`/`statItems` moved to `src/lib/ending.ts`.
   - `useStorybook`: one promise per adventure (module cache, dropped on failure), loading/ready/error with retry.
   - `src/lib/storybook.ts`: `pictureCandidates` (current orientation's chain, then the other's), `choosePicture` (first ready; `resolving` while an earlier candidate's doc is unread; never requests generation), `bookReady` (all chosen + first `STORYBOOK_FIRST_PICTURES` 2 decoded or broken), `STORYBOOK_REVEAL_TIMEOUT_MS` 20 s, `roman`.
   - `ReadyBook` latches each choice per orientation (adjust-state-during-render) so a picture finishing later never swaps a frame under the reader.
   - `Storybook.tsx`: sticky back bar; title page (h1 focused, preset, "The tale of <name>", outcome + tone line, chapter count); per chapter `<section>` with h2 "Chapter IV" + room name, a frame with `aspect-ratio` from the file's width/height and `width: min(100%, 85svh × aspect)`, `<img alt=<room name>>` eager for the first 2 and lazy after, a 700 ms fade-in that the global reduced-motion rules (system or the player's setting) cut to nothing, loading icon pulse `motion-safe` only; serif passage at max-w 38rem with a drop cap; footer "The End", fallback note, back buttons; Escape goes back. Loading `StorybookLoading` ("Binding your storybook…"), errors `StorybookError` (not ended: no retry; daily cap; other: Try again).

**Decisions / deviations**
- Finished adventures only (server enforced; no button elsewhere).
- One call for any length (36k-character budget) instead of chunking; the spec's "chunked if long" is met by budgeting, which keeps the voice consistent and the cost at one call.
- The stored book is final, including a fallback one; a provider error stores nothing and refunds.
- Pictures are resolved at read time, not stored; other-orientation pictures are shown whole at their own aspect ratio; places with no drawn picture keep their passage without one.
- `getAllowances` does not report storybooks.
- Fallback passages are second person (stored narration), model passages third person.

- `functions/test/integration/allowlist.int.test.ts`: `getStorybook` added to `VALID_INPUT` (the test that every guarded callable is listed caught it), so strangers are refused on it with no writes.

**Test counts (final runs, all passing)**
- `npm run build`: OK (`StorybookScreen` chunk 9.64 kB, 3.61 kB gzip). `npm run lint`: clean (exit 0).
- `npm test`: client + shared 474 in 52 files (was 477 in 51: postcard 10, key-scene 6 and 2 dialog tests removed; storybook 6 shared + 11 client + 1 route test added); functions 262 in 28 (was 245 in 27; storybook 12, quota +1, others from M14 baseline unchanged).
- `npm run test:rules`: 21 (was 20; owner reads the book, others denied, no client write/claim/delete).
- `npm run test:integration` twice: 79 in 11 both times (was 71 in 10; `storybook.int.test.ts` 8: once + cache, double tap = one model call, owner / not ended / bad id, daily cap, refund on failure, fallback stored, old save, stale claim takeover + delete removes the book).
- `npm run test:e2e` twice: 64 passed both times (count unchanged: `ending.spec.ts` now reads the storybook instead of downloading postcards, on both projects).
- Screenshots looked at, 390×844 and 1920×1080: storybook title page, a chapter with its picture, the end page.
