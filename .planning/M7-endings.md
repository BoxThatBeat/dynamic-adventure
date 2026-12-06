# M7 — endings

Read `.planning/README.md` first for decisions, architecture and protocol.

## Scope

**M7 — Story arc, endings, postcards.** Tension-driven pacing toward an ending, death/checkpoint
flow, end screen; client-side canvas composite of key scene images into a downloadable/shareable
postcard (no new generation).

## Handoff

Done on `build/find-your-own-adventure` (commits 20ec297 engine/server, ca24d71 client, 59767f6 integration tests,
891d10e postcard composition fixes and `cors.json`). Build, lint, unit, rules and integration (3 runs) pass; browser drive at
390×844 (victory) and 1920×1080 (bittersweet) against the emulators passed, both PNG shapes exported and looked at.

### Pacing (engine and prompts)

- `PACING` (`shared/src/game/balance.ts`): unchanged guards (advance_act after 7 / 9 turns in act 1 / 2 with enough tension,
  forced at 13 / 16; end_adventure needs act 3, 4+ turns in it and turn ≥ 25; wrap-up from `softTurnLimit` 40) plus new
  `forceEndTurn: 45` (hard limit still 50).
- `shared/src/game/pacing.ts`: `storyPhase(act, canEnd)` (`setup | escalation | climax | resolution`), `tensionBand(t)`
  (`calm | uneasy | tense | dire`, thresholds 30 / 55 / 80), `PacingInfo` gained `phase`, `tensionBand`, `wrapUp`,
  `forcedEndIn`. `shouldForceEnding(adv)`: active, turn ≥ 45, and not mid-fight unless turn ≥ 50.
- `engine.ts` `forceEnding(world)`: ends as **bittersweet** with a summary built from the last act goal and the player's name.
  `pipeline.ts` applies it after the combat pass; `StoryTurnResult.forcedEnding` is passed to the narrator.
- Prompts (`functions/src/game/prompts.ts`): `PACING_GUIDANCE` per act ("Act 1, set-up: …"), exported `ENDING_GUIDANCE`
  (outcome meanings, the summary is the epilogue). `end_adventure`'s description and `summary` field ask for an epilogue.
- Context (`functions/src/game/context.ts`): `pacingLines(world, startEvents)` builds the `## Pacing` section: story clock and
  window, "Act N of 3 (phase), X turns in; forced to end in N turns", tension and band, "THE ACT CHANGED THIS TURN" when the
  engine forced it, a WRAP-UP notice with the turns left, guidance, and `advance_act:` / `end_adventure:` allowed lines (the
  demo storyteller parses these). In act 3 a final-act plan (earlier acts, people who matter, how to end, outcomes).
  `epilogueBrief(world, forced)` goes to the narrator on the final turn (outcome, final goal, people met, forced note); the
  narrator gets 900 output tokens on that turn.

### Demo storyteller (`functions/src/game/demoStoryteller.ts`)

- Ending words: "finish" / "victory" / "the end" → victory; "sacrifice" / "bittersweet" → bittersweet; "tragedy" / "too late" /
  "despair" → tragedy. When the ending is not yet allowed they advance the act if allowed, else raise tension by 10, so typing
  one of them every turn reaches the ending at turn 25. "onward" does the same without ending. Defeat only comes from dying.
- Final-turn narration is a demo epilogue that ends "…and the story closes."

### Recap and key scenes (`shared/src/recap.ts`, exported from `@adventure/shared`)

- Everything is rebuilt from stored data (`turns/{n}`, rooms, characters, the adventure doc): no new fields were added for M7.
- `selectKeyScenes({adventure, turns, rooms, characters}, max = 6)`: one candidate per log entry (highest
  `KEY_SCENE_PRIORITY`: opening/ending 1000, boss 90, act 80, peace 70, victory 60, death 55, scar 50, look 35, craft 30,
  meeting 25), opening and ending always kept, at most 2 per kind, one per room per kind (acts excepted), chronological.
  Each `KeyScene` has room, scar ids at that time, up to 4 characters with slot, sprite variant and fallen flag, an item for
  crafts, caption and detail.
