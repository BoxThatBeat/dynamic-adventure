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
