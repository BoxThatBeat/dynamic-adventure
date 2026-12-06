# M4 — characters

Read `.planning/README.md` first for decisions, architecture and protocol.

## Scope

**M4 — Characters, dialogue, hotspots.** Speech bubble (HTML) with reply button anchored to the
character slot; per-character memory summary updated after encounters; trust affecting dialogue
context, prices and help; clickable hotspots that submit an equivalent text action.

## Handoff

**Status: done** (commit on `build/find-your-own-adventure`). `npm run build`, `npm run lint`, `npm test` (root 147 + functions
83), `npm run test:rules` (8) and `npm run test:integration` (18, run 4 times on the final code, all green) pass. Driven in
headless Chromium against the emulators (auth, firestore, functions, storage) at 390×844 (touch) and 1920×1080 (mouse) with
the demo storyteller: Look reveals hotspots, a hidden hotspot is armed by a first tap and played by the second (hover + click on
desktop), one/two/long speech bubbles (More/Less), Reply → addressed turn, sprite tap → card → Examine and Talk, leave and
return → "I remember you", dismiss. The script checks that bubbles and cards stay inside the visible scene (below the header,
above the story sheet), that bubbles do not overlap and that their buttons are ≥ 36 px. No console errors.

**Dialogue data flow**
- `speak` gained `toCharacterId?` (another present character; anything else is clamped to the player). `character_spoke` events
  now carry `to` ('player' or a char id) and `toName` (zod defaults, so older records still parse). The engine rejects empty lines.
- Turn records keep the events. The client takes bubbles from the latest *story* entry (`input.kind !== 'action'`), so direct
  actions don't clear them and the next story turn does (`src/lib/dialogue.ts`: `speechOf`, `currentSpeech`, `characterNames`).
  Several `speak` calls by one character in a turn are joined into one bubble.
- Narration and speech coexist without duplication: `narratableEvents` drops `character_spoke` (and `memory_updated`). The
  narrator gets the lines in a separate block "Spoken this turn (already shown … do not repeat word for word)" and the prompt
  says to describe delivery and reaction instead. The log shows the narration, then each line as "Name: “…”" (StoryLog). The
  "What happened" list leaves speech out. The fallback narration says "Mira speaks." when speech was the only event.
- `trust_changed` summaries are now words, not numbers ("Mira warms to you a lot (…); Mira is now friendly.":
  `trustChangeSummary` in `shared/src/game/trust.ts`), because they reach the log and the narrator.

**Addressed turns and taps** — `TakeTurnRequest.via?: TurnVia` (`shared/src/api.ts`):
`{kind:'reply', characterId}` (typed text after a bubble's Reply or a card's Talk), `{kind:'hotspot', hotspotId}`,
`{kind:'examine', characterId}`. `resolveVia(world, via)` (functions `game/context.ts`) drops targets that are gone (the text
still plays as a normal turn). The context's "## Player input" section starts with `Addressed to: <id> "Name" …`,
`Tapped hotspot: <id> "label" (kind[, exit x]) …` or `Examining: <id> "Name" …`. The turn record input is
`{kind:'text', to: charId}` (reply), `{kind:'hotspot', ref: hotspotId | characterId}` (tap/examine): new field
`TurnRecord.input.to` (default null). Texts come from `hotspotActionText` / `examineCharacterText` (shared `interactions.ts`):
"I examine the rusty lever", "I go through the north path", "I pick up the brass key", "I take a closer look at Mira".

**Memory strategy and call counts** (shared `memory.ts`, `MEMORY` in `balance.ts`)
- After the orchestrator rounds, `noteEncounters` adds one short note (≤220 chars) per character involved this turn (spoke, was
  addressed or examined, trust changed, traded or gave items, attacked/fought, healed) to the new `Character.notes`
  (≤8 kept, zod default `[]`). Notes of departed or defeated characters are dropped.
- `memoryDue` picks active characters with notes whom the player has left (`roomId !== currentRoomId`), or who have ≥6 notes;
  at most 2 per turn, oldest first. `summariseMemories` makes **one `textLite` call per due character** (`MODELS.textLite`,
  `toolMode:'none'`, tag `memory`) **in parallel with the narrator**, so it adds no latency. The result is bounded
  (`boundMemory`, 600 chars, cut at a sentence) and applied through the engine's `update_character_memory`, which also clears the
  notes. A failed call keeps the notes for a later turn and never fails the turn.
- Cost: 0 extra calls on most turns. An encounter of any length costs 1 cheap call when the player walks away (or one per 6
  turns of a long conversation). Leaving through a direct action (flee) summarises on the next story turn.
- `TEXT_LIMITS.memory` is now 600 (the schema still allows 1500 for old saves). `update_character_memory` stays available inline
  but the prompt reserves it for pivotal moments.
