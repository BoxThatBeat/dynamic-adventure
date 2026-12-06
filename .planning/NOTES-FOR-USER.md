# Notes for the user

Running list of assumptions, deviations and things that need your attention. Appended by each milestone.

- (setup) Java was not installed when the build started, so the Firestore emulator could not run. Milestones note where emulator integration tests were skipped or replaced by fakes.

## M0 — foundations

- **Model ids** (in `functions/src/config/models.ts`, looked up 2026-12-06 in the official docs, which now redirect from ai.google.dev to aistudio.google.com/docs): text `gemini-3.8-flash`, cheap text `gemini-3.5-flash-lite`, images/edits `gemini-nano-banana-2.1`, TTS `gemini-3.8-flash-lite-tts`. Text and TTS models have a free tier; **no image model has a free tier** (~$0.034 per 1K image for Nano Banana 2.1), so image generation will cost money once live. None of these were called for real.
- The Gemini docs' code examples now use the newer Interactions API (`ai.interactions.create`). The wrapper uses `ai.models.generateContent`, which is still in the SDK (v3.7) and not deprecated. If a model rejects generateContent at the live smoke test, only `functions/src/gemini/real.ts` needs changing.
- The image docs do not mention transparent output, so expect M3 to generate sprites on a chroma colour and key them out with `sharp`.
- Local emulators run under the project id `demo-dynamic-adventure` (`npm run emulators`, `npm run dev:emulators`), so local runs can never touch the real project, and you need neither a login nor `.env.local` for them. The committed `.env.emulator` holds only dummy values.
- Gemini calls go to `MockGemini` automatically inside the Functions emulator. To try the real API locally: put `GEMINI_API_KEY=...` in `functions/.secret.local` (gitignored) and start the emulators with `GEMINI_PROVIDER=real`.
- Without Java, use `npm run emulators:nojava` (auth, functions, hosting). The Firestore/Storage emulators and the rules tests (`npm run test:rules`) have **not run yet**. Run them once Java (JDK 21+) is installed.
- Security rules follow the plan: clients read their own adventures (owner field `ownerUid`) and their subcollections, signed-in users read `assets` and `recipes`, Storage `assets/**` is public-read, and nothing is client-writable. `users/{uid}` is not client-readable. If you later want the UI to show quota counters straight from Firestore, that needs a one-line rule change.
- `functions/` is a standalone npm package, not a workspace. This is deliberate: `firebase deploy` uploads only that folder. Shared code is bundled into `functions/lib` by esbuild in the functions `predeploy` step. A root `npm install` installs `functions/` too, through a postinstall script.
- npm on this machine did not run dependency install scripts (it reports "install scripts not yet covered by allowScripts" for esbuild, protobufjs and @firebase/util). Everything works without them, but you can approve them with `npm install-scripts approve <pkg>` if you prefer.
- TypeScript is pinned to 6.0.x rather than 7.x (the new native compiler) to keep tool compatibility. The functions emulator warns that it uses host Node 24 instead of 22. That is harmless locally, and the deploy runtime is `nodejs22`.
- `README.md` is still the Vite template. M8 rewrites it.

## M1 — rules engine

All numbers below live in `shared/src/game/balance.ts`; change values there, not code.

- **Pacing**: act 1 can end after 7 turns (needs tension 35, or 10 turns) and is forced to end at 13; act 2 after 9 (tension 60, or
  13 turns), forced at 16; the ending is allowed in act 3 after 4 turns there and 25 turns overall, and from turn 50 in any act.
  The orchestrator is told to "resolve now" from turn 40. Tension rises 3 per turn plus events (combat +8, failed checks +3,
  enemy defeated −6, …). A model that pushes hard ends around turn 25–30; a passive one is forced to act 3 by turn 29 and nudged to
  end at 40.
