# M11 — Objectives, plus two UI clean-ups

Source: owner feedback 2026-12-07 ("I didn't know what my primary and secondary objectives were").
Principle, as everywhere else in this game: the orchestrator *proposes*, the code *decides*. The
model never marks an objective complete and never judges difficulty.

## A. Objectives

### Data (shared/, on the adventure doc; old saves without the field must still load and play)
- `objectives[]`: `{ id, kind: 'primary'|'secondary', title, description (in-fiction, no numbers),
  status: 'active'|'completed'|'failed'|'expired', act, steps[], reward?, giverCharacterId?,
  failCondition?, createdTurn, lastProgressTurn }`.
- Each step ("gate") has a **code-checkable condition** — a discriminated union, e.g.
  `has_item{itemRef}`, `reach_room{roomRef}`, `defeat_character{characterRef}`,
  `trust_at_least{characterRef, level}`, `use_item_on{itemRef, hotspot/character}`,
  `deliver_item{itemRef, characterRef}`. Choose the final set from what the engine can truly verify.
  Refs may point at things that do not exist yet (see debts).
- Exactly **one primary**, created by `createAdventure` from the three-act outline, visible from
  turn one, with one milestone (group of gates) per act. Completing the act's milestone is required
  for `advance_act`; completing the last one is required for a victorious `end_adventure`.
- **Secondaries**: max 3 active (constant in `balance.ts`), proposed by the orchestrator via a new
  `propose_objective` tool, validated and clamped by the rules engine; reward clamped to the act
  budgets; they **expire at the end of their act** and **can fail permanently** (visible in the list).

