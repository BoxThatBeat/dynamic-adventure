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