- **Death**: you respawn at the checkpoint taken when you last entered a room, with at least half your max HP. Inventory is kept
  (restoring it would allow item duplication, because the world itself isn't rolled back). Enemies from the fight heal fully.
  **The third death ends the adventure as a defeat.** Set `MAX_DEATHS` very high if you prefer unlimited retries.
- **Player**: 20 HP, +1 might/agility/wits, 10 gold; each new act grants +4 max HP and a full heal. Act-1 enemies have at most
  12 HP and 1d8-class attacks, so a single act-1 enemy at the cap is a real threat. Bosses (role `boss`) appear only from act 2,
  with 1.5× HP.
- **Trust** runs from −100 to 100, changes at most 20 per call; the price modifier runs from ×1.5 (−100) to ×0.5 (+100). Attacking
  someone drops their trust to −60. There is no "make peace" tool yet: a hostile character stays hostile until defeated or
  dismissed. M4/M6 may want a parley mechanic.
- **Combat**: no friendly NPC allies fight yet; characters can only attack the player. One player action per turn; up to 3 enemies.
  Spawning a hostile character does not start a fight by itself (the model or player must attack).
- **Items**: only weapons get damage dice and attack bonus; tools and consumables may do small improvised damage; only misc/tool
  items give armour (best one carried counts); only consumables heal and have limited uses. Keys open the exit they were made for
  without a roll; other locks need a skill check. Item tags are a closed list of 33 (sharp, flammable, heavy, …); unknown tags from
  the model are dropped.
- **World limits**: 40 rooms, 6 exits and 10 hotspots per room, 4 character slots per room, 12 items on the ground, 6 scars per
  room, 6 appearance variants per character. The room graph is a tree (new rooms only attach to unexplored exits of the current
  room; there is no "connect to an existing room" tool).
- **Orientation (added mid-milestone)**: backgrounds are stored per orientation; only the one in use is generated, and the other
  is created on first view with all scars replayed. Hotspot rectangles proposed by the model are copied to the other orientation
  as a starting point, which may sit slightly off on the other image until a later milestone refines it.
- Every enemy that first drops to half HP triggers one "wounded" sprite edit (one paid image edit each). Turn this off with
  `AUTO_WOUNDED_VARIANT = false` if image costs matter more than visuals.

## M2 — orchestrator and text turn loop

- **Playable locally without Gemini**: in the Functions emulator a deterministic "demo storyteller" stands in for the model
  (keywords such as "go north", "hello", "attack", "take the rope", "search", "rest"). It exists only to make the emulator playable
  and to test the plumbing; real story quality can only be judged with the real API.
- **Not verified live**: no real Gemini call was made. The setup call uses `responseJsonSchema` (JSON mode) with a schema generated
  from zod; the orchestrator uses function calling with up to 4 rounds. Both request shapes match the wrapper from M0, but the
  first live run may need prompt or schema tweaks (e.g. if the model rejects a schema keyword).
- **Limits chosen** (all in `functions/src/config/limits.ts`): 300 LLM-backed actions per player per UTC day (story turns and new
  adventures; failed turns are refunded; direct actions such as drop/attack buttons are free), up to 4 orchestrator rounds and 12
  tool calls per turn, 500 characters per input, 120 s function timeout, a stuck turn unlocks itself after 150 s.
- **Art style is fixed per preset** (one line each in `functions/src/game/prompts.ts`), not invented per adventure, so the shared
  image cache gets more hits across players. The premise flavours the story, not the art style. Change this if you want more
  visual variety per adventure.
- **Log numbering**: `turns/{n}` is a log, not one doc per story turn. The opening and direct actions (drop, combat buttons) get
  their own entries; the story turn number is stored in a new `storyTurn` field. M1's `TurnRecordSchema` gained that field.
- **Concurrency**: a turn takes a lock on the adventure while the model is thinking. A second turn or direct action on the same
  adventure is refused with "Your previous action is still being played". Renaming is allowed at any time. Two tabs that both
  send a turn: one plays, the other gets a clear message and keeps its text.
- **When the model fails**, nothing is saved, the typed text stays in the box (and is stored as `lastError` on the adventure so a
  reload still offers "Retry"), and the turn is not counted. If only the narrator fails, the turn is kept and the plain engine
  summaries are shown as the narration.
- **Crafting** is refused by `playerAction` for now (it needs the model to propose the result; M5).
- **Thumbnails** on the saves screen are not there yet (M3); slots show title, setting, act, turn and last played.
- The emulator prints a harmless "Unable to access secret ... GEMINI_API_KEY" warning on the first story call; create
  `functions/.secret.local` with `GEMINI_API_KEY=unused` to silence it (the file is gitignored).
- The M0 "Ping server" button is gone; the `ping` callable and its test remain.
- Integration tests are a separate command: `npm run test:integration` (needs Java, like `npm run test:rules`). They are not part of
  `npm test` so that `npm test` keeps working on machines without Java.

## Orchestrating session, after M2
- The integration test for two simultaneous turns failed about half the time. Cause: the losing request's transaction could be retried after the winner had finished, and without a turn number it was then played as a second turn. The real client always sends the turn number it expects, so it is refused as stale; the test now does the same. A client that omits `expectedTurn` can still double-play a duplicated submit.

## M3 — images

- **Not verified live**: no real Gemini call was made. All images in tests and in the emulator come from MockGemini. The request
  shape (`generationConfig.imageConfig: { aspectRatio, imageSize: '1K' }`, edits sending the source PNG inline) follows the
  Gemini image docs as read on 2026-12-06, but the first live run may need small fixes.
- **Cost estimate** (Nano Banana 2.1 list prices from the same docs): a 1K image is about 1120 output tokens ≈ **$0.034 per
  generated image**. An edit (scar, sprite variant) adds the input image, ≈ **$0.035**. Cache hits cost nothing. A new adventure
  usually needs about 3–6 images (first room, one or two characters, a few item icons); each new room adds 1, and each scar or
  variant adds 1. Rotating a device the first time redraws the room chain for the other orientation. 2K and 4K are never
  requested; the cap is one constant (`MAX_IMAGE_SIZE` in `functions/src/config/models.ts`) with a test. There is no cheaper
  512 tier on this model (it exists only on a pricier one).
- **Daily image limit**: 60 generations per player per UTC day (`DAILY_IMAGE_LIMIT` in `functions/src/config/limits.ts`), so at
  most ≈ $2 per player per day. Only cache misses count. Failed generations are not refunded (each attempt is a real model
  call); an asset gets 3 attempts, then a 6-hour cooldown. Over the limit the story continues: missing pictures show
  placeholders with "Daily picture limit reached…", and they are drawn when the player (or anyone else who needs the same
  image) asks again after the reset.
- **Transparency is a chroma key**: Gemini cannot output transparent PNGs, so sprites and icons are drawn on flat magenta (green
  if the description mentions pinkish colours) and keyed out with sharp. It works well on the synthetic test images and the mock
  art. Real model output may be less flat (shadows, gradients, magenta tints on the subject). If so, adjust the thresholds in
  `chroma.ts` or the wording in `images/prompts.ts`, then bump `ASSET_PIPELINE_VERSION`. Badly keyed images are marked failed
  and retried rather than shown.
- **Sprites are trimmed to their content and drawn at a fixed height** (`SPRITE_HEIGHT` × slot scale), so a rat and a giant are
  shown at roughly human size. If scale per character matters, the engine needs a size field (not in M1's schema).
- **Phone layout**: the scene fills the screen behind a translucent header and the story sheet, which covers the lower half.
  Portrait backgrounds are therefore prompted to keep the lower half simple, and characters stand at about 45–50% height.
  Hotspots from M1 still use the same coordinates for both orientations; M4 should check them against real portrait art.
- **Deviation from the plan wording**: generation runs from an `onDocumentWritten` trigger on `assets/{id}` (acts only on
  `pending`), not `onDocumentCreated`, so retries and "parent finished" wake-ups reuse the same trigger. The emulator needs
  `functions/.secret.local` (`GEMINI_API_KEY=unused`, gitignored) to load the trigger without a secret warning.
- Raw model output is kept privately at `asset-sources/{id}` (needed as edit input); only the processed WebP files under
  `assets/` are public. Image files are immutable with one-year cache headers; there is no cleanup of unused assets yet.
- `npm run test:integration` now starts the Storage emulator as well (`--only firestore,storage`).

## M4 — characters, dialogue, hotspots

- **Speech bubbles and the narrator**: what characters say appears in a speech bubble over them and as a quoted line in the
  story log. The narrator is told not to repeat those lines word for word (it describes how they are said instead). If you
  prefer the old style (lines quoted inside the narration), change the narrator prompt in `functions/src/game/prompts.ts` and
  stop rendering speech lines in `StoryLog`.
- **Memory costs at most one cheap call per encounter**: each turn a character takes part in leaves a short note. When you walk
  away from them (or after 6 noted turns together), one call to the cheap text model (`gemini-3.5-flash-lite`) folds the notes
  into a summary of at most 600 characters. It runs alongside the narrator, so turns don't get slower. Most turns make no
  extra call. Limits live in `MEMORY` in `shared/src/game/balance.ts`.
- **No raw trust numbers in the UI**: tapping a character shows a word (Hostile, Wary, Neutral, Friendly, Devoted), a
  five-step meter, how willing they are to help and, for merchants, whether prices feel cheap or steep. Trust changes in the
  log are also in words ("Mira warms to you a lot"). Numbers stay in the data and the model's context.
- **Hidden hotspots, touch first**: hotspots are invisible until found. On a phone the first tap on one reveals it ("Tap
  again: Examine rusty lever") and the second tap plays it as a turn. The eye button in the header ("Look") shows them all. On
  desktop, hovering reveals them. If you want them always faintly visible, change `HotspotLayer`.
- **Hotspot positions on the other orientation are an estimate**: the model places hotspots for the screen shape you are
  using (portrait hotspots are kept in the upper part, above the story panel). The other orientation gets a computed guess
  (`remapRect` in `shared/src/game/world.ts`), not a second model call. The two pictures are drawn separately, so after
  rotating, a hotspot may sit a little off the painted object. A cheap re-ask when the other orientation is first drawn
  would fix that at the cost of one call per room. That is not done.
- **Up to 2 speech bubbles open on phones (3 on desktop)**: further speakers show as name chips you can tap. Long lines show 2–3
  lines with "More". Bubbles are dismissable for the current turn only; the next story turn brings new ones.
- **Talking to someone**: Reply on a bubble or Talk on a character card addresses your next typed line to them ("Talking to
  Mira ×" above the input). The server tells the model who you addressed. If they have left by then, the line plays as normal
  text.
- **Not verified live**: no real Gemini call was made. All dialogue, trust changes, memory summaries and hotspot placements in
  tests and the emulator come from the scripted mock and the demo storyteller. Real model output may need prompt tuning,
  especially hotspot coordinates (the model cannot see the picture it is describing positions for) and memory summary
  quality.
- Emulator play: "hello" (everyone friendly answers), "trade" / "buy" (a merchant), "thank you" or "you fool" when replying
  (trust up or down), tapping hotspots and Examine; leave a room and come back and the traveller remembers you.

## M5 — items, hotbar, crafting

- **Recipes are shared by everyone.** The first time anyone combines two items with given names (for example "Old Hatchet" and "Coil of Rope"), the cheap text model (`gemini-3.5-flash-lite`) decides the result. The answer is stored in `recipes/{pair}`, and from then on every player who combines items with those names gets the same result. This is true even in another adventure or preset, because the key is the names only.
  - The icon is shared only within the same preset, because the art style is part of the image cache key.
  - If you want recipes per preset, add the preset to `recipePairKey` (`shared/src/game/crafting.ts`).
  - To throw away every stored recipe, bump `RECIPE_VERSION`.
- **Stored stronger, applied weaker.** A recipe keeps the model's numbers unclamped. Each time it is used, the game clamps them to the current act's budget, so the same recipe makes a weaker item in act 1 than in act 3. Recipes can never unlock exits.
- **What crafting costs.**
  - A combination someone has already tried is free: no quota and no model call.
  - A new combination costs 1 turn of the daily quota. The quota is refunded if the model fails, and the items are then untouched: "Crafting is unavailable right now…".
  - "Those don't go together" answers are cached too. They add no entry to the story log; they show as a short notice.
- **Typed crafting.** Writing "combine the rope and the hatchet" also crafts, through the storyteller, and it uses and fills the same cache. If a typed craft and a Combine-button craft of the same new pair run at the same moment, both items get made. Each follows its own proposal, and the first recipe written is the one kept for later. This is rare and harmless, so it is not locked.
- **Using an item.** Tap an item to select it. Then either:
  - type what you do ("What do you do with it?"), or
  - tap a hotspot: on a phone, first tap "Use X on lever", then tap again, or
  - on a character's card, press **Use X on Name**.

  The card does not use the item immediately on tapping the character, so tapping a character still opens their card. The model rolls against the item's tags; the log shows a dice card with the die, bonuses, total vs DC and the outcome.
- **Drop asks first** ("Drop it here?"). There is no undo, but the item stays on the ground and can be picked up again.
- **Crafting is off during combat.** Healing items show Drink/Eat/Use, which uses them as your combat action.
- The `uses` counter on a recipe is best effort: it is only for curiosity and may miss a count.
- **Not verified live:** no real Gemini call was made. Crafting results, item-use difficulty ratings and tag bonuses all come from the scripted mock and the demo storyteller. Real model output may need tuning of the crafting prompt (`functions/src/game/crafting.ts`) and of the "Using items" section of the orchestrator prompt.
- **Emulator play:**
  - Pick up the rope.
  - Select it and tap the lever (dice card).
  - Combine the Old Hatchet and the Coil of Rope: you get a Rope-bound Hatchet. Keys, and two misc items, are refused.
  - "search" (a Rusty Hook, an Oily Rag or a Glass Vial, if the roll succeeds).
  - "give me something" to a friendly character (a Clean Bandage).
  - "use/drink/light/swing/wedge/throw" and an item name (an item use).
  - "combine X and Y" typed (a crafting turn).

## M6 — combat, sprite variants, scars

- **Fights start only with an attack.** A hostile character can appear without a fight; the fight begins when someone
  attacks (you, or the storyteller deciding an ambush). The storyteller is told to give act-1 foes small stats (about 5–9 HP)
  and never to decide hits, damage, deaths or escapes itself: the rules engine rolls, the narrator only tells what happened.
- **Combat buttons cost nothing.** Attack, Defend, Use item (healing) and Flee go straight to the rules engine: no model call
  and no daily turn. Typing still works in a fight ("I throw sand in his eyes"): the storyteller turns it into one combat
  action. If what you type is not a combat action ("I wait"), your turn passes and the enemies attack anyway, so a fight cannot
  be stalled by chatting.
- **Attack uses** the item you selected in the hotbar (anything can be swung; a non-weapon is improvised and does
  bare-hand damage), otherwise your best weapon, otherwise your fists. Tap an enemy (or its HP card) to target it. The selection
  is cleared when a fight starts or ends, so a weapon picked for the fight doesn't turn your next typed line into "use the
  hatchet".
- **Making peace**: during a fight, talking someone down ("I try to calm him") makes the storyteller call for a skill check.
  Only if that check succeeds can it make that enemy stand down (not bosses). Their trust rises to -40 (still wary). If it was
  the last enemy, the fight ends as a truce.
- **Dying**: you wake at the checkpoint (where the story turn that killed you began) with that HP; a screen says how many lives
  are left. After the third death the adventure ends in defeat (end screen; M7 can replace it with the ending/postcards).
- **Defeated characters stay where they fell**, slumped and grey (CSS only, no new picture), until someone else stands there.
- **Sprite changes accumulate.** A new look (armour, a disguise, wounds) is an edit of the character's *current* picture, so
  "armoured" then "wounded" keeps the armour. The downside is drift after many edits, so each character gets at most 3 drawn
  changes, the automatic "wounded" one included. Asking for the variant "base" switches back to the original picture for free.
- **Caps on paid picture edits** (`shared/src/game/balance.ts`): 3 drawn scars per room, 8 per adventure; 3 drawn appearance
  changes per character, 12 per adventure. Past a cap the change is still remembered as text (the storyteller and narrator
  know the walls are scorched), but no picture is made. Lower the constants to save money, raise them for more visual change.
- **Cost implications**: each drawn scar is one image edit (about $0.035) for the orientation you are playing, plus one more
  the first time the room is seen in the other orientation (scars are replayed onto it then, one edit each). Each drawn
  appearance change is one edit (about $0.035), shared through the cache when the same edit of the same picture comes up
  again. Worst case per adventure with the caps: 8 scars × 2 orientations + 12 variants ≈ 28 edits ≈ $1. Typical play is far
  below that. Combat itself costs nothing beyond the normal story turns.
- **Pictures never flash**: while a scar or new look is drawn, the old picture stays; the new one fades in once loaded
  (instantly with reduced motion).
- **Not done**: allies fighting on your side; enemies using items they carry as weapons (they use their stat damage); a
  separate animation for the enemies' turn (their attacks resolve in the same call and show as log rows and hit marks).
- **Not verified live**: no real Gemini call was made. Enemy stats, the decision to attack, make_peace, scar and appearance
  choices all came from the scripted mock and the demo storyteller in tests and the emulator. Real model output may need
  prompt tuning, especially whether it keeps scar_room for big permanent changes and whether it picks sensible enemy stats
  (the engine clamps them anyway).
- **Emulator play** (demo storyteller):
  - "attack" in an empty room brings out a Shadow Lurker; "attack" again or the Attack button fights it. It drops a Lurker
    Fang.
  - "challenge" brings a Pit Champion who ambushes you (good for testing death).
  - In a fight: "defend", "flee", "talk him down" (a check, then peace on success).
  - "armour" / "disguise" on a friendly character changes their look; "unmask" switches back.
  - "burn" / "smash" / "flood" scars the room (fire, collapse, flood, vines, each once per room). Leave and come back to see
    the scar again.

## M7 — endings and postcards

- **Story length**: the storyteller is told to tell a three-act story over about 25–40 turns. The engine still decides when an
  act may change and when the story may end (act 3, at least 4 turns in it, turn 25 or later). Acts are pushed on if the story
  drags (after 13 turns in act 1, 16 in act 2). From turn 40 the storyteller is told to wrap up. **Assumption:** a story still
  running at turn 45 is closed by the engine as a **bittersweet** ending (not mid-fight; at turn 50 even then), with an
  epilogue from the narrator. Change `PACING.forceEndTurn` in `shared/src/game/balance.ts` to move it.
- **Endings**: the storyteller can end as victory, bittersweet or tragedy; defeat only comes from the third death. The ending's
  summary is the epilogue; the narrator gets a longer final turn for it.
- **End screen**: outcome, epilogue, stats (turns, places, people met, fights, crafts, deaths), Postcard, Read the story, Start
  a new adventure (or "Delete it and start a new adventure" when all 5 slots are used), Delete.
- **Finished saves** are read-only: no more turns, actions or crafts. They stay on the saves screen marked "Finished" with the
  outcome, still use a slot until deleted, and can be reopened to read the story or make the postcard again.
- **Progress cue**: the header shows three act pips, "Act II · <act title>", and a 4-step tension meter (calm, uneasy, tense,
  dire). It never shows titles of later acts. It says "Finale" once the ending is allowed or the wrap-up starts.
- **Postcards** are drawn in the browser from pictures that already exist (no new image generation, no cost): up to 6 key
  scenes (the opening and the ending always, then boss fights, act changes, peace, victories, deaths, room scars, new looks,
  crafts, meetings, in that order of preference). Each scene shows the room and characters as they looked at that moment (scars
  and new looks replayed from the turn log). Two sizes: phone 1080×1920 and wide 1920×1080. Share uses the phone's share sheet
  where the browser supports sharing files; otherwise it downloads a PNG. Missing pictures become painted cards, and the dialog
  says which are missing.
- **Design choices you may want to change**:
  - The "Finale" label in the progress cue, and showing tension at all.
  - Postcard sizes (`POSTCARD_SIZE` in `src/lib/postcard/layout.ts`) and scene preferences (`KEY_SCENE_PRIORITY`,
    `MAX_KEY_SCENES` in `shared/src/recap.ts`).
  - Renaming a finished save is still allowed (it is your shelf).
  - The server can still draw a finished room in the other orientation (`ensureOrientation`) when a finished save is opened on
    a different device shape. That is one image edit per drawn scar, the same as during play.
- **Storage CORS (needed in production for postcards)**: the canvas can only export pictures that the bucket serves with CORS
  headers. The Storage emulator already sends them. For the real bucket, run once from the repo root (not run by me):

  ```sh
  gcloud storage buckets update gs://dynamic-adventure.firebasestorage.app --cors-file=cors.json
  # or, with the older tool:
  gsutil cors set cors.json gs://dynamic-adventure.firebasestorage.app
  ```

  `cors.json` allows GET/HEAD from `https://dynamic-adventure.web.app`, `https://dynamic-adventure.firebaseapp.com` and local
  dev/preview ports (5173, 4173, 5000). Add any custom domain to it. Without this, postcards in production show painted cards
  instead of pictures (the dialog notes the missing pictures); the rest of the game is unaffected.
- **Emulator play** (demo storyteller): type "finish the quest" every turn to reach a victory at turn 25 (it advances the acts
  and raises tension until the ending is allowed). "I sacrifice …" ends bittersweet, "we are too late" ends in tragedy,
  "onward" moves the story on without ending. Doing nothing special for 45 turns gets the forced bittersweet ending.
- **Not verified live**: no real Gemini call was made. Whether the real model paces acts well, ends inside the window, and
  writes a good epilogue from the new prompts is untested; the guards keep the length inside 25–45 turns regardless. Web Share
  with files was only checked as "not available, falls back to download" (headless Chromium); the share sheet on a real phone
  is untested. The bucket CORS command was not run.