- State at the time: scars and variants are replayed from events up to that entry (`backgroundChainAt`, `spriteChainAt`,
  `scenePlacements`). If the log has gaps (`logIsComplete` false) scenes use the final state and are marked `approximate`;
  an empty log gives one fallback scene.
- `adventureStats(adv, turns, rooms?, chars?)`: turns, rooms, characters met, fights, crafts, deaths.

### Postcards (client, `src/lib/postcard/`)

- `layout.ts`: fixed sizes 1080×1920 (phone) and 1920×1080 (wide); `postcardLayout(format, count, heroIndex)` (ending is the
  hero); `interestBox` / `fitImage(…, reserveBottom)` / `spriteRect` compose each scene so characters stay above the caption
  band; backgrounds that cannot cover without cropping get a blurred fill.
- `render.ts` `renderPostcard(ctx, content)`: pure canvas drawing (testable with a fake context). Missing background → painted
  card with a glyph; missing sprite → skipped; fallen characters greyed and tipped.
- `build.ts` `buildPostcardContent(input, source)`: resolves asset ids through an `AssetSource`, prefers the card's
  orientation and falls back to the other, returns a `BuildReport` (missing pictures, approximate scenes) and `reportNotes`.
- `source.ts`: `firestoreAssetSource`, and `loadCorsPicture(url)` = `fetch(url, {mode: 'cors', cache: 'reload'})` → blob →
  `createImageBitmap`. `cache: 'reload'` matters: the game's `<img>` tags load the same URLs without CORS, and a cached
  non-CORS response would taint the canvas.
- `share.ts`: `renderPostcardPng`, `postcardFilename` (`<title>-postcard-phone|wide.png`), `sharePostcard` (Web Share with a
  file when `canShare({files})`, else a download).
- CORS: Storage emulator echoes any Origin (checked with curl). Production needs `cors.json` applied to the bucket (command in
  NOTES-FOR-USER, not run).

### Ending UI (client)

- `src/components/ending/EndingScreen.tsx` (outcome title, tone, banner from the thumbnail, epilogue, stats, Postcard / Read the
  story / Start a new adventure; with all slots full "Delete it and start a new adventure"; Delete; back link),
  `PostcardDialog.tsx` (Phone / Wide, preview, notes, Share when available, Download PNG), `EndingFlow.tsx` (wires them to
  `useRecap`, saves, delete). M6's EndScreen is gone.
- `src/hooks/useRecap.ts` loads the full log, rooms and characters once per log length (cached).
- GameScreen: when ended, the input is replaced by an ended card ("See the ending", "Postcard", "Back to your adventures");
  speech bubbles hidden. Route `#/play/<id>/postcard` opens straight on the postcard.
- Saves screen (`SaveList.tsx`): finished saves get a "Finished · outcome · still uses a slot until deleted" badge, "View ending"
  and a Postcard button.
- Progress cue (`components/game/ProgressCue.tsx`, `lib/progress.ts`): three act pips, "Act II · <title>", "Finale" once the
  ending is allowed or wrap-up begins, 4-bar tension meter; never shows later act titles.

### Server behaviour on ended adventures

- `takeTurn`, `playerAction`, `craftItems` refuse with `failed-precondition` (`adventure_ended`); rename and delete still work;
  a finished save counts toward `MAX_SAVES` until deleted (integration test `endings.int.test.ts`).

### For M8

- The end screen and postcard dialog have basic error text only (recap load failure, pictures missing); a retry button and
  offline handling fit M8's error/retry work. Postcards make no server calls, so rate limiting does not touch them.
- TTS: the epilogue is `ending.summary` / the final log entry's narration; an auto-read of it would be a natural extra.
- README: include the bucket CORS step (`cors.json`) in deploy instructions.
- The full end-to-end emulator run can reuse the scratchpad drive's path: "finish the quest" every turn ends at turn 25.
- Small polish seen in the drive: on the desktop saves grid the empty-slot placeholders stretch to the height of a filled
  card in the same row; the demo's non-ending replies ("You take a moment…") repeat while pushing toward the end.