- Context per present character: role/voice, `trust N (tier); tone: …; help: <willingness + what it means>; prices: xM of list`,
  `remembers: …` (or "nothing yet (first meeting)"), `recent encounters (not yet in memory): …`, `carries: id "name" (list price
  v)`. The orchestrator prompt explains how to use tone, help (refuses / reluctant / willing / eager), list prices (the engine
  applies the modifier) and memory, and when to `adjust_trust`.

**Hotspot model**
- Unchanged schema: `Room.hotspots[]` with `portrait` and `landscape` rects (0–1 of the image). New: `HOTSPOT_BANDS`
  (portrait y 0.1–0.6, i.e. below the phone header and above the story sheet; landscape 0.04–0.92). `buildRoom` keeps the
  proposed rect, for the client's orientation, inside that band (`fitHotspotRect`, recorded as a clamp). It stores
  `remapRect(rect, from, to)` for the other orientation: the vertical position is mapped band to band, x is pulled 10% toward the
  centre for portrait, sizes are scaled. **This is a documented approximation** (the two pictures are composed independently;
  no LLM re-ask, to keep calls down).
- Prompts: the context has a `## Screen` section (`hotspotGuidance(orientation)`: picture shape, band, where characters stand).
  The setup prompt (now `setupSystemPrompt(preset, orientation)`, with orientation passed from `createAdventure`) and the
  orchestrator prompt ask for hotspots (2–3 in setup, 2–4 per `create_room`) on things painted into the background.

**Client components and hooks** (all overlays use `useSceneGeometry()`, so they follow the orientation actually shown)
- `<Scene below={…} onCharacterSelect selectedCharacterId>`: `below` renders between the background and the sprites, with the
  same geometry context (hotspots live there, so sprites win taps). Sprites become buttons (`"<Name>: talk or examine"`, ≥44 px
  wide) and the selected one glows.
- `HotspotLayer` (`components/scene`): tap areas ≥ 44 px (`hitBox`), clipped to the visible crop (fully cropped hotspots are
  absent). Hidden until found. Mouse: hover reveals, click acts. Touch: the first tap arms it ("Tap again: Examine …"), the
  second acts. With **Look** (eye toggle in the header, shown when the room has hotspots) all are outlined and one tap acts.
  Disabled while a turn is in flight.
- `SpeechBubbles`: light comic bubbles above `slotBox().head` with a tail. Placement comes from `src/lib/bubbleLayout.ts`
  (`placeBubbles`: clamps to the scene and the insets, pushes apart left to right then right to left, stacks if still
  overlapping, drops the tail when it has to cover the head). `bubbleWidth`: side by side on a 390 px phone (183 px each), max
  300/340 px. At most 2 (phone) / 3 open, the rest are name chips. Text is clamped to 3 lines (2 when that keeps the bubble above
  the head); tap the text for More/Less. Reply has a responsive label (icon only when narrow). Dismiss is local state keyed
  `${n}:${characterId}`. Heights come from `useMeasuredHeights` (ResizeObserver); a bubble is hidden until measured.
- `CharacterCard`: name, species · role, HP when hurt or hostile, description, attitude (`attitudeOf` in shared `trust.ts`: a
  word, a 5-step meter, a help phrase, prices for merchants; never the raw score), Talk / Examine; closes on Escape or an
  outside tap.
- `useObscuredInsets(sceneRef, [headerRef, sheetRef], mounted)` + `obscuredInsets()` give the px of the scene hidden under the
  phone header and story sheet (0 on desktop, where the story column is beside the scene). Pass these insets to anything placed
  over the scene.
- `TurnInput` takes `addressee`, `onClearAddressee` and `inputRef` ("Talking to Mira ×" chip; Escape clears it). `StoryLog`
  shows "To Mira:" on replies, a dashed bubble for taps and speech lines.

**For M5/M6**
- The hotbar (M5) belongs in the story sheet above `TurnInput` (where `PlayerPanel` is now). If it changes the sheet height,
  bubbles follow automatically (the insets come from measuring). "Use item on a character / hotspot" can reuse `via`: add a
  kind (e.g. `{kind:'use', itemId, targetId}`) to `TurnViaSchema`, extend `resolveVia`/`viaLine`/`turnInputOf`, and target the
  sprite buttons / `HotspotLayer.onActivate`.
- Combat UI (M6): draw damage numbers and effects as `<Scene>` children positioned with `slotBox(slotId)` and keep them inside
  `insets`. `placeBubbles` works for any anchored box (cards, toasts). During combat, consider turning `onCharacterSelect` into
  "attack this enemy" for hostile characters (the card already shows HP for hostile/hurt characters).
- Demo storyteller (emulator): replies (kind → trust +10, rude → −15, otherwise +2), "hello" (every friendly character answers →
  several bubbles), "trade" (spawns merchant Pedlar Quill with a long pitch; "buy" buys at a trust-adjusted price), taps
  (feature → skill check), Examine (check + reaction), deterministic memory summaries, "I remember you from before" once memory
  exists. Rooms and the first room get two feature hotspots placed for the orientation (parsed from the "## Screen" section).
