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