### Possible by construction
- **Debts**: any ref in an active objective that does not exist yet is an outstanding debt. The
  context builder lists debts every turn ("you still owe the player: the vault key — introduce it
  by turn N"), with deadlines derived from the pacing budget. If a deadline passes, the code
  escalates (stronger instruction, then the engine itself places the thing in the current/next room
  by a deterministic fallback). A missed debt must **never** fail the player.
- **Protection**: items referenced by an active objective cannot be dropped, thrown away, consumed
  or used up as crafting inputs (UI explains why, in fiction-friendly wording). Characters needed by
  an active *secondary* dying → that secondary fails visibly.
- Proposals are rejected (with a reason fed back to the model) if the condition is not checkable,
  refs are contradictory, the cap is hit, or the gate count is out of range.

### Difficulty owned by code
- Fixed gate counts: primary = `PRIMARY_GATES_PER_ACT` (start at 2–3), secondary = 1–2. Gate
  check/combat/trade numbers come only from the existing act budgets.
- **Stall counter**: no progress on the current primary milestone for N turns → context tells the
  orchestrator to hint; after M more → to lower a barrier (and the engine may ease the next check
  within budget). **Rush counter**: milestone falling much faster than pacing → the existing tension
  budget adds a complication. All thresholds in `balance.ts`.

### Failing the primary = game over, exactly like dying
- The primary may carry `failCondition`s (code-checkable, e.g. a character who must survive dies, a
  deadline act passes with the milestone incomplete *because of the player's choices*). They must be
  shown to the player in the objective text from the start — no hidden fail states.
- When one triggers, run the **same flow as player death**: same checkpoint restore, same count
  against `MAX_DEATHS`, same final defeat ending when exhausted; the screen says the objective was
  lost rather than that the player died. Reuse the death code path; do not fork it.

### Client
- A journal/objectives button on the scene (mobile-first, reachable by thumb, does not cover
  sprites or the hotbar) opening a sheet: primary on top with its current-act milestone and gate
  ticks, then secondaries, then completed/failed/expired collapsed. Fully keyboard/screen-reader
  accessible like the other sheets.
- A brief toast when an objective is added, advances, completes, fails or expires. On a new
  adventure the primary is shown once when the first scene is revealed (after the M10 loading
  screen, not over it).
- All objective text obeys the M10 in-fiction rule (no numbers/mechanics); gate progress is shown
  as ticks, not stats.
- Postcard/ending screen: list completed objectives if it fits cleanly; skip if it does not.

### Prompts
- Setup prompt produces the primary + per-act milestones in the structured form. Orchestrator
  prompt explains `propose_objective`, debts, stall/rush instructions, and that it can never
  complete objectives itself. MockGemini and the demo storyteller get objectives too, so e2e runs
  exercise the whole thing.

## B. One health bar
The owner saw health in two places. Find every place player HP is rendered outside combat and in
combat; keep **only the top one** in each state (if the combat UI legitimately needs enemy HP, that
stays — only the duplicate *player* bar goes).

## C. Remove the tension display
Remove the visual tension indicator and its setting (settings schema, settings screen, defaults,
tests, docs). Tension stays as an internal engine value. A stored settings doc that still contains
the old key must parse without error.

## Done when
- `npm run build`, `npm run lint`, `npm test`, `npm run test:rules`, `npm run test:integration`,
  `npm run test:e2e` all pass, with new tests: rules-engine unit tests for proposals, conditions,
  debts and deadlines, protection, expiry, stall/rush, primary failure → death flow; an integration
  test playing a mock adventure through a primary milestone and a secondary; e2e for the journal,
  the toast, a protected item, primary-failure game over, single health bar, and no tension UI.
- Screenshots at 390×844 and 1920×1080 of the journal open and closed.
- Notes appended to `.planning/NOTES-FOR-USER.md` ("M11"), handoff filled in below, committed on
  the current branch. No deploy, no push, no real Gemini calls.

## Handoff

Built on `build/find-your-own-adventure`, emulators and MockGemini only (no deploy, no push, no real Gemini call).

### A. Objectives
- **Data** (`shared/src/game/state.ts`): `adventure.objectives[]` (default `[]`, max 24). An objective is
  `{ id, kind, title, description, status: active|completed|failed|expired, act, steps: Milestone[],
  reward: { gold, item, label } | null, giverCharacterId, failConditions[], closedReason, createdTurn,
  lastProgressTurn, closedTurn }`. A milestone is `{ act, gates[], completedTurn }`; the primary has one per act,
  a side quest has one. Steps are called gates in code.
- **Final gate types** (everything the engine can check after every call, `objectives.ts` `gateMet`):
  `has_item` (in the hotbar), `reach_room` (standing in it), `meet_character` (active and in the same room),
  `defeat_character` (status defeated), `trust_at_least` (level `friendly` or `devoted`, the existing trust tiers),
  `deliver_item` (the item is in that character's inventory, i.e. handed over with `take_item`). Gates latch
  (once done, they stay done). `use_item_on` was dropped: a use leaves nothing in the world the engine can read back.
- **Refs**: an id from the state or an exact name. A name binds by itself once something with that name exists
  (articles ignored, exact name before a subset match; hotbar, then the room, then elsewhere).
- **Fail conditions**: one type, `character_dies` ("Keep X alive: if they fall, the quest is lost."), at most 2.
  Shown in the journal and in the quest intro from the start. "A deadline act passes because of the player's
  choices" was not built: the engine cannot tell the player's choices from the storyteller's pacing. Instead, a
  forced act change waives the open steps (never a failure).
- **Primary**: proposed by the setup call (`objective` in the setup reply: title, description, three milestones of
  1–6 steps, optional `keepAlive` names), built leniently by `buildPrimary` (steps it cannot check or that contradict
  are dropped, each act keeps at most `PRIMARY_GATES_PER_ACT`; an act left empty never blocks). `checkAdvanceAct`
  refuses until the act's milestone is done; `end_adventure` refuses `victory` until the primary is complete
  (bittersweet and tragedy stay allowed). A primary step whose person dies without a keep-alive condition is waived.
- **Side quests**: `propose_objective` (flat schema: `steps[]` of `{ type, item?, room?, character?, level?,
  label? }`), validated strictly by `acceptProposal`. It refuses (reason fed back to the model): act 3, more than
  `MAX_ACTIVE_SECONDARIES` open or `MAX_OBJECTIVES` in all, no title, digits in title or description, a duplicate
  title, step count outside `SECONDARY_GATES`, an uncheckable step, a gone or already-defeated character, a step
  already true, contradictions (one name used as two kinds of thing; defeat and keep alive / win over / give to the
  same person; the same step twice). Reward gold clamped to the act's `goldMax`, reward item clamped like any item;
  paid by the engine on completion (item from the giver if present). Side quests expire when their act ends (or the
  story ends) and fail when someone they need falls.
- **Debts** (`objectiveDebts`): refs of open steps (primary: current act only) not in the story yet. The context
  lists them with a due turn (`DEBT.primaryDueTurns` 5/6/3 turns into the act; side quests 4 turns after they
  start); from the due turn they are OVERDUE; `DEBT.graceTurns` (2) later `startTurn` places them itself: an item
  on the ground here, a person in a free slot here (hostile if a step says defeat), a new room behind a free or new
  exit. Never during a fight. If even that fails for 2 more turns the steps are waived. A debt never fails the player.
- **Protection**: items an open step needs cannot be dropped, taken (except delivered to the right person),
  consumed, broken or crafted (`guardItemRemoval` in `removeFromHotbar`; `use_item` keeps them; the crafting
  callable refuses before any model call). People an open step or a keep-alive needs cannot be dismissed, and the
  `damage` tool cannot kill them (clamped to 1 HP); only the player's own attacks can.
- **Stall/rush** (`balance.ts`): `STALL = { hintAfter: 4, easeAfter: 7 }` turns without progress on the primary's
  milestone: hint, then "make it obvious" and skill checks one step easier (shown as a clamp) for as long as the
  player stays stuck. `RUSH = { fraction: 0.5, tension: 10 }`: a milestone done in under half the act's minimum
  turns adds tension and the context asks for a complication (not a new step) until the act may move on.
- **Primary failure = death flow**: `loseObjective` revives the fallen person and calls the same `playerDies`
  with `kind: 'objective_lost'` (same checkpoint, same `MAX_DEATHS`, same defeat ending). `player_died` gained
  `kind` (default `died` for old records). The death screen says "The quest is lost" / "Time turns back…" / "Try
  again"; the ending says "Your quest was lost for good."
- **Client**: Journal button at the end of the story sheet's status row (gold, lives), and in the combat
  controls' header during a fight; `JournalSheet` is a modal (focus trap, Escape, focus back): main quest with the
  current act's steps as ticks and its warning, side quests (giver, reward), then a collapsed "Finished and lost
  quests". Toasts (`useObjectiveToasts`) for added/progress/milestone/completed/failed/expired in entries that
  arrive while playing, at the top of the scene, `pointer-events: none`, 4.5 s. The quest intro is a card in the
  story sheet, once per adventure per device (localStorage), only on a new adventure after the loading screen,
  gone after "Got it" or the first turn. Item panel: "Needed for the quest …", no Drop/Combine/Drink. Ending screen:
  "Quests completed" list (the postcard was left alone: no clean room for it).
- **Prompts**: setup asks for `objective`; the orchestrator prompt explains the Objectives section, debts, stuck,
  rushing, `propose_objective`, and that only the engine completes or fails quests. Context gets a
  `## Objectives` section (`objectiveLines`) with stable step lines the demo storyteller parses. Objective events are
  not narrated except `placed`.
- **Demo storyteller**: a main quest for every preset (Old Map + Mossy Passage; Silver Key + Collapsed Hall; keep
  the Old Map + Watchtower; the Weary Traveller must live). `onward`/`finish` work on open steps before raising
  tension; victory only once the quest is complete. `any work` / `job` gives a side quest (the Lost Satchel);
  `search` finds quest items first; `give X to Y` hands over.
- **Old saves** (no `objectives` field): parse as `[]`; no journal button, no gates, no debts, the M10 game exactly.
  No primary is invented for them.

### B. One health bar
The second player bar was in two places: `PlayerPanel` (out of combat) and the "You" block in the
`CombatControls` header. Both are gone; the header's `player-hp` pill is the only one. Enemy HP (plates, target
cards) stays. `CombatControls` no longer takes `player`.

### C. Tension display
`ProgressCue` shows act pips, act and title only; `src/lib/progress.ts` lost the tension word; the "Show tension"
switch and `display.showTension` are gone. `SettingsPatchSchema` still accepts `display.showTension` (and drops
it) so an older client's patch is not refused; stored docs with the key parse (normaliseSettings ignores unknown
fields). Tension remains internal to the engine and the storyteller's context.

### Tests
See the M11 section of `.planning/NOTES-FOR-USER.md` for the counts of every command.
Firestore rules: unchanged (objectives live on the adventure doc, which only the server writes).

