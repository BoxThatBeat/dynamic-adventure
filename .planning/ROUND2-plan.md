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
