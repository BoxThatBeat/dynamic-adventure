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
