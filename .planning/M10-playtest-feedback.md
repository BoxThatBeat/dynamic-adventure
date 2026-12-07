# M10 — First live playtest feedback

Source: the owner's first signed-in session on the live site (2026-12-07). Five changes, one milestone.

## Changes

### 1. Character sprites are too small
Make character sprites clearly larger in the scene on both phone portrait (390×844) and desktop
(1920×1080): aim for roughly 35–50% taller than today, feet still anchored to the slot, never
overlapping the hotbar/input, bubbles still anchored correctly (`src/lib/sceneLayout.ts`,
`src/lib/bubbleLayout.ts`, scene components). With two or three characters present they may overlap
slightly but must each stay tappable and legible. No change to generated image size (still 1K cap).

### 2. Narration never mentions game state
Add a hard rule to the narrator system prompt (and to any other prompt whose text is shown to the
player: speech lines, recap, ending text) in `functions/src/game/prompts.ts`: never mention numbers,
stats or mechanics — no hit points ("16/20"), damage numbers, dice, rolls, DCs, trust scores, turn
counts, acts, tension, inventory slot counts, "the game", "the system". Describe outcomes in-fiction
only ("the blade bites deep; you are badly hurt"). The UI already shows HP and dice separately.
Check what the narrator is *given*: if resolved outcomes are passed as raw numbers, keep them (it
needs severity) but label them as "for your eyes only — convey in fiction, never quote". Also fix the
mock/demo storyteller if it emits such phrases. Add a unit test asserting the rule is in the prompt.

### 3. Rooms appear only when fully loaded
When the player enters a room (or the cast of the current room changes), do not reveal the new scene
until everything it needs has settled: the background for the current orientation, the sprite of
every character present, and — when those settings are on — the voice clip for the opening line and
the theme music of the character present. Until then keep showing the previous scene (inputs
disabled) under a single unobtrusive loading veil; never show shimmer placeholders, half-loaded
sprites or a bubble before its sprite. "Settled" means ready, **or** failed / quota-blocked /
disabled in settings / not applicable — a failure must never hang the game. Add a generous safety
timeout (constant in one place) after which the scene is revealed with whatever is ready. Images must
be decoded in the browser (not merely `status: ready` in Firestore) before reveal. Voice and music
start together with the reveal, not before it.

### 4. One loading screen for a new adventure
After `createAdventure`, show a single full-screen loading screen (themed, with a calm progress
indication — no per-asset list) until every initial asset has settled by the same definition as #3:
first room background, sprites of characters present, all starting hotbar item icons, plus opening
voice/theme when enabled. Only then show the game screen, complete. The same gate applies when
resuming a save whose current-room assets are not ready. Hotbar icons must never be seen generating
on first load. (Icons for items gained mid-game may still load in place — keep that subtle.)

### 5. Used hotspots stop being highlighted
Once the player takes a room's pre-generated hotspot action, that hotspot is no longer highlighted
and no longer tappable. Persist it server-side on the room (e.g. `usedHotspotIds` or a `used` flag,
set in the turn pipeline when a turn originates from a hotspot) so it survives reload and room
re-entry; client hides it optimistically the moment it is tapped. Firestore rules unchanged (all
writes via Functions). The player can still type the same action freely.

## Done when
- `npm run build`, `npm run lint`, `npm test`, `npm run test:rules`, `npm run test:integration`,
  `npm run test:e2e` all pass, with new/updated tests for each of the five changes (e2e for 3, 4, 5).
- Screenshots at phone and desktop size checked for sprite size.
- `.planning/NOTES-FOR-USER.md` has an "M10" section; handoff appended below; committed on the
  current branch. No deploy, no push, no real Gemini calls.

## Handoff

Implemented on `build/find-your-own-adventure` (2026-12-07). Emulators and mock providers only: no deploy, no push, no
real Gemini calls.

**1. Bigger sprites.** `SPRITE_HEIGHT` (`shared/src/assets.ts`) went from 0.27 to 0.38 of the scene height in portrait
(+41 %) and from 0.45 to 0.63 in landscape (+40 %). Feet stay on the slot. The generated sprite size is unchanged.
- Phone bubbles no longer fit above a taller head, so `bubbleLayout` now hangs a bubble just below the face (tail up)
  when it cannot fit above. `SPRITE_FACE_DEPTH` (0.2 of the sprite) sets the chin anchor.
- The third portrait slot moved from x 0.4 to the centre (0.5, y 0.46, scale 0.85) in `DEFAULT_SLOTS`, so three
  characters overlap less. Only new rooms get it: existing rooms keep their stored slots.
- The setup prompt's hotspot guidance is now computed from `SPRITE_HEIGHT` and the slots.
- Checked in screenshots at 390×844 and 1920×1080 with two characters: the phone sprite is about 41 % taller, the
  desktop sprite about 440 px → 620 px, and nothing covers the hotbar or input. On the phone the open story sheet
  still covers the feet, as before.

**2. In-fiction narration.** `IN_FICTION_RULE` (`functions/src/game/prompts.ts`) is in the setup, orchestrator,
narrator and craft prompts. The orchestrator's version names the arguments the player reads (speak lines,
`end_adventure` summaries, scar/appearance text, names and descriptions).
- Numbers the narrator still gets are labelled `for your eyes only: convey in fiction, never quote`: the "What
  actually happened" header and the player's health, which now also gets a word ("badly hurt").
- The narrator prompt no longer says "mention numbers only when they help".
- The engine's summaries are rewritten as in-fiction sentences by `functions/src/game/fiction.ts` wherever the
  player reads them as story text: the demo storyteller, the fallback narration and direct actions. The log's "What
  happened" list keeps the numbers, because it is UI.
- Tests: the rule is in every player-facing prompt, narrator numbers are labelled, `inFiction` cases, and the demo
  output has no digits, "HP" or "DC".

**3 and 4. The scene gate and the loading screen.** The rules are in `src/lib/sceneGate.ts` and the hook in
`src/hooks/useSceneGate.ts`.
- A scene is identified by its room plus who stands in it. When that changes, the previous scene stays on screen,
  with inputs off, until the new one has settled:
  - the background for the current orientation and every sprite, decoded in the browser by `src/lib/preload.ts`;
  - on the first screen, the starting hotbar icons;
  - the theme of whoever is present, if themes are on and not muted;
  - the opening line's voice clip, if voices or narration are on.
- Failed, deferred (daily limit) and missing pictures count as settled, and so do failed or missing themes and clips.
- `REVEAL_TIMEOUT_MS = 90_000` is the one safety timeout. After it the scene shows with what is ready, and
  characters without a picture get no bubble until it arrives.
- The veil ("The scene takes shape…") appears only after 250 ms, so a quick swap never flashes it.
- Voice and music start with the reveal because the theme player and the voice reader are fed the gated scene and
  log. The clip and theme are fetched through shared caches (`src/lib/audio/clipCache.ts`, `src/hooks/useThemes.ts`),
  so nothing is requested twice.
- The live data is only trusted when the room is the adventure's current room and the characters listener has
  answered for that room. `useAdventureLive` now reports this as `castRoomId`.
- Shimmer placeholders are gone from the scene and the hotbar. A sprite that failed shows a plain silhouette, and
  mid-game icons still drawing show a faint tile.
- `src/components/LoadingScreen.tsx` is the one full-screen loading screen. It shows "Writing your story…" while
  `createAdventure` runs, then "Painting the first scene…" (or "Opening your adventure…" for a save) until the first
  scene is complete. It has a forward-only progress bar and no per-asset list.

**5. Used hotspots.** The room has `usedHotspotIds`, which defaults to `[]`, so older rooms parse as none used.
- In `takeTurn`, a turn that came from a hotspot tap marks that hotspot used (`markHotspotUsed` in
  `shared/src/game/world.ts`). Typed text never marks one.
- **Exits are never marked:** a way out has to stay usable, and it is also listed under "Ways out".
- The client hides a hotspot as soon as it is tapped and shows it again if the turn fails.
- The model's context lists a used hotspot with `[already used]`.
- Firestore rules are unchanged.

**Tests (final runs):**
- `npm run build`: passed.
- `npm run lint`: passed with no warnings.
- `npm test`: 377 client/shared tests and 216 functions tests passed.
- `npm run test:rules`: 20 passed.
- `npm run test:integration`: 65 passed.
- `npm run test:e2e`: 54 passed (27 tests, each on a phone and on a desktop), in 3.5 min.
- New e2e tests: `e2e/loading.spec.ts`, plus the hotspot test in `e2e/scene.spec.ts`. The loading spec uses a DOM
  probe that records any shimmer, any sprite without its picture, any bubble before its sprite, any hotbar icon
  still drawing on the first screen, the held scene, and the voice timing.

**Not verified:** real devices, real model output against the new rule (only the prompts and the mock were checked),
and real-world load times. In the emulator a new adventure's first screen waits for its pictures, which are drawn one
at a time (about 70 s with the real provider on 2026-12-06), so the loading screen can be long.
